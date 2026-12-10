import { randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile, copyFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { OpenCodeClient } from '@agent-office/opencode-adapter'
import { openBridge } from '../apps/bridge/dist/http.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const host = '127.0.0.1'
async function ready(check, label) {
  for (let n = 0; n < 140; n++) {
    try {
      if (await check()) return
    } catch {}
    await delay(150)
  }
  throw new Error(label + ' 준비 시간 초과')
}

// The fixture makes one read-only demo MCP call per user turn. OpenCode owns
// tool discovery, execution, session storage, compaction and SSE delivery.
async function respond(req, res) {
  if (req.method === 'GET') {
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ data: [{ id: 'fixture' }] }))
    return
  }
  let data = ''
  for await (const part of req) data += part
  const body = JSON.parse(data),
    messages = body.messages ?? []
  const turn = messages.slice(messages.findLastIndex((m) => m.role === 'user'))
  const names = (body.tools ?? []).map((t) => t.function?.name)
  const direct = names.find((n) => n?.includes('clickhouse_query'))
  let name = turn.some((m) => m.role === 'tool')
    ? undefined
    : (direct ?? (names.includes('execute') ? 'execute' : undefined))
  const sql = 'SELECT 1 AS verified'
  let args =
    name === 'execute'
      ? { code: 'return await tools.plant_clickhouse.clickhouse_query({sql:"' + sql + '"})' }
      : { sql }
  const prompt = JSON.stringify(turn[0]?.content ?? '')
  if (!turn.some((m) => m.role === 'tool') && prompt.includes('R3-DELEGATE') && names.includes('subagent')) {
    name = 'subagent'
    args = { agent: 'r3-worker', description: '카탈로그 조회', prompt: 'R3-WORKER: 수율 자료를 확인하세요.' }
  } else if (!turn.some((m) => m.role === 'tool') && prompt.includes('R3-WORKER')) {
    name =
      names.find((n) => n?.endsWith('catalog_search')) ?? (names.includes('execute') ? 'execute' : undefined)
    args =
      name === 'execute'
        ? { code: 'return await tools.r3_catalog.catalog_search({query:"yield"})' }
        : { query: 'yield' }
  }
  const result = name
    ? {
        tool_calls: [
          {
            index: 0,
            id: 'call_' + randomBytes(5).toString('hex'),
            type: 'function',
            function: { name, arguments: JSON.stringify(args) },
          },
        ],
      }
    : { content: '조회 결과를 확인했습니다.' }
  const reason = name ? 'tool_calls' : 'stop'
  const common = { id: 'chatcmpl-demo', created: 1, model: 'fixture' },
    usage = { prompt_tokens: 24, completion_tokens: 4, total_tokens: 28 }
  if (!body.stream) {
    res.setHeader('content-type', 'application/json')
    res.end(
      JSON.stringify({
        ...common,
        object: 'chat.completion',
        choices: [{ index: 0, message: { role: 'assistant', ...result }, finish_reason: reason }],
        usage,
      }),
    )
    return
  }
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  for (const [delta, finish_reason] of [
    [{ role: 'assistant', ...result }, null],
    [{}, reason],
  ])
    res.write(
      'data: ' +
        JSON.stringify({
          ...common,
          object: 'chat.completion.chunk',
          choices: [{ index: 0, delta, finish_reason }],
          ...(finish_reason ? { usage } : {}),
        }) +
        '\n\n',
    )
  res.end('data: [DONE]\n\n')
}
export async function startDemo(
  adminPassword = process.env.AGENT_OFFICE_ADMIN_PASSWORD,
  { settings = false } = {},
) {
  const dir = await mkdtemp(join(process.env.AGENT_OFFICE_CONTRACT_STATE_DIR ?? tmpdir(), 'viewer-'))
  const project = join(dir, 'hbm-analysis'),
    children = []
  const local = createServer(
    (req, res) =>
      void respond(req, res).catch(() => {
        res.statusCode = 500
        res.end()
      }),
  )
  let bridge
  const close = async () => {
    const draining = bridge?.close()
    bridge?.server.closeAllConnections()
    await Promise.all(
      children.map(async (proc) => {
        if (proc.exitCode !== null || proc.signalCode !== null) return
        const closed = once(proc, 'close')
        proc.kill()
        const timer = setTimeout(() => proc.kill('SIGKILL'), 2000)
        try {
          await closed
        } finally {
          clearTimeout(timer)
        }
      }),
    )
    await draining
    if (local.listening) {
      local.closeAllConnections()
      await new Promise((r) => local.close(r))
    }
    await rm(dir, { recursive: true, force: true })
  }
  try {
    await mkdir(join(project, '.opencode', 'agents'), { recursive: true })
    const env = {
      PATH: process.env.PATH,
      LANG: 'C.UTF-8',
      PYTHONDONTWRITEBYTECODE: '1',
      OPENCODE_DISABLE_AUTOUPDATE: 'true',
      OPENCODE_DISABLE_MODELS_FETCH: 'true',
      OPENCODE_PASSWORD: randomBytes(16).toString('hex'),
    }
    for (const key of [
      'HOME',
      'TMPDIR',
      'XDG_DATA_HOME',
      'XDG_CONFIG_HOME',
      'XDG_STATE_HOME',
      'XDG_CACHE_HOME',
      'XDG_RUNTIME_DIR',
    ]) {
      env[key] = join(dir, key.toLowerCase())
      await mkdir(env[key])
    }
    env.XDG_CONFIG_DIRS = env.XDG_CONFIG_HOME
    env.XDG_DATA_DIRS = env.XDG_DATA_HOME
    if (settings) {
      await mkdir(join(project, '.opencode/plugins'), { recursive: true })
      await copyFile(
        join(root, 'packages/opencode-adapter/plugin/agent-office.mjs'),
        join(project, '.opencode/plugins/office.ts'),
      )
    }
    const model = 'local/fixture'
    await writeFile(
      join(project, settings ? 'opencode.jsonc' : 'opencode.json'),
      (settings ? '// hand-edited fixture\n' : '') +
        JSON.stringify({
          model,
          default_agent: 'analyst',
          update: 'disable',
          share: 'disabled',
          providers: {
            local: {
              name: '데모',
              package: '@opencode/ai/providers/openai-compatible',
              settings: { baseURL: 'http://127.0.0.1:8961/v1', apiKey: 'demo' },
              models: { fixture: { name: 'fixture', limit: { context: 32000, output: 2000 } } },
            },
          },
          agents: { title: { model } },
          mcp: {
            servers: {
              plant_clickhouse: { type: 'remote', oauth: false, url: 'http://127.0.0.1:8962/clickhouse/mcp' },
            },
          },
        }),
    )
    await writeFile(
      join(project, '.opencode/agents/analyst.md'),
      [
        '---',
        'mode: primary',
        'description: 현장 데이터 조회',
        'model: ' + model,
        'permissions:',
        ...[
          '{"action":"*","resource":"*","effect":"deny"}',
          '{"action":"execute","resource":"*","effect":"allow"}',
          ...(settings ? ['{"action":"subagent","resource":"r3-worker","effect":"allow"}'] : []),
          '{"action":"plant_clickhouse_*","resource":"*","effect":"allow"}',
        ].map((v) => '  - ' + v),
        '---',
        '조회 도구로 확인하세요.',
      ].join('\n'),
    )
    await new Promise((ok, fail) => local.once('error', fail).listen(8961, host, ok))
    async function launch(bin, args) {
      const proc = spawn(bin, args, { cwd: project, env, stdio: 'ignore' })
      await once(proc, 'spawn')
      children.push(proc)
    }
    await launch(join(root, 'poc/.venv/bin/python'), [
      '-I',
      '-m',
      'uvicorn',
      'mcp_demo:app',
      '--app-dir',
      join(root, 'opencode/demo'),
      '--host',
      host,
      '--port',
      '8962',
    ])
    await ready(async () => (await fetch('http://127.0.0.1:8962/openapi.json')).ok, 'MCP')
    await launch(join(root, 'poc/.tools/opencode-v2/node_modules/@opencode/cli-linux-x64/bin/opencode'), [
      'serve',
      '--hostname',
      host,
      '--port',
      '8960',
      '--log-level',
      'error',
    ])
    const url = 'http://127.0.0.1:8960',
      password = env.OPENCODE_PASSWORD
    const client = new OpenCodeClient({ url, password, directory: project })
    await ready(
      async () =>
        (await client.mcp()).some((m) => m.name === 'plant_clickhouse' && m.status.status === 'connected'),
      'opencode',
    )
    bridge = await openBridge({ url, project, password, adminPassword, plugin: settings })
    await new Promise((ok, fail) => bridge.server.once('error', fail).listen(8969, host, ok))
    return {
      url: 'http://127.0.0.1:8969',
      adminPassword,
      project,
      close,
      async readOnlyBridge(local) {
        const readOnly = await openBridge({
          url,
          password,
          plugin: settings,
          ...(local ? { project } : { directory: project, adminPassword }),
        })
        await new Promise((ok, fail) => readOnly.server.once('error', fail).listen(8963, host, ok))
        return readOnly
      },
      reload: () =>
        fetch(url + '/api/location/reload', {
          method: 'POST',
          headers: { authorization: 'Basic ' + Buffer.from('opencode:' + password).toString('base64') },
        }),
    }
  } catch (e) {
    await close()
    throw e
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const demo = await startDemo(process.env.AGENT_OFFICE_ADMIN_PASSWORD)
  console.log('현장 ' + demo.url)
  if (!process.env.AGENT_OFFICE_ADMIN_PASSWORD)
    console.log('AGENT_OFFICE_ADMIN_PASSWORD가 설정되지 않아 읽기 전용입니다.')
  let stopping = false
  for (const signal of ['SIGINT', 'SIGTERM'])
    process.once(signal, async () => {
      if (!stopping) {
        stopping = true
        await demo.close()
      }
    })
}
