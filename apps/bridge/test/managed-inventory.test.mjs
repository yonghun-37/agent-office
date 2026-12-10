import assert from 'node:assert/strict'
import { once } from 'node:events'
import { copyFile, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'
import test from 'node:test'
import { OpenCodeClient } from '@agent-office/opencode-adapter'
import { demoServer } from '../../../opencode/demo/mcp-demo.mjs'
import { isolatedChildEnv } from '../../../scripts/opencode-process.mjs'
import { ManagedServer } from '../dist/projects/managed.js'

test('a managed folder discovers uncalled tools and coexists with an installed event observer', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'managed-inventory-'))
  const directory = join(root, 'project')
  await mkdir(directory)
  const mcp = demoServer()
  t.after(async () => {
    if (mcp.listening) await new Promise(resolve => mcp.close(resolve))
    await rm(root, { recursive: true, force: true })
  })
  const paths = isolatedChildEnv({
    HOME: join(root, 'home'),
    XDG_CONFIG_HOME: join(root, 'config'),
    XDG_CACHE_HOME: join(root, 'cache'),
    XDG_DATA_HOME: join(root, 'data'),
    XDG_RUNTIME_DIR: join(root, 'runtime'),
    XDG_STATE_HOME: join(root, 'state'),
    TMPDIR: join(root, 'tmp'),
  })
  const dirs = [...new Set(Object.values(paths).filter(p => p?.startsWith(root)))]
  await Promise.all(dirs.map(p => mkdir(p, { recursive: true })))
  const env = {
    ...paths,
    OPENCODE_DISABLE_AUTOUPDATE: 'true',
    OPENCODE_DISABLE_MODELS_FETCH: 'true',
    OPENCODE_CONFIG_CONTENT: '{"plugins":["opencode.*"],"agents":{"from-content":{"description":"inline agent"}}}',
  }
  const previous = new Map(Object.keys(env).map(key => [key, process.env[key]]))
  Object.assign(process.env, env)
  t.after(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  mcp.listen(9068, '127.0.0.1')
  await once(mcp, 'listening')
  const extra = join(root, 'company-plugin')
  await mkdir(extra)
  await writeFile(join(extra, 'package.json'), JSON.stringify({
    name: 'company-tools', type: 'module', exports: { './server': './server.mjs' },
  }))
  await writeFile(join(extra, 'server.mjs'), "export default { id: 'company-tools', async setup() {} }")
  const config = JSON.stringify({
    plugins: [pathToFileURL(extra + '/').href],
    mcp: { servers: { factory: { type: 'remote', url: 'http://127.0.0.1:9068/catalog/mcp', oauth: false } } },
  })
  await writeFile(join(directory, 'opencode.json'), config)
  const listen = Server.prototype.listen
  t.mock.method(Server.prototype, 'listen', function (port, ...args) {
    return listen.call(this, port === 0 ? 9067 : port, ...args)
  })
  for (const legacyObserver of [false, true]) {
    if (legacyObserver) {
      const plugins = join(directory, '.opencode/plugins')
      await mkdir(plugins, { recursive: true })
      await copyFile(new URL('../../../packages/opencode-adapter/plugin/agent-office.mjs', import.meta.url), join(plugins, 'office.ts'))
    }
    const service = new ManagedServer(directory, 'fixture-pass', () => {})
    try {
      const url = await service.start()
      const client = new OpenCodeClient({ url, directory, password: 'fixture-pass' })
      const inline = (await client.config()).find(d => d.info?.agents?.['from-content'])
      assert.ok(inline.info.plugins.includes('opencode.*'))
      let found = false
      let lastError
      for (let i = 0; i < 75; i++) {
        try {
          const { tools } = await client.inventory()
          found = tools.some(t => t.server === 'factory' && t.tool === 'catalog_table')
        } catch (error) { lastError = error }
        if (found) break
        await sleep(150)
      }
      assert.ok(found, 'uncalled catalog_table missing: ' + (lastError?.message ?? 'empty registry'))
      const endpoint = new URL('/api/plugin', url)
      endpoint.searchParams.set('location[directory]', directory)
      const response = await fetch(endpoint, {
        headers: { authorization: 'Basic ' + Buffer.from('opencode:fixture-pass').toString('base64') },
      })
      const activePlugins = (await response.json()).data
      assert.ok(activePlugins.some(p => p.id === 'company-tools' && p.state.status === 'active'),
        'existing configured project plugin remains active')
      const officePlugins = activePlugins.filter(p => p.id?.startsWith('agent-office-'))
      assert.deepEqual(officePlugins.map(p => [p.id, p.state.status]).sort(), legacyObserver
        ? [['agent-office-inventory', 'active'], ['agent-office-observer', 'active']]
        : [['agent-office-inventory', 'active']])
      assert.equal(await readFile(join(directory, 'opencode.json'), 'utf8'), config)
    } finally {
      await service.stop()
    }
  }
})
