import assert from 'node:assert/strict'
import { posix, win32 } from 'node:path'
import test from 'node:test'
import {
  classifyConfigPath,
  discoverConfig,
  mergeConfigDocuments,
  serverConfigDocuments,
} from '../dist/discovery.js'

for (const platform of ['linux', 'darwin', 'win32']) {
  const path = platform === 'win32' ? win32 : posix
  const home = platform === 'win32' ? 'C:\\Users\\Worker' : '/home/worker'
  const project = path.join(home, 'team', 'project')
  const global = path.join(home, '.config', 'opencode')
  const env =
    platform === 'win32'
      ? { USERPROFILE: home, APPDATA: path.join(home, 'AppData', 'Roaming') }
      : { HOME: home }
  test(platform + ' loads opencode 2.3.2 config documents in native order', () => {
    const override = path.join(home, 'override')
    const explicit = path.join(home, 'explicit.json')
    const sources = [
      [path.join(override, 'opencode.json'), 'config-dir'],
      [explicit, 'explicit'],
      [path.join(home, 'team', 'opencode.json'), 'project'],
      [path.join(project, 'opencode.json'), 'project'],
      [path.join(project, 'opencode.jsonc'), 'project'],
      [path.join(home, 'team', '.opencode', 'opencode.jsonc'), 'project-dir'],
      [path.join(project, '.opencode', 'opencode.json'), 'project-dir'],
      [path.join(project, '.opencode', 'opencode.jsonc'), 'project-dir'],
    ]
    const doc = (i) =>
      JSON.stringify({
        model: 'vendor/model' + i,
        providers: { vendor: { name: 'Vendor ' + i, models: { ['m' + i]: {} } } },
        mcp: {
          servers: {
            tools: i
              ? { type: 'local', command: ['worker'] }
              : { type: 'remote', url: 'https://local.example.test' },
          },
        },
      })
    const entries = new Map(sources.map(([p], i) => [p, '// config\r\n' + doc(i)]))
    entries.set(path.join(global, 'opencode.jsonc'), doc('shadow'))
    const read = (p) => entries.get(p)
    const options = {
      platform,
      path,
      env: {
        ...env,
        OPENCODE_CONFIG_DIR: override,
        OPENCODE_CONFIG: explicit,
        OPENCODE_CONFIG_CONTENT: '{"model":"env/inline"}',
      },
      read,
    }
    const result = discoverConfig(project, options)
    assert.deepEqual(
      result.documents.map(({ origin }) => [origin.path, origin.layer]),
      [...sources, [null, 'content']],
    )
    const { config, origins } = mergeConfigDocuments(result.documents)
    assert.equal(config.model, 'env/inline')
    assert.equal(config.providers.vendor.name, 'Vendor 7')
    assert.deepEqual(
      Object.keys(config.providers.vendor.models),
      sources.map((_, i) => 'm' + i),
    )
    assert.deepEqual(config.mcp.servers.tools, { type: 'local', command: ['worker'] })
    assert.equal(origins.model.layer, 'content')
    assert.equal(origins.models.vendor.m0.path, sources[0][0])
    assert.equal(origins.providers.vendor.os, platform)
    assert.equal(origins.mcp.tools.path, sources.at(-1)[0])
    assert.equal(result.configDir, override)
    assert.equal(result.authPath, path.join(home, '.local', 'share', 'opencode', 'auth.json'))
  })
  test(platform + ' uses XDG/home directories and never reads APPDATA config or auth data', () => {
    const reads = []
    const read = (filename) => {
      reads.push(filename)
      return undefined
    }
    const opts = { platform, path, env, read }
    assert.equal(discoverConfig(project, opts).configDir, global)
    const xdg = path.join(home, 'other')
    const result = discoverConfig(project, {
      ...opts,
      env: { ...env, XDG_CONFIG_HOME: xdg, XDG_DATA_HOME: xdg },
    })
    assert.equal(result.configDir, path.join(xdg, 'opencode'))
    assert.equal(result.dataDir, path.join(xdg, 'opencode'))
    assert.equal(result.authPath, path.join(xdg, 'opencode', 'auth.json'))
    assert.ok(reads.every((p) => !p.endsWith('auth.json') && !p.includes('AppData')))
  })
}

test('remote path attribution uses server path syntax and does not borrow bridge environment', () => {
  const file = 'c:\\Work\\.opencode\\opencode.jsonc'
  assert.deepEqual(classifyConfigPath(file, 'C:\\WORK\\app', { remote: true }), {
    path: file,
    os: 'win32',
    layer: 'project-dir',
  })
  assert.equal(classifyConfigPath('/srv/custom.json', '/repo', { remote: true }).os, 'posix')
  assert.equal(classifyConfigPath(undefined, '', { remote: true }).os, 'unknown')
})

test('offline settings also recognize the legacy provider and named MCP shapes accepted by 2.3.2', () => {
  const data = {
    provider: {
      demo: {
        name: 'Demo',
        npm: '@ai-sdk/openai-compatible',
        models: { alpha: { name: 'Alpha' } },
        options: { baseURL: 'https://example.test', apiKey: '{env:DEMO_KEY}' },
      },
    },
    mcp: {
      old: { type: 'local', command: ['demo'], enabled: false },
      servers: { modern: { type: 'local', command: ['other'] } },
    },
  }
  const result = discoverConfig('/team', {
    platform: 'linux',
    env: { HOME: '/home/fixture' },
    read: (p) => (p === '/team/opencode.json' ? JSON.stringify(data) : undefined),
  })
  const { config, origins } = mergeConfigDocuments(result.documents)
  assert.equal(config.providers.demo.settings.apiKey, '{env:DEMO_KEY}')
  assert.equal(config.providers.demo.settings.baseURL, 'https://example.test')
  assert.equal(config.providers.demo.models.alpha.name, 'Alpha')
  assert.equal(config.providers.demo.package, 'aisdk:@ai-sdk/openai-compatible')
  assert.equal(config.mcp.servers.old.disabled, true)
  assert.equal(config.mcp.servers.modern.command[0], 'other')
  assert.equal(origins.models.demo.alpha.layer, 'project')
})

test('managed settings override inline and disabled project discovery skips ancestor configs', () => {
  const docs = discoverConfig('/home/team/project', {
    platform: 'linux',
    env: {
      HOME: '/home/team',
      OPENCODE_CONFIG_PROJECT_DISABLE: '1',
      OPENCODE_CONFIG_CONTENT: '{"model":"inline/m"}',
    },
    read: (p) =>
      ['opencode.json', 'opencode.jsonc'].includes(posix.basename(p)) ? '{"model":"managed/m"}' : undefined,
  }).documents
  assert.deepEqual(
    docs.map((d) => d.origin.layer),
    ['global', 'global', 'content', 'managed', 'managed'],
  )
  assert.equal(mergeConfigDocuments(docs).origins.model.layer, 'managed')
})

test('native directory markers distinguish pathless inline config from remote integrations', () => {
  const entries = [
    { type: 'document', info: {} },
    { type: 'document', path: '/opt/team-settings/opencode.jsonc', info: {} },
    { type: 'directory', path: '/opt/team-settings' },
    { type: 'document', path: '/service/custom.json', info: {} },
    { type: 'document', path: '/repo/opencode.json', info: {} },
    { type: 'document', info: {} },
    { type: 'document', path: '/etc/opencode/opencode.json', info: {} },
    { type: 'directory', path: '/etc/opencode' },
    { type: 'document', path: '/Library/Managed Preferences/worker/ai.opencode.managed.plist', info: {} },
  ]
  assert.deepEqual(
    serverConfigDocuments(entries, '/repo', { remote: true }).map((d) => d.origin.layer),
    ['runtime', 'global', 'explicit', 'project', 'content', 'managed', 'managed'],
  )
  assert.equal(
    serverConfigDocuments([{ type: 'document', info: {} }], '/repo', { remote: true })[0].origin.layer,
    'runtime',
  )
})
