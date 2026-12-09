import asyncio
import json
import socket
import unittest
from contextlib import AsyncExitStack, asynccontextmanager
from unittest.mock import patch
from uuid import uuid4

import httpx
import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, Response

from collector.app import EventStore, app
from collector.ask import AskService


@asynccontextmanager
async def serve(application):
    # Bind before starting uvicorn so every test owns its temporary port.
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        config = uvicorn.Config(application, log_level="error", access_log=False, lifespan="off")
        server = uvicorn.Server(config)
        task = asyncio.create_task(server.serve(sockets=[listener]))
        try:
            async with asyncio.timeout(5):
                while not server.started:
                    if task.done():
                        await task
                    await asyncio.sleep(.005)
            yield f"http://127.0.0.1:{listener.getsockname()[1]}"
        finally:
            server.should_exit = True
            await task


class FakeOpenCode:
    def __init__(self):
        self.app = FastAPI()
        self.prompts = asyncio.Queue()
        self.released = {}
        self.deleted = asyncio.Queue()
        self.aborted = []
        self.credentials = []
        self.next_id = 0
        self.creating = asyncio.Event()
        self.allow_create = asyncio.Event()
        self.allow_create.set()
        self.prompt_error = False
        self.delete_error = False

        @self.app.middleware("http")
        async def auth(request, call_next):
            self.credentials.append(request.headers.get("authorization"))
            return await call_next(request)

        self.parents = {}
        self.active = set()
        self.waits = asyncio.Queue()
        self.create_payloads = []
        self.parent_resumed = asyncio.Event()
        self.hold_report = False
        self.consumed = set()

        @self.app.post("/api/session")
        async def create(request: Request):
            self.next_id += 1
            session = f"ses_{self.next_id}"
            self.create_payloads.append(await request.json())
            self.released[session] = asyncio.Event()
            self.parents[session] = None
            self.creating.set()
            await self.allow_create.wait()
            return {"data": {"id": session}}

        @self.app.post("/api/session/{session}/prompt")
        async def prompt(session: str, request: Request):
            await self.prompts.put((session, await request.json()))
            self.active.add(session)
            return {"data": {"id": "msg_in", "sessionID": session, "type": "user"}}

        @self.app.get("/api/session/active")
        async def active():
            return {"data": {sid: {"type": "running"} for sid in self.active}}

        @self.app.get("/api/session")
        async def sessions(parentID: str):
            return {"data": [{"id": sid} for sid, parent in self.parents.items() if parent == parentID],
                    "cursor": {}}

        @self.app.post("/api/experimental/session/{session}/wait")
        async def wait(session: str):
            await self.waits.put(session)
            if session in self.active:
                await self.released[session].wait()
                self.active.discard(session)
                parent = self.parents.get(session)
                if parent and self.hold_report:
                    self.released[parent].clear()
                    self.active.add(parent)
                    self.parent_resumed.set()
            return Response(status_code=204)

        @self.app.get("/api/experimental/job")
        async def jobs(sessionID: str, descendants: bool, kind: str):
            assert descendants and kind == "subagent"
            def belongs_to_owner(sid):
                parent = self.parents[sid]
                while parent and parent != sessionID:
                    parent = self.parents[parent]
                return parent == sessionID

            return {"data": [{"kind": kind, "status": "running", "childSessionID": sid}
                             for sid in self.active - self.consumed if belongs_to_owner(sid)]}

        @self.app.get("/api/session/{session}")
        async def info(session: str):
            return {"data": {"id": session, "outcome": "failed" if self.prompt_error else "succeeded"}}

        @self.app.get("/api/session/{session}/message")
        async def messages(session: str, type: str, limit: int, order: str):
            assert (type, limit, order) == ("assistant", 1, "desc")
            return {"data": [{"type": "assistant", "content": [
                {"type": "reasoning", "text": "private reasoning"},
                {"type": "text", "text": f"private answer for {session}"},
                {"type": "tool", "text": "private tool output"},
            ]}], "cursor": {}}

        @self.app.post("/api/session/{session}/interrupt")
        async def abort(session: str):
            self.aborted.append(session)
            was_active = session in self.active
            self.active.discard(session)
            self.released[session].set()
            return {"interrupted": was_active}

        @self.app.delete("/api/session/{session}")
        async def delete(session: str):
            if self.delete_error:
                return JSONResponse({"message": "private internal error"}, status_code=500)
            pending = [session]
            while pending:
                sid = pending.pop()
                pending.extend(child for child, parent in self.parents.items() if parent == sid)
                del self.parents[sid]
                self.active.discard(sid)
                self.released[sid].set()
                await self.deleted.put(sid)
            return Response(status_code=204)

    def spawn(self, session, parent):
        self.parents[session] = parent
        self.active.add(session)
        self.released[session] = asyncio.Event()


class AskTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.stack = AsyncExitStack()
        self.addAsyncCleanup(self.stack.aclose)
        self.fake = FakeOpenCode()
        upstream = await self.stack.enter_async_context(serve(self.fake.app))
        with patch.dict("os.environ", {
            "AGENT_OFFICE_OPENCODE_URL": upstream, "AGENT_OFFICE_ASK_TOKEN": "ask-test",
            "AGENT_OFFICE_OPENCODE_AGENT": "office-analyst", "AGENT_OFFICE_OPENCODE_AUTH": "test:pass",
            "AGENT_OFFICE_ASK_TIMEOUT": "20", "AGENT_OFFICE_ASK_CONCURRENCY": "1",
            "AGENT_OFFICE_ASK_KEEP_SESSIONS": "0",
        }):
            self.service = AskService()
        self.stack.enter_context(patch.object(app.state, "ask", self.service))
        self.stack.enter_context(patch("collector.app.store", EventStore()))
        base = await self.stack.enter_async_context(serve(app))
        self.client = await self.stack.enter_async_context(httpx.AsyncClient(
            base_url=base, headers={"X-Ask-Token": "ask-test"}, trust_env=False, timeout=5,
        ))

    async def ask(self, question):
        response = await self.stack.enter_async_context(self.client.stream(
            "POST", "/ask", json={"question": question},
        ))
        self.assertEqual(response.status_code, 200)
        self.assertIn("no-store", response.headers["cache-control"])
        return response, response.aiter_lines()

    async def event(self, lines, expected):
        async with asyncio.timeout(5):
            async for line in lines:
                if line.startswith("event: "):
                    self.assertEqual(line[7:], expected)
                    return json.loads((await anext(lines)).removeprefix("data: "))
        self.fail(f"missing {expected}")

    async def cancel(self, ask_id):
        response = await self.client.post(f"/ask/{ask_id}/cancel")
        response.raise_for_status()

    async def test_enablement_and_auth_before_creating_sessions(self):
        self.assertEqual((await self.client.get("/ask/config")).json(), {"enabled": True, "token_required": True})
        for path in ["/ask", "/ask/not-an-id/cancel"]:
            response = await self.client.post(path, json={"question": "private"}, headers={"X-Ask-Token": "bad"})
            self.assertEqual(response.status_code, 401)
        self.assertEqual((await self.client.post("/ask", json={"question": "  "})).status_code, 422)
        with patch.dict("os.environ", {"AGENT_OFFICE_ASK_TOKEN": "", "AGENT_OFFICE_OPENCODE_URL": ""}):
            with patch.object(app.state, "ask", AskService()):
                self.assertEqual((await self.client.get("/ask/config")).json(), {"enabled": False, "token_required": False})
                self.assertEqual((await self.client.post("/ask", json={"question": "x"})).status_code, 503)
        # Without a token the page itself is the access boundary.
        with patch.dict("os.environ", {"AGENT_OFFICE_ASK_TOKEN": "", "AGENT_OFFICE_OPENCODE_URL": "http://127.0.0.1:1"}):
            with patch.object(app.state, "ask", AskService()):
                self.assertEqual((await self.client.get("/ask/config")).json(), {"enabled": True, "token_required": False})
                app.state.ask.authorize(None)
        self.assertEqual(self.fake.next_id, 0)

    async def test_fifo_repositions_on_cancel_and_keeps_answers_private(self):
        _, first = await self.ask("first private question")
        self.assertEqual((await self.event(first, "queued"))["position"], 0)
        session = (await self.event(first, "started"))["session_id"]
        _, prompt = await asyncio.wait_for(self.fake.prompts.get(), 3)
        self.assertEqual(prompt, {"text": "first private question"})
        self.assertEqual(self.fake.create_payloads, [{"title": "Agent Office", "agent": "office-analyst"}])
        _, second = await self.ask("second")
        queued = await self.event(second, "queued")
        self.assertEqual(queued["position"], 1)
        _, third = await self.ask("third")
        self.assertEqual((await self.event(third, "queued"))["position"], 2)
        await self.cancel(queued["id"])
        self.assertEqual((await self.event(second, "done"))["status"], "cancelled")
        self.assertEqual((await self.event(third, "queued"))["position"], 1)
        self.fake.released[session].set()
        self.assertEqual((await self.event(first, "answer"))["text"], f"private answer for {session}")
        self.assertEqual((await self.event(first, "done"))["status"], "completed")
        self.assertEqual(self.fake.deleted.get_nowait(), session)
        await self.event(third, "started")
        last, prompt = await asyncio.wait_for(self.fake.prompts.get(), 3)
        self.assertEqual(prompt["text"], "third")
        self.fake.released[last].set()
        self.assertEqual((await self.event(third, "answer"))["text"], f"private answer for {last}")
        self.assertEqual((await self.event(third, "done"))["status"], "completed")
        self.assertEqual(self.fake.next_id, 2)
        self.assertEqual(set(self.fake.credentials), {"Basic dGVzdDpwYXNz"})
        async with self.client.stream("GET", "/stream") as public:
            snapshot = await self.event(public.aiter_lines(), "snapshot")
            self.assertNotIn("private", json.dumps(snapshot))

    async def test_active_cancel_and_disconnect_abort_then_delete(self):
        for disconnect in (False, True):
            with self.subTest(disconnect=disconnect):
                response, lines = await self.ask("cancel me")
                ask_id = (await self.event(lines, "queued"))["id"]
                await self.event(lines, "started")
                session, _ = await asyncio.wait_for(self.fake.prompts.get(), 3)
                if disconnect:
                    await response.aclose()
                else:
                    await self.cancel(ask_id)
                    self.assertEqual((await self.event(lines, "done"))["status"], "cancelled")
                self.assertEqual(await asyncio.wait_for(self.fake.deleted.get(), 3), session)
                self.assertIn(session, self.fake.aborted)

    async def test_shared_speech_does_not_replace_the_private_final_answer(self):
        _, lines = await self.ask("private question")
        await self.event(lines, "queued")
        session = (await self.event(lines, "started"))["session_id"]
        preview = {"kind": "answer", "text": "💡" * 1500}
        response = await self.client.post("/events", json={
            "schema_version": 1, "event_id": uuid4().hex, "session_id": session,
            "run_id": session, "agent_id": "opencode", "step_id": "speech-a",
            "step_type": "speech", "status": "succeeded", "speech": preview,
            "occurred_at": "2026-01-01T00:00:00Z",
        })
        self.assertEqual(response.status_code, 200)
        self.fake.released[session].set()
        self.assertEqual(await self.event(lines, "answer"), {"text": f"private answer for {session}"})
        self.assertEqual(await self.event(lines, "done"), {"status": "completed"})
        async with self.client.stream("GET", "/stream") as public:
            snapshot = await self.event(public.aiter_lines(), "snapshot")
            self.assertEqual(snapshot["runs"][0]["steps"][0]["speech"], preview)
            self.assertNotIn("private", json.dumps(snapshot))

    async def test_private_progress_routes_by_session_and_coalesces_repeated_steps(self):
        self.service.concurrency = 2
        streams = []
        for text in ("one", "two"):
            _, lines = await self.ask(text)
            await self.event(lines, "queued")
            session = (await self.event(lines, "started"))["session_id"]
            streams.append((session, lines))

        async def progress(session, tool, agent="opencode"):
            response = await self.client.post("/events", json={
                "schema_version": 1, "event_id": uuid4().hex, "session_id": session,
                "run_id": session + agent, "agent_id": agent, "step_id": tool,
                "step_type": "tool", "status": "started", "tool_name": tool,
                "label": "arbitrary external label", "occurred_at": "2026-01-01T00:00:00Z",
            })
            response.raise_for_status()

        first, second = streams
        await progress(second[0], "read", agent="different-agent")
        await progress(second[0], "subagent")
        await progress(second[0], "task")
        await progress(first[0], "read")
        self.assertEqual(await self.event(first[1], "progress"), {"label": "자료 조사"})
        self.assertEqual(await self.event(second[1], "progress"), {"label": "조사 위임"})
        for session, lines in streams:
            self.fake.released[session].set()
            await self.event(lines, "answer")
            self.assertEqual(await self.event(lines, "done"), {"status": "completed"})

    async def test_disconnect_from_queue_and_timeout_before_admission(self):
        _, active = await self.ask("occupy the slot")
        active_id = (await self.event(active, "queued"))["id"]
        await self.event(active, "started")
        self.service.timeout = .25
        response, disconnected = await self.ask("leaving")
        self.assertEqual((await self.event(disconnected, "queued"))["position"], 1)
        _, waiting = await self.ask("times out waiting")
        self.assertEqual((await self.event(waiting, "queued"))["position"], 2)
        await response.aclose()
        self.assertEqual((await self.event(waiting, "queued"))["position"], 1)
        self.assertEqual(await self.event(waiting, "done"), {"status": "timeout"})
        await self.cancel(active_id)
        self.assertEqual(await self.event(active, "done"), {"status": "cancelled"})
        self.assertEqual(self.fake.next_id, 1)

    async def test_disconnect_during_creation_still_deletes_session(self):
        self.fake.allow_create.clear()
        response, lines = await self.ask("disconnect during creation")
        await self.event(lines, "queued")
        await asyncio.wait_for(self.fake.creating.wait(), 3)
        await response.aclose()
        await asyncio.sleep(.05)
        self.fake.allow_create.set()
        self.assertEqual(await asyncio.wait_for(self.fake.deleted.get(), 3), "ses_1")
        self.assertTrue(self.fake.prompts.empty())

    async def test_waits_for_background_child_and_parent_report_before_answer_and_cascade(self):
        _, lines = await self.ask("delegate privately")
        await self.event(lines, "queued")
        root = (await self.event(lines, "started"))["session_id"]
        self.assertEqual(await asyncio.wait_for(self.fake.waits.get(), 2), root)
        child = "ses_child"
        self.fake.spawn(child, root)
        self.fake.hold_report = True
        self.fake.released[root].set()
        self.assertEqual(await asyncio.wait_for(self.fake.waits.get(), 2), child)
        self.assertTrue(self.fake.deleted.empty())
        self.fake.released[child].set()
        await asyncio.wait_for(self.fake.parent_resumed.wait(), 2)
        self.assertEqual(await asyncio.wait_for(self.fake.waits.get(), 2), root)
        self.assertTrue(self.fake.deleted.empty())
        self.fake.released[root].set()
        self.assertEqual(await self.event(lines, "answer"), {"text": f"private answer for {root}"})
        self.assertEqual(await self.event(lines, "done"), {"status": "completed"})
        self.assertEqual(set(self.fake.parents), set())

    async def test_consumed_nested_job_finishes_while_unrelated_sessions_stay_active(self):
        _, lines = await self.ask("nested reports")
        await self.event(lines, "queued")
        root = (await self.event(lines, "started"))["session_id"]
        self.assertEqual(await asyncio.wait_for(self.fake.waits.get(), 2), root)
        self.fake.parents["ses_child"] = root
        self.fake.spawn("ses_nested", "ses_child")
        self.fake.spawn("ses_other", None)
        self.fake.consumed.add("ses_nested")
        self.fake.released["ses_child"] = asyncio.Event()
        self.fake.released[root].set()
        self.assertEqual(await asyncio.wait_for(self.fake.waits.get(), 2), "ses_nested")
        self.fake.released["ses_nested"].set()
        self.assertEqual(await self.event(lines, "answer"), {"text": f"private answer for {root}"})
        self.assertEqual(await self.event(lines, "done"), {"status": "completed"})
        self.assertEqual(self.fake.active, {"ses_other"})
        self.assertEqual(set(self.fake.parents), {"ses_other"})

    async def test_keep_on_cancel_interrupts_linked_children_and_preserves_sessions(self):
        self.service.keep_sessions = True
        _, lines = await self.ask("cancel background work")
        ask_id = (await self.event(lines, "queued"))["id"]
        root = (await self.event(lines, "started"))["session_id"]
        self.assertEqual(await asyncio.wait_for(self.fake.waits.get(), 2), root)
        self.fake.spawn("ses_child", root)
        await self.cancel(ask_id)
        self.assertEqual(await self.event(lines, "done"), {"status": "cancelled"})
        self.assertFalse(self.fake.active)
        self.assertEqual(set(self.fake.parents), {root, "ses_child"})

    async def test_timeout_aborts_and_deletes(self):
        self.service.timeout = .3
        _, lines = await self.ask("time out")
        await self.event(lines, "queued")
        session = (await self.event(lines, "started"))["session_id"]
        self.assertEqual((await self.event(lines, "done"))["status"], "timeout")
        self.assertEqual(self.fake.aborted, [session])
        self.assertEqual(self.fake.deleted.get_nowait(), session)

    async def test_opencode_error_is_private_and_session_is_deleted(self):
        self.fake.prompt_error = True
        _, lines = await self.ask("provider error")
        await self.event(lines, "queued")
        session = (await self.event(lines, "started"))["session_id"]
        self.fake.released[session].set()
        self.assertEqual(await self.event(lines, "done"), {"status": "error"})
        self.assertEqual(self.fake.deleted.get_nowait(), session)

    async def test_keep_sessions_and_cleanup_failure(self):
        for keep in (True, False):
            with self.subTest(keep=keep):
                self.service.keep_sessions = keep
                self.fake.delete_error = True
                _, lines = await self.ask("answer")
                await self.event(lines, "queued")
                session = (await self.event(lines, "started"))["session_id"]
                self.fake.released[session].set()
                await self.event(lines, "answer")
                self.assertEqual((await self.event(lines, "done"))["status"], "completed" if keep else "error")
                self.assertTrue(self.fake.deleted.empty())
