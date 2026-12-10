import { setImmediate as tick } from 'node:timers/promises';
import plugin from '../agent-office.ts';

export const secret = 'private fixture';
export const root = 'ses_root';

export async function fixture(t, env = {}) {
  const config = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith('AGENT_OFFICE_')));
  for (const k of Object.keys(config)) delete process.env[k];
  // Most cases check that private text never leaves; question sharing has its own test.
  env = { AGENT_OFFICE_SHARE_QUESTION: '0', ...env };
  Object.assign(process.env, env);
  t.after(() => {
    for (const k of Object.keys(env)) delete process.env[k];
    Object.assign(process.env, config);
  });
  const events = [];
  t.mock.method(globalThis, 'fetch', async (_url, { body }) => {
    events.push(JSON.parse(body));
    return new Response('{}');
  });
  const hooks = {};
  let send, rpc;
  const context = {
    location: { directory: '/project' },
    mcp: { transform: async cb => cb({ list: () => [['warehouse', {}], ['warehouse_eu.v2', {}], ['quality', {}], ['plant_catalog', {}], ['plant_docs', {}]] }) },
    rpc: { register: async (_definition, handler) => { rpc = handler; return {dispose: async () => {}}; } },
    tool: { list: async () => [{id: 'warehouse_eu_v2_get', description: 'lookup', input: secret}, {id: 'read', description: 'Read a file'}], hook: async (name, fn) => { hooks[name] = fn; } },
    event: { subscribe: ({ signal, types }) => {
      const queue = [];
      let wake;
      send = (row) => {
        if (!types || types.includes(row.type)) queue.push(row);
        wake?.();
      };
      signal.addEventListener('abort', () => wake?.(), { once: true });
      return (async function* () {
        while (!signal.aborted) {
          if (queue.length) yield queue.shift();
          else await new Promise(resolve => { wake = resolve; });
        }
      })();
    } },
  };
  const dispose = await plugin.setup(context);
  if (dispose) t.after(dispose);
  let seq = 0;
  async function event(type, data) {
    send?.({ id: 'evt_' + ++seq, type, created: 1, durable: { aggregateID: data.sessionID, seq, version: 1 }, data });
    await tick();
  }
  async function prompt(sessionID = root, inboxID = 'msg_user') {
    await event('session.inbox.enqueued', { sessionID, inboxID, item: { type: 'user', delivery: 'steer', payload: { text: secret } } });
    await event('session.inbox.delivered', { sessionID, inboxID });
  }
  const execution = (sessionID, status) => event('session.execution.' + status, { sessionID });
  const invoked = (tool, input = {}, id = 'call_1', sessionID = root) => ({
    tool, input, id, sessionID, agent: 'build', messageID: 'msg_assistant',
  });
  return { inventory: () => rpc.list(), prompt, event, execution, events, hooks, invoked, replay: async row => { send(row); await tick(); } };
}
