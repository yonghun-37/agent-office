import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, copyFile, rm, access } from 'node:fs/promises'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'
import { OpenCodeClient } from '../dist/native-client.js'

const repo = fileURLToPath(new URL('../../../', import.meta.url))
const binary =
  process.env.AGENT_OFFICE_CONTRACT_BIN ??
  join(repo, 'poc/.tools/opencode-v2/node_modules/@opencode/cli-linux-x64/bin/opencode')
const expected = process.env.AGENT_OFFICE_CONTRACT_VERSION ?? '2.3.2'
const python = join(repo, 'poc/.venv/bin/python')
const present = await access(binary).then(
  () => true,
  () => false,
)
const api = 'http://127.0.0.1:8960'
async function until(check, label) {
  const end = Date.now() + 30000
  let last
  while (Date.now() < end) {
    try {
      const result = await check()
      if (result) return result
    } catch (e) {
      last = e
    }
    await sleep(80)
  }
  throw new Error('Timed out waiting for ' + label, { cause: last })
}
async function stop(proc) {
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) return
  const closed = once(proc, 'close')
  proc.kill()
  const timer = setTimeout(() => proc.kill('SIGKILL'), 2500)
  try {
    await closed
  } finally {
    clearTimeout(timer)
  }
}
// Every response depends solely on the current request's messages + offered tools.
function providerResult(body) {
  const names = (body.tools ?? []).map((x) => x.function?.name ?? x.name)
  const issued = body.messages.some((m) => m.role === 'assistant' && m.tool_calls?.length)
  const worker = body.messages.some(
    (m) => m.role === 'user' && JSON.stringify(m.content).includes('R1-WORKER-CHECK'),
  )
  const root = body.messages.some(
    (m) => m.role === 'user' && JSON.stringify(m.content).includes('R1-DELEGATE-CHECK'),
  )
  let name,
    args,
    answer = 'R1 verified'
  if (!issued && worker && names.includes('execute')) {
    name = 'execute'
    args = { code: 'return await tools.catalog.catalog_search({query:"yield"})' }
  } else if (!issued && worker && names.includes('catalog_catalog_search')) {
    name = 'catalog_catalog_search'
    args = { query: 'yield' }
  } else if (!issued && root && names.includes('subagent')) {
    name = 'subagent'
    args = { agent: 'r1-worker', description: 'Verify catalog', prompt: 'R1-WORKER-CHECK' }
  }
  return name
    ? {
        tool_calls: [
          {
            index: 0,
            id: 'call_' + name,
            type: 'function',
            function: { name, arguments: JSON.stringify(args) },
          },
        ],
      }
    : { content: answer }
}
async function stub(req, res) {
  let payload = ''
  for await (const chunk of req) payload += chunk
  if (req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ data: [{ id: 'fixture' }] }))
    return
  }
  const body = JSON.parse(payload)
  const result = providerResult(body)
  if (process.env.AGENT_OFFICE_CONTRACT_TRACE)
    console.error(
      'fixture',
      req.url,
      body.messages.map((m) => m.role),
      (body.tools ?? []).map((t) => t.function?.name),
      result.tool_calls?.[0]?.function.name ?? 'text',
    )
  const usage = { prompt_tokens: 24, completion_tokens: 4, total_tokens: 28 }
  const common = { id: 'chatcmpl-r1', created: 1, model: 'fixture' }
  const finish_reason = result.tool_calls ? 'tool_calls' : 'stop'
  if (!body.stream) {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(
      JSON.stringify({
        ...common,
        object: 'chat.completion',
        choices: [{ index: 0, message: { role: 'assistant', ...result }, finish_reason }],
        usage,
      }),
    )
    return
  }
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  for (const [delta, finish] of [
    [{ role: 'assistant', ...result }, null],
    [{}, finish_reason],
  ]) {
    res.write(
      'data: ' +
        JSON.stringify({
          ...common,
          object: 'chat.completion.chunk',
          choices: [{ index: 0, delta, finish_reason: finish }],
          ...(finish ? { usage } : {}),
        }) +
        '\n\n',
    )
  }
  res.end('data: [DONE]\n\n')
}
for (const plugin of [false, true])
  test(
    'real OpenCode ' + expected + ' with native delegation and demo MCP, plugin ' + (plugin ? 'on' : 'off'),
    { skip: present ? false : 'local opencode binary unavailable', timeout: 90000 },
    async (t) => {
      const root = await mkdtemp(join(process.env.AGENT_OFFICE_CONTRACT_STATE_DIR ?? tmpdir(), 'office-r1-'))
      const project = await mkdtemp(join(tmpdir(), 'r1-native-project-'))
      await Promise.all(
        ['agents', 'plugins'].map((dir) => mkdir(join(project, '.opencode', dir), { recursive: true })),
      )
      const isolated = {
        PATH: process.env.PATH,
        LANG: 'C.UTF-8',
        HOME: join(root, 'home'),
        XDG_DATA_HOME: join(root, 'data'),
        XDG_CONFIG_HOME: join(root, 'config'),
        XDG_STATE_HOME: join(root, 'state'),
        XDG_CACHE_HOME: join(root, 'cache'),
        XDG_RUNTIME_DIR: join(root, 'runtime'),
        XDG_CONFIG_DIRS: join(root, 'config'),
        XDG_DATA_DIRS: join(root, 'data'),
        TMPDIR: join(root, 'tmp'),
        OPENCODE_PASSWORD: 'contract-password',
        OPENCODE_DISABLE_AUTOUPDATE: 'true',
        OPENCODE_DISABLE_MODELS_FETCH: 'true',
        OPENCODE_DISABLE_CLAUDE_CODE: 'true',
        PYTHONDONTWRITEBYTECODE: '1',
      }
      await Promise.all(
        ['tmp', 'home', 'state', 'cache', 'config', 'data', 'runtime'].map((p) =>
          mkdir(join(root, p), { recursive: true }),
        ),
      )
      const local = createServer(
        (req, res) =>
          void stub(req, res).catch(() => {
            res.writeHead(500)
            res.end()
          }),
      )
      let mcp, opencode, stream
      const ac = new AbortController()
      t.after(async () => {
        ac.abort()
        // Close both ends of the long-lived HTTP response before joining the
        // reader; a stalled upstream must not block fixture teardown.
        await Promise.all([stop(opencode), stop(mcp)])
        await stream?.catch(() => {})
        if (local.listening) {
          local.closeAllConnections()
          await new Promise((resolve) => local.close(resolve))
        }
        await rm(project, { recursive: true, force: true })
        await rm(root, { recursive: true, force: true })
      })
      await new Promise((ok, fail) => local.once('error', fail).listen(8961, '127.0.0.1', ok))
      mcp = spawn(
        python,
        [
          '-I',
          '-m',
          'uvicorn',
          'mcp_demo:app',
          '--app-dir',
          join(repo, 'opencode/demo'),
          '--host',
          '127.0.0.1',
          '--port',
          '8962',
        ],
        { cwd: project, env: isolated, stdio: 'ignore' },
      )
      await until(async () => (await fetch('http://127.0.0.1:8962/openapi.json')).ok, 'demo MCP')
      const model = 'r1/fixture'
      await writeFile(
        join(project, 'opencode.json'),
        JSON.stringify({
          default_agent: 'r1-lead',
          model,
          update: 'disable',
          share: 'disabled',
          providers: {
            r1: {
              name: 'fixture',
              package: '@opencode/ai/providers/openai-compatible',
              settings: { baseURL: 'http://127.0.0.1:8961/v1', apiKey: 'r1-local-fixture' },
              models: { fixture: { name: 'fixture' } },
            },
          },
          agents: { title: { model } },
          mcp: {
            servers: { catalog: { type: 'remote', oauth: false, url: 'http://127.0.0.1:8962/catalog/mcp' } },
          },
        }),
      )
      const agent = (mode, allows) =>
        [
          '---',
          'mode: ' + mode,
          'description: R1 contract agent',
          'model: ' + model,
          'permissions:',
          ...[
            { action: '*', resource: '*', effect: 'deny' },
            ...allows.map(([action, resource]) => ({ action, resource, effect: 'allow' })),
          ].map((rule) => '  - ' + JSON.stringify(rule)),
          '---',
          'Use the supplied test tools.',
        ].join('\n')
      await writeFile(
        join(project, '.opencode/agents/r1-lead.md'),
        agent('primary', [['subagent', 'r1-worker']]),
      )
      await writeFile(
        join(project, '.opencode/agents/r1-worker.md'),
        agent('subagent', [
          ['execute', '*'],
          ['catalog_*', '*'],
        ]),
      )
      if (plugin)
        await copyFile(
          new URL('../plugin/agent-office.mjs', import.meta.url),
          join(project, '.opencode/plugins/r1-observer.ts'),
        )
      opencode = spawn(
        binary,
        ['serve', '--hostname', '127.0.0.1', '--port', '8960', '--log-level', 'error'],
        {
          cwd: project,
          env: isolated,
          stdio: process.env.AGENT_OFFICE_CONTRACT_TRACE ? 'inherit' : 'ignore',
        },
      )
      await until(async () => {
        if (opencode.exitCode !== null) throw new Error('opencode exited')
        return (await fetch(api + '/api/info')).status === 401
      }, 'private OpenCode listener')
      const client = new OpenCodeClient({
        url: api,
        directory: project,
        password: 'contract-password',
        plugin,
      })
      const caps = await until(() => client.detect(), 'API readiness')
      assert.equal(caps.version, expected)
      assert.equal(caps.eventPath, '/api/event')
      await until(
        async () => (await client.agents()).some((a) => a.id === 'r1-worker'),
        'native Markdown agents',
      )
      await until(async () => (await client.providers()).some((p) => p.id === 'r1'), 'provider registry')
      await until(
        async () => (await client.models()).some((m) => m.providerID === 'r1' && m.id === 'fixture'),
        'model registry',
      )
      assert.ok(
        (await client.config()).some(
          (c) => c.type === 'document' && c.path === join(project, 'opencode.json'),
        ),
      )
      assert.equal((await client.location()).directory, project)
      await until(
        async () => (await client.mcp()).some((m) => m.name === 'catalog' && m.status.status === 'connected'),
        'catalog MCP',
      )
      if (plugin)
        await until(async () => {
          const { tools } = await client.inventory()
          return tools.some((t) => t.server === 'catalog' && t.tool === 'catalog_search')
        }, 'plugin inventory')
      const received = []
      const ready = Promise.withResolvers()
      stream = (async () => {
        for await (const step of client.steps(ac.signal, () => ready.resolve())) {
          received.push(step)
          if (process.env.AGENT_OFFICE_CONTRACT_TRACE)
            console.error(step.kind, step.tool, step.status, step.agent, step.text?.slice(0, 90))
        }
      })()
      stream.catch(ready.reject)
      const readyTimer = setTimeout(() => ready.reject(new Error('Timed out attaching to native SSE')), 15000)
      try { await ready.promise } finally { clearTimeout(readyTimer) }
      const session = await client.create({
        title: 'R1 native session',
        agent: 'r1-lead',
        metadata: { purpose: 'test' },
      })
      assert.ok((await client.prompt(session.id, 'R1-DELEGATE-CHECK')).id)
      await until(
        () =>
          received.some(
            (s) =>
              s.kind === 'tool.end' &&
              s.server === 'catalog' &&
              s.tool === 'catalog_search' &&
              s.status === 'succeeded',
          ),
        'completed demo MCP call',
      )
      await until(
        () => received.some((s) => s.kind === 'delegation' && s.childSessionID && s.status === 'succeeded'),
        'completed child report',
      )
      assert.ok(received.some((s) => s.kind === 'usage' && s.tokens.input === 24))
      assert.ok(received.some((s) => s.kind === 'text' && s.text === 'R1 verified'))
      assert.equal(received.filter((s) => s.kind === 'tool.start' && s.tool === 'catalog_search').length, 1)
      assert.equal(
        received.some(
          (s) => s.kind === 'tool.detail' && s.tool === 'catalog_search' && s.status === 'started',
        ),
        plugin,
      )
      if (plugin) {
        const detail = received.find(
          (s) => s.kind === 'tool.detail' && s.tool === 'catalog_search' && s.status === 'succeeded',
        )
        assert.ok(detail.callID && detail.resultChars > 0)
      }
      assert.ok((await client.messages(session.id)).data.some((m) => m.type === 'user'))
      await client.rename(session.id, 'renamed')
      await client.updateMetadata(session.id, { agentOffice: true })
      const current = await client.session(session.id)
      assert.equal(current.title, 'renamed')
      assert.deepEqual(current.metadata, { purpose: 'test', agentOffice: true })
      assert.ok((await client.sessions({ parentID: null })).data.some((s) => s.id === session.id))
      assert.ok((await client.prompt(session.id, 'R1-CONTINUE')).id)
      await client.abort(session.id)
      assert.ok((await client.compact(session.id)).id)
      await client.abort(session.id)
      await client.delete(session.id)
      await assert.rejects(client.session(session.id), (e) => e.status === 404)
      t.diagnostic(
        'actual ' +
          expected +
          ' ' +
          received.length +
          ' normalized steps; ' +
          [...new Set(received.map((s) => s.kind))].sort().join(', '),
      )
    },
  )
