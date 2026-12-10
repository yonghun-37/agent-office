import { randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { createServer as createSocket } from 'node:net'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile, copyFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { OpenCodeClient } from '@agent-office/opencode-adapter'
import { startBridge } from '../apps/bridge/dist/startup.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const host = '127.0.0.1'
const demoPorts = Array.from({ length: 10 }, (_, i) => 8960 + i)
async function choosePorts(
  choices = [
    ['bridge', process.env.AGENT_OFFICE_PORT, 8969],
    ['upstream', process.env.AGENT_OFFICE_OPENCODE_PORT, 8960],
    ['model', process.env.AGENT_OFFICE_MODEL_PORT, 8961],
    ['mcp', process.env.AGENT_OFFICE_MCP_PORT, 8962],
  ],
) {
  const result = {}
  const chosen = new Set()
  // Honor explicitly requested ports before selecting defaults for other services.
  choices.sort((a, b) => Number(!!b[1]) - Number(!!a[1]))
  for (const [role, setting, preferred] of choices) {
    for (const port of setting ? [Number(setting)] : [preferred, ...demoPorts]) {
      if (chosen.has(port) || !demoPorts.includes(port)) continue
      const probe = createSocket()
      try {
        await new Promise((ok, fail) => probe.once('error', fail).listen(port, host, ok))
        await new Promise((ok) => probe.close(ok))
        result[role] = port
        chosen.add(port)
        break
      } catch (error) {
        if (error.code !== 'EADDRINUSE') throw error
      }
    }
    if (!result[role]) throw new Error('No available demo port (8960–8969) for ' + role)
  }
  return result
}

async function ready(check, label, child, signal) {
  for (let n = 0; n < 140; n++) {
    signal?.throwIfAborted()
    if (child.exitCode !== null || child.signalCode !== null)
      throw new Error(label + ' exited during startup')
    try {
      if (await check()) return
    } catch {}
    await delay(150)
  }
  throw new Error(label + ' 준비 시간 초과')
}

// The fixture makes one read-only demo MCP call per user turn. OpenCode owns
// tool discovery, execution, session storage, compaction and SSE delivery.
async function respond(req, res, selectTool, finalText) {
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
  const needsTool = !turn.some((m) => m.role === 'tool')
  let name = needsTool ? (direct ?? (names.includes('execute') ? 'execute' : undefined)) : undefined
  const prompt = JSON.stringify(turn[0]?.content ?? '')
  const sql = prompt.includes('R9-FAIL')
    ? 'SELECT * FROM nonexistent_fixture_table'
    : 'SELECT 1 AS verified'
  let args =
    name === 'execute'
      ? { code: 'return await tools.plant_clickhouse.clickhouse_query({sql:"' + sql + '"})' }
      : { sql }
  if (needsTool && prompt.includes('R3-DELEGATE') && names.includes('subagent')) {
    name = 'subagent'
    args = {
      agent: 'r3-worker',
      description: '카탈로그 조회',
      prompt: 'R3-WORKER: 수율 자료를 확인하세요.',
    }
  } else if (needsTool && prompt.includes('R3-WORKER')) {
    name =
      names.find((n) => n?.endsWith('catalog_search')) ??
      (names.includes('execute') ? 'execute' : undefined)
    args =
      name === 'execute'
        ? { code: 'return await tools.r3_catalog.catalog_search({query:"yield"})' }
        : { query: 'yield' }
  }
  let calls = name ? [{ name, args }] : []
  if (selectTool && needsTool) {
    const call = selectTool(prompt, names)
    if (call) calls = Array.isArray(call) ? call : [call]
  }
  const result = calls.length
    ? {
        tool_calls: calls.map(({ name, args }, index) => ({
          index,
          id: 'call_' + randomBytes(5).toString('hex'),
          type: 'function',
          function: { name, arguments: JSON.stringify(args) },
        })),
      }
    : { content: finalText ?? '조회 결과를 확인했습니다.' }
  const reason = calls.length ? 'tool_calls' : 'stop'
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
  { settings = false, signal, selectTool, finalText, testPorts, upstreamOnly = false } = {},
) {
  const ports = testPorts ?? (await choosePorts())
  const url = 'http://' + host + ':' + ports.upstream
  const providerUrl = 'http://' + host + ':' + ports.model + '/v1'
  const mcpUrl = 'http://' + host + ':' + ports.mcp
  const dir = await mkdtemp(join(process.env.AGENT_OFFICE_CONTRACT_STATE_DIR ?? tmpdir(), 'viewer-'))
  const project = join(dir, 'hbm-analysis'),
    children = []
  const local = createServer(
    (req, res) =>
      void respond(req, res, selectTool, finalText).catch(() => {
        res.statusCode = 500
        res.end()
      }),
  )
  let bridge, closing
  const close = () => (closing ??= cleanup())
  async function cleanup() {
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
    signal?.throwIfAborted()
    await mkdir(join(project, '.opencode', 'agents'), { recursive: true })
    for (const name of ['README.md', 'anomaly-codes.md', 'yield-guide.md'])
      await copyFile(join(root, 'opencode/demo/project', name), join(project, name))
    const env = {
      PATH: process.env.PATH,
      LANG: 'C.UTF-8',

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
              settings: { baseURL: providerUrl, apiKey: 'demo' },
              models: { fixture: { name: 'fixture', limit: { context: 32000, output: 2000 } } },
            },
          },
          agents: { title: { model } },
          mcp: {
            servers: {
              plant_clickhouse: { type: 'remote', oauth: false, url: mcpUrl + '/clickhouse/mcp' },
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
    await new Promise((ok, fail) => local.once('error', fail).listen(ports.model, host, ok))
    async function launch(bin, args) {
      const proc = spawn(bin, args, { cwd: project, env, stdio: 'ignore' })
      await once(proc, 'spawn')
      children.push(proc)
      return proc
    }
    const mcp = await launch(process.execPath, [
      join(root, 'opencode/demo/mcp-demo.mjs'),
      '--port',
      String(ports.mcp),
    ])
    await ready(async () => (await fetch(mcpUrl + '/health')).ok, 'MCP', mcp, signal)
    const configuredBin = process.env.AGENT_OFFICE_OPENCODE_BIN || 'opencode'
    const binary =
      configuredBin.includes('/') && !isAbsolute(configuredBin) ? resolve(configuredBin) : configuredBin
    const upstream = await launch(binary, [
      'serve',
      '--hostname',
      host,
      '--port',
      String(ports.upstream),
      '--log-level',
      'error',
    ])
    const password = env.OPENCODE_PASSWORD
    const client = new OpenCodeClient({ url, password, directory: project })
    await ready(
      async () =>
        (await client.mcp()).some((m) => m.name === 'plant_clickhouse' && m.status.status === 'connected'),
      'opencode',
      upstream,
      signal,
    )
    if (!upstreamOnly) {
      bridge = await startBridge(
        { url, project, password, adminPassword, plugin: settings },
        host,
        ports.bridge,
      )
    }
    signal?.throwIfAborted()
    return {
      url: 'http://' + host + ':' + ports.bridge,
      connection: { url, password, project },
      providerUrl,
      client,
      mcpUrl,
      children,
      adminPassword,
      project,
      close,
      async readOnlyBridge(local) {
        const { readOnly: readOnlyPort } = await choosePorts([['readOnly', undefined, 8963]])
        const readOnly = await startBridge(
          {
            url,
            password,
            plugin: settings,
            ...(local ? { project } : { directory: project, adminPassword }),
          },
          host,
          readOnlyPort,
        )
        return { ...readOnly, url: 'http://' + host + ':' + readOnlyPort }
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
  const stop = new AbortController()
  let demo
  for (const signal of ['SIGINT', 'SIGTERM'])
    process.once(signal, () => {
      stop.abort()
      void demo?.close()
    })
  try {
    demo = await startDemo(process.env.AGENT_OFFICE_ADMIN_PASSWORD, { settings: true, signal: stop.signal })
    console.log('현장 ' + demo.url)
    if (!demo.adminPassword) console.log('AGENT_OFFICE_ADMIN_PASSWORD가 설정되지 않아 읽기 전용입니다.')
    for (const child of demo.children)
      child.once('exit', () => {
        if (!stop.signal.aborted) {
          console.error('Demo service exited')
          stop.abort()
          process.exitCode = 1
          void demo.close()
        }
      })
  } catch (error) {
    if (!stop.signal.aborted) {
      console.error(
        error.code === 'ENOENT' ? 'Install OpenCode or set AGENT_OFFICE_OPENCODE_BIN.' : error.message,
      )
      process.exitCode = 1
    }
  }
}
