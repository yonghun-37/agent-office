import assert from 'node:assert/strict'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { copyFile, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { OpenCodeClient } from '@agent-office/opencode-adapter'
import { openBridge } from '../dist/http.js'

import { isolatedChildEnv, spawnOpenCode, stopChild } from '../../../scripts/opencode-process.mjs'
import { contractBinary } from '../../../scripts/contract-binary.mjs'

const repo = fileURLToPath(new URL('../../../', import.meta.url))
const bin = contractBinary()
const upstream = 'http://127.0.0.1:9067'
async function waitFor(fn, label) {
  const end = Date.now() + 15000
  while (Date.now() < end) {
    try {
      const value = await fn()
      if (value) return value
    } catch {}
    await sleep(150)
  }
  throw Error('Timeout: ' + label)
}

test(
  'live native settings add demo MCP and a Markdown worker, preserve hand edits and survive a reload',
  { timeout: 70000 },
  async (t) => {
    const root = await mkdtemp(
      join(process.env.AGENT_OFFICE_CONTRACT_STATE_DIR || tmpdir(), 'settings-test-'),
    )
    const project = join(root, 'project')
    await Promise.all(
      ['home', 'data', 'config', 'cache', 'state', 'runtime', 'tmp', 'project/.opencode/plugins'].map(
        (name) => mkdir(join(root, name), { recursive: true }),
      ),
    )
    t.after(() => rm(root, { recursive: true, force: true }))
    const path = join(project, 'opencode.jsonc')
    await writeFile(path, '{\n  // retained project note\n  "update":"disable", "share":"disabled"\n}\n')
    await copyFile(
      join(repo, 'packages/opencode-adapter/plugin/agent-office.mjs'),
      join(project, '.opencode/plugins/observer.ts'),
    )
    // Only opencode gets this XDG root. The bridge must use the server's
    // reported path and layer for settings inherited by this project.
    const userDir = join(root, 'config', 'opencode')
    await mkdir(userDir)
    const globalConfig = join(userDir, 'opencode.jsonc')
    await writeFile(
      globalConfig,
      JSON.stringify({
        mcp: {
          servers: { inherited: { type: 'remote', disabled: true, url: 'https://example.invalid/mcp' } },
        },
      }),
    )
    const env = {
      PATH: process.env.PATH,
      LANG: 'C.UTF-8',
      HOME: join(root, 'home'),
      TMPDIR: join(root, 'tmp'),
      XDG_CONFIG_HOME: join(root, 'config'),
      XDG_CACHE_HOME: join(root, 'cache'),
      XDG_DATA_HOME: join(root, 'data'),
      XDG_RUNTIME_DIR: join(root, 'runtime'),
      XDG_STATE_HOME: join(root, 'state'),
      XDG_CONFIG_DIRS: join(root, 'config'),
      XDG_DATA_DIRS: join(root, 'data'),
      OPENCODE_DISABLE_AUTOUPDATE: 'true',
      OPENCODE_DISABLE_MODELS_FETCH: 'true',
      OPENCODE_PASSWORD: 'fixture-upstream',
    }
    const proc = spawnOpenCode(
      bin,
      ['serve', '--port', '9067', '--hostname', '127.0.0.1', '--log-level', 'error'],
      {
        cwd: project,
        env: isolatedChildEnv(env),
        stdio: 'ignore',
      },
    )
    t.after(() => stopChild(proc))
    const demo = spawn(process.execPath, [join(repo, 'opencode/demo/mcp-demo.mjs'), '--port', '9065'], {
      cwd: project,
      env: isolatedChildEnv(env),
      stdio: 'ignore',
    })
    t.after(() => stopChild(demo))
    const client = new OpenCodeClient({ url: upstream, directory: project, password: env.OPENCODE_PASSWORD })
    await waitFor(async () => (await client.location()).directory === project, 'opencode boot')
    await waitFor(async () => (await fetch('http://127.0.0.1:9065/health')).ok, 'demo MCP boot')
    const bridge = await openBridge({
      url: upstream,
      project,
      password: 'fixture-upstream',
      adminPassword: 'fixture-bridge',
      plugin: true,
    })
    bridge.server.listen(9066, '127.0.0.1')
    await once(bridge.server, 'listening')
    t.after(() => bridge.close())
    const api = (route, method = 'GET', value, etag) =>
      fetch('http://127.0.0.1:9066/api/' + route, {
        method,
        headers: {
          authorization: 'Bearer fixture-bridge',
          'content-type': 'application/json',
          connection: 'close',
          ...(etag && { 'if-match': etag }),
        },
        body: value && JSON.stringify(value),
      })
    const write = async (route, value) => {
      const before = await api(route)
      const res = await api(route, 'PUT', value, before.headers.get('etag'))
      assert.equal(res.status, 200, await res.clone().text())
      return res
    }
    const catalog = await (await api('settings/catalog')).json()
    assert.equal(catalog.readFrom, 'server')
    assert.deepEqual(catalog.mcp.find((s) => s.id === 'inherited').origin, {
      os: process.platform,
      layer: 'global',
      path: globalConfig,
    })
    const endpoints = await api('native/config')
    const original = await readFile(path, 'utf8')
    await writeFile(path, original.replace('// retained project note', '// hand edited'))
    assert.equal(
      (
        await api(
          'native/config',
          'PUT',
          { edits: [{ path: ['model'], value: 'stale' }] },
          endpoints.headers.get('etag'),
        )
      ).status,
      412,
    )
    const server = { type: 'remote', oauth: false, url: 'http://127.0.0.1:9065/catalog/mcp' }
    const id = 'r3-worker'
    await write('native/config', {
      edits: [
        { path: ['mcp', 'servers', 'catalog'], value: server },
        {
          path: ['providers', 'r3'],
          value: {
            name: 'fixture',
            package: '@opencode/ai/providers/openai-compatible',
            settings: { baseURL: 'http://127.0.0.1:9065/v1' },
            models: { fixture: { name: 'fixture' } },
          },
        },
        { path: ['model'], value: 'r3/fixture' },
      ],
      secret: { provider: 'r3', value: 'fixture-only' },
    })
    assert.match(await readFile(path, 'utf8'), /\/\/ hand edited/)
    const check = await api('native/mcp-test', 'POST', { id: 'catalog' })
    assert.equal(check.status, 200, await check.clone().text())
    const state = await check.json()
    assert.equal(state.registry, true)
    assert.ok(
      state.tools.filter((t) => t.server === 'catalog').length >= 2,
      JSON.stringify(state.tools.map((t) => [t.server, t.tool])),
    )
    const permissions = state.tools
      .filter((t) => t.server === 'catalog')
      .slice(0, 2)
      .map((t) => ({ action: 'catalog_' + t.tool, resource: '*', effect: 'allow' }))
    await write('native/agents/' + id, {
      edits: [
        { path: ['mode'], value: 'subagent' },
        { path: ['model'], value: 'r3/fixture' },
        { path: ['description'], value: 'Review yield.' },
        { path: ['permissions'], value: permissions },
      ],
      prompt: 'Review the query.',
    })
    const status = async () => {
      const value = await (await api('settings/runtime')).json()
      return (
        value.agents?.some((a) => a.id === id && a.model.providerID === 'r3') &&
        value.mcp?.some((s) => s.name === 'catalog' && s.status === 'connected') &&
        value.tools?.some((t) => t.server === 'catalog')
      )
    }
    await waitFor(status, 'native watchers applying the local Markdown agent')
    const reload = await fetch(upstream + '/api/location/reload', {
      method: 'POST',
      headers: {
        authorization: 'Basic ' + Buffer.from('opencode:fixture-upstream').toString('base64'),
      },
    })
    assert.equal(reload.status, 204)
    await waitFor(status, 'provider, agent and MCP after native reload')
  },
)
