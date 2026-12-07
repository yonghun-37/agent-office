"""Run inside the disposable v0.13.4 container on :8830. Never run on production."""

import json
import os
import secrets
import sqlite3
import time
from collections import Counter
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4

import socketio

BASE = 'http://127.0.0.1:8830'
PROBE = 'http://127.0.0.1:8831'
DB = 'file:/tmp/agent-office-k-data/webui.db?mode=ro'
PREFIX = 'agent_office_exp_'
HIVE = 'deepseek-ai/deepseek-v4.1-flash-1017'
ROLES = ('leader', 'doc_researcher', 'query_engineer')
MARKERS = {'leader': 'K_LEADER_SYSTEM', 'doc_researcher': 'K_DOC_SYSTEM', 'query_engineer': 'K_QUERY_SYSTEM'}
CATEGORIES = ('visualizations time user_input memory chats notes knowledge files channels notifications '
              'web_search image_generation video_generation code_interpreter tasks automations calendar skills tools')
HEADER = '''import asyncio
import json
import time
from urllib.request import Request, urlopen

def record_sync(data):
    req = Request("http://127.0.0.1:8831", json.dumps(data).encode(), {"Content-Type": "application/json"})
    with urlopen(req, timeout=3):
        pass

async def record(hook, metadata, **fields):
    # Synthetic IDs are used for correlation only. The runner removes them from output.
    await asyncio.to_thread(record_sync, {
        "hook": hook, "keys": sorted(metadata), "chat": metadata.get("chat_id"),
        "message": metadata.get("message_id"), "model": metadata.get("model_id"),
        "t": time.monotonic(), **fields,
    })
'''
FILTER = '''
class Filter:
    async def inlet(self, body, __metadata__, __event_emitter__=None):
        await record("inlet", __metadata__, plugin=PLUGIN, emitter=bool(__event_emitter__))
        return body

    async def request(self, body, __metadata__):
        systems = [m.get("content", "") for m in body.get("messages", []) if m.get("role") == "system"]
        await record("request", __metadata__, plugin=PLUGIN,
                     markers=[name for name in MARKERS if any(name in str(x) for x in systems)],
                     offered=sorted(t.get("function", {}).get("name", "") for t in body.get("tools", [])))
        return body

    async def stream(self, event, __metadata__):
        if not __metadata__.get("agent_office_exp_stream_seen"):
            __metadata__["agent_office_exp_stream_seen"] = True
            await record("stream", __metadata__, plugin=PLUGIN)
        return event

    async def outlet(self, body, __metadata__, __event_emitter__=None):
        await record("outlet", __metadata__, plugin=PLUGIN, emitter=bool(__event_emitter__))
        return body
'''
SHARED_TOOL = '''
class Tools:
    async def exp_doc_search(self, query: str, __metadata__, __event_emitter__=None) -> dict:
        """Search a synthetic wire bond manual."""
        return await fixture("doc", "DOC-K7", __metadata__, __event_emitter__)

    async def exp_query_sample(self, query: str, __metadata__, __event_emitter__=None) -> dict:
        """Query a fixed synthetic wire bond anomaly row."""
        return await fixture("query", "ROW-K9", __metadata__, __event_emitter__)
'''
FIXTURE = '''
async def fixture(name, code, metadata, emitter):
    await record("tool_start", metadata, fixture=name, emitter=bool(emitter))
    if emitter:
        await emitter({"type": "status", "data": {"description": "K probe", "action": "agent_office_exp_probe", "done": False}})
    await asyncio.sleep(1.0)
    if emitter:
        await emitter({"type": "status", "data": {"description": "K probe", "action": "agent_office_exp_probe", "done": True}})
    await record("tool_end", metadata, fixture=name, emitter=bool(emitter))
    return {"fixture_code": code}
'''


class Api:
    token = ''

    def call(self, path, payload=None, method=None):
        headers = {'Content-Type': 'application/json'}
        if self.token:
            headers['Authorization'] = f'Bearer {self.token}'
        data = json.dumps(payload).encode() if payload is not None else None
        with urlopen(Request(BASE + path, data, headers, method=method), timeout=30) as response:
            return json.load(response)


def main():
    if os.environ.get('DATA_DIR') != '/tmp/agent-office-k-data':
        raise SystemExit('Use the disposable K experiment container.')
    hooks, socket_events, child_ids, objects = [], [], set(), []
    counts = Counter()
    api = Api()
    parent_id = None
    client = socketio.Client(reconnection=False)

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            hooks.append(json.loads(self.rfile.read(int(self.headers['Content-Length']))))
            self.send_response(204)
            self.end_headers()

        def log_message(self, *_args):
            pass

    @client.on('events')
    def receive(frame):
        event = frame.get('data') or {}
        detail = event.get('data') or {}
        if not isinstance(detail, dict):
            return
        socket_events.append({
            'chat': frame.get('chat_id'), 'message': frame.get('message_id'), 'type': event.get('type'),
            'event_keys': sorted(event), 'detail_keys': sorted(detail), 'done': detail.get('done'),
            'tool_names': [i['name'] for i in detail.get('output', []) if i.get('type') == 'function_call'],
        })

    def plugin(kind, plugin_id, content):
        row = api.call(f'/api/v1/{kind}/create', {
            'id': plugin_id, 'name': plugin_id, 'content': content, 'meta': {'description': 'K probe'},
        })
        objects.append((kind, plugin_id))
        if not row.get('is_active'):
            row = api.call(f'/api/v1/{kind}/id/{plugin_id}/toggle', {})
        assert row['is_active'] and not row.get('is_global')

    def read_children():
        if not parent_id:
            return []
        with sqlite3.connect(DB, uri=True) as db:
            return db.execute("SELECT id FROM chat WHERE json_extract(meta, '$.parent_chat_id') = ?",
                              (parent_id,)).fetchall()

    server = ThreadingHTTPServer(('127.0.0.1', 8831), Handler)
    Thread(target=server.serve_forever, daemon=True).start()
    outcome = 0
    try:
        # Fresh isolated database only. Use the first local account's JWT for Socket.IO.
        account = api.call('/api/v1/auths/signup', {
            'email': f'{PREFIX}{uuid4().hex}@example.invalid', 'name': PREFIX + 'probe',
            'password': secrets.token_urlsafe(32),
        })
        assert account['role'] == 'admin'
        api.token = account['token']
        assert api.call('/api/v1/configs/subagents')['ENABLE_SUBAGENTS'] is True
        assert any(m['id'] == HIVE for m in api.call('/api/models')['data'])
        for role in ROLES:
            plugin('functions', PREFIX + role + '_filter', HEADER + f'\nPLUGIN = {role!r}\nMARKERS = '
                   + repr(list(MARKERS.values())) + '\n' + FILTER)
        plugin('tools', PREFIX + 'fixtures', HEADER + FIXTURE + SHARED_TOOL)
        for role in ROLES[1:]:
            plugin('tools', PREFIX + role + '_only', f'''class Tools:
    async def exp_{role}_only(self) -> str:
        """Tool attached only to the {role} workspace model."""
        return "unused fixture"
''')

        prompts = {
            'doc_researcher': 'Call exp_doc_search once with query="wire bond". Then report the fixture_code and stop.',
            'query_engineer': 'Call exp_query_sample once with query="wire bond". Then report the fixture_code and stop.',
            'leader': ('For the user request, call delegate_task twice in the SAME assistant tool-call batch, '
                       'once with model_id="agent_office_exp_doc_researcher" to use exp_doc_search and once '
                       'with model_id="agent_office_exp_query_engineer" to use exp_query_sample. Assign one '
                       'short task to each. Never call the workspace tools yourself. After the two tool '
                       'results, state both fixture codes in one short answer. Do not delegate again.'),
        }
        for role in (*ROLES[1:], ROLES[0]):
            identifier = PREFIX + role
            leader = role == 'leader'
            meta = {
                'description': role, 'filterIds': [identifier + '_filter'],
                'toolIds': [PREFIX + 'fixtures'] if leader else [identifier + '_only'],
                'capabilities': {'builtin_tools': leader},
                'builtinTools': {category: False for category in CATEGORIES.split()},
            }
            if leader:
                meta['subagents'] = {'model_ids': [PREFIX + child for child in ROLES[1:]]}
            row = api.call('/api/v1/models/create', {
                'id': identifier, 'name': identifier, 'base_model_id': HIVE, 'is_active': True,
                'params': {'system': f'{MARKERS[role]}\n{prompts[role]}', 'function_calling': 'native',
                           'max_tokens': 1500, 'temperature': 0.1}, 'meta': meta,
            })
            objects.append(('models', identifier))
            assert row['id'] == identifier
        model_ids = {model['id'] for model in api.call('/api/models')['data']}
        assert {PREFIX + role for role in ROLES} <= model_ids
        client.connect(BASE, socketio_path='ws/socket.io', auth={'token': api.token}, transports=['websocket'])
        parent_model = PREFIX + 'leader'
        parent_id = api.call('/api/v1/chats/new', {'chat': {
            'title': PREFIX + 'K probe', 'models': [parent_model], 'history': {'messages': {}, 'currentId': None},
        }})['id']
        assistant_id = str(uuid4())
        question = 'Check the synthetic wire bond anomaly using the manual and sample row. What are their codes?'
        started = time.monotonic()
        submitted = api.call('/api/chat/completions', {
            'model': parent_model, 'messages': [{'role': 'user', 'content': question}], 'stream': True,
            'chat_id': parent_id, 'id': assistant_id, 'session_id': client.get_sid(),
            'user_message': {'id': str(uuid4()), 'role': 'user', 'content': question,
                             'parentId': None, 'models': [parent_model]},
            'tool_ids': [PREFIX + 'fixtures'],
            'params': {'function_calling': 'native', 'tool_approval_mode': 'full'},
        })
        print('submit', {'task_count': len(submitted.get('task_ids') or []), 'keys': sorted(submitted)}, flush=True)
        while time.monotonic() - started < 100:
            parent = api.call(f'/api/v1/chats/{parent_id}')
            answer = parent['chat']['history']['messages'].get(assistant_id, {})
            if answer.get('done') or answer.get('error'):
                break
            time.sleep(0.3)
        time.sleep(0.6)
        child_ids.update(chat_id for (chat_id,) in read_children())
        name_by_id = {parent_id: 'leader'}
        message_by_chat = {parent_id: assistant_id}
        rows = [('leader', parent, answer)]
        for child_id in sorted(child_ids):
            child = api.call(f'/api/v1/chats/{child_id}')
            role = child['chat']['models'][0].removeprefix(PREFIX)
            name_by_id[child_id] = role
            child_messages = child['chat']['history']['messages']
            assistant = next(m for m in child_messages.values() if m['role'] == 'assistant')
            message_by_chat[child_id] = assistant['id']
            rows.append((role, child, assistant))
        for role, row, message in sorted(rows):
            meta = row['meta']
            output = message.get('output') or []
            calls = [item for item in output if item.get('type') == 'function_call']
            results = [item for item in output if item.get('type') == 'function_call_output']
            visible = ''.join(p.get('text', '') for i in output if i.get('type') == 'message'
                              for p in i.get('content', []) if p.get('type') == 'output_text')
            print('chat', role, {'done': message.get('done'), 'error': bool(message.get('error')),
                  'meta_keys': sorted(meta), 'parent_chat_matches': meta.get('parent_chat_id') == parent_id,
                  'parent_message_matches': meta.get('parent_message_id') == assistant_id,
                  'mode': meta.get('mode'), 'calls': [i['name'] for i in calls],
                  'output_types': [i.get('type') for i in output],
                  'results_match_calls': {i.get('call_id') for i in calls} == {i.get('call_id') for i in results},
                  'result_keys': sorted({k for i in results for k in i}),
                  'result_carries_child_id': any(cid in json.dumps(results) for cid in child_ids),
                  'fixture_codes_in_answer': [code for code in ('DOC-K7', 'ROW-K9') if code in visible]})
        t0 = started
        for entry in sorted(hooks, key=lambda e: e['t']):
            chat_id, message_id = entry.pop('chat'), entry.pop('message')
            elapsed = entry.pop('t') - t0
            print('hook', f'{elapsed:.3f}s', name_by_id.get(chat_id, 'unknown'),
                  'assistant_id_match', message_by_chat.get(chat_id) == message_id, entry)
        for event in socket_events:
            chat_id, message_id = event.pop('chat'), event.pop('message')
            if chat_id in name_by_id:
                counts[(name_by_id[chat_id], event['type'], tuple(event['detail_keys']), event['done'],
                        message_by_chat.get(chat_id) == message_id)] += 1
        for observed, count in sorted(counts.items(), key=lambda row: str(row[0])):
            print('socket', observed, count)
        visible_ids = {row['id'] for row in api.call('/api/v1/chats/')}
        print('sidebar', {'parent_listed': parent_id in visible_ids, 'children_listed': len(child_ids & visible_ids)})
    except HTTPError as exc:
        print('HTTP error', exc.code, exc.url.removeprefix(BASE).split('?')[0])
        outcome = 1
    except Exception as exc:
        print('probe stopped', type(exc).__name__)
        outcome = 1
    finally:
        if client.connected:
            client.disconnect()
        try:
            child_ids.update(chat_id for (chat_id,) in read_children())
        except sqlite3.Error:
            outcome = 1
        chat_ids = [*sorted(child_ids), *([parent_id] if parent_id else [])]
        counts = Counter()
        for chat_id in chat_ids:
            try:
                if api.call(f'/api/v1/chats/{chat_id}', method='DELETE'):
                    counts['chats'] += 1
                try:
                    api.call(f'/api/v1/chats/{chat_id}')
                except HTTPError as exc:
                    if exc.code in (401, 404):
                        counts['chats_absent'] += 1
            except HTTPError as exc:
                print('chat cleanup HTTP', exc.code)
                outcome = 1
        for kind, identifier in reversed(objects):
            try:
                if kind == 'models':
                    deleted = api.call('/api/v1/models/model/delete', {'id': identifier})
                else:
                    deleted = api.call(f'/api/v1/{kind}/id/{identifier}/delete', method='DELETE')
                counts[kind] += bool(deleted)
                if not deleted:
                    outcome = 1
            except HTTPError as exc:
                print('object cleanup HTTP', kind, exc.code)
                outcome = 1
        print('cleanup', dict(counts))
        server.shutdown()
    return outcome


if __name__ == '__main__':
    raise SystemExit(main())
