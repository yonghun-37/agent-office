import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const stage = join(root, '.agent-office')
const read = path => readFileSync(path, 'utf8')
const json = path => JSON.parse(read(path))

function fixture(t) {
  mkdirSync(stage, { recursive: true })
  const dir = mkdtempSync(join(stage, 'team-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const team = {
    default_agent: 'alice',
    providers: { office: { package: '@opencode/ai/providers/openai-compatible',
      base_url: 'https://example.test/v1', api_key: '{file:/nonexistent/office-test.key}' } },
    models: { strong: 'office/family/large', fast: 'office/small' },
    mcp: { plant_catalog: { url: '{env:CATALOG_URL}', headers: { Authorization: 'Bearer {env:CATALOG_TOKEN}' } } },
    agents: {
      alice: { role: 'leader', model: 'strong', tools: ['read', 'plant_catalog_*'], delegates_to: ['bob'] },
      bob: { role: 'subagent', model: 'fast', tools: ['grep', 'plant_catalog_search'] },
    },
  }
  const out = join(dir, 'opencode')
  function run(...flags) {
    const path = join(dir, 'team.json')
    writeFileSync(path, JSON.stringify(team))
    return spawnSync(process.execPath, [join(root, 'opencode/build-team-config.mjs'), path, out, ...flags],
      { encoding: 'utf8' })
  }
  return { team, out, run }
}

test('check prints per-agent aliases, model IDs and tools without writing or resolving secrets', t => {
  const { run, out } = fixture(t)
  const result = run('--check')
  assert.equal(result.status, 0, result.stderr)
  for (const item of ['alice', 'strong', 'office/family/large', 'plant_catalog_*', 'bob', 'fast']) {
    assert.ok(result.stdout.includes(item), item)
  }
  assert.doesNotMatch(result.stdout, /nonexistent|CATALOG_TOKEN|https:\/\//)
  assert.equal(existsSync(out), false)
})

test('native config, agent permissions and public roster agree after generation and removal of an agent', t => {
  const { team, run, out } = fixture(t)
  const result = run()
  assert.equal(result.status, 0, result.stderr)
  const config = json(join(out, 'opencode.json'))
  assert.equal(config.model, 'office/family/large')
  assert.deepEqual(Object.keys(config.providers.office.models).sort(), ['family/large', 'small'])
  assert.equal(config.providers.office.settings.apiKey, '{file:/nonexistent/office-test.key}')
  assert.equal(config.mcp.servers.plant_catalog.headers.Authorization, 'Bearer {env:CATALOG_TOKEN}')
  for (const [name, model] of [['alice', 'office/family/large'], ['bob', 'office/small']]) {
    const front = read(join(out, 'agents', name + '.md')).split('\n---\n', 1)[0]
    assert.match(front, new RegExp('model: "' + model + '"'))
    const rules = front.split('\n').filter(line => line.startsWith('  - ')).map(line => JSON.parse(line.slice(4)))
    assert.deepEqual(rules[0], { action: '*', resource: '*', effect: 'deny' })
    for (const resource of ['*.env*', '*.pem', '*.key', '*.p12', '*.pfx', '*id_rsa*', '*id_ed25519*',
      '*.git/*', '*.opencode/*', '*opencode.json*', '*.agent-office/*', 'mcp:*']) {
      const matches = rules.filter(rule => rule.action === 'read' && ['*', resource].includes(rule.resource))
      assert.deepEqual(matches.at(-1), { action: 'read', resource, effect: 'deny' })
    }
    const tools = rules.filter(rule => rule.effect === 'allow').map(rule => [rule.action, rule.resource])
    assert.deepEqual(tools, name === 'alice' ? [['read', '*'], ['plant_catalog_*', '*'], ['subagent', 'bob']]
      : [['grep', '*'], ['plant_catalog_search', '*']])
  }
  assert.deepEqual(json(join(out, 'roster.json')), { default_agent: 'alice', agents: [
    { name: 'alice', role: 'leader', model_alias: 'strong', model_id: 'office/family/large',
      tools: ['read', 'plant_catalog_*'], delegates_to: ['bob'] },
    { name: 'bob', role: 'subagent', model_alias: 'fast', model_id: 'office/small',
      tools: ['grep', 'plant_catalog_search'], delegates_to: [] },
  ] })
  for (const name of ['agent-office.ts', 'office-ask-guard.ts']) {
    assert.equal(read(join(out, 'plugins', name)), read(join(root, 'opencode', name)))
  }
  delete team.agents.bob
  delete team.agents.alice.delegates_to
  assert.equal(run().status, 0)
  assert.equal(existsSync(join(out, 'agents/bob.md')), false)
})

test('secrets and unsafe paths or references are rejected without echoing their values', t => {
  const { team, run, out } = fixture(t)
  for (const [target, key, value, expected] of [
    [team.providers.office, 'api_key', 'test-secret-value', 'providers.office.api_key'],
    [team.mcp.plant_catalog.headers, 'Authorization', 'Bearer test-secret-value', 'mcp.plant_catalog.headers.Authorization'],
    [team.mcp.plant_catalog, 'url', 'https://a:test-secret-value@host/', 'mcp.plant_catalog.url'],
    [team.providers.office, 'base_url', 'https://host/?api_key=test-secret-value', 'providers.office.base_url'],
    [team.agents.alice, 'model', 'missing', 'agents.alice.model'],
    [team.agents.alice, 'prompt', '../outside.md', 'agents.alice.prompt'],
    [team.agents.alice, 'delegates_to', ['missing'], 'agents.alice.delegates_to'],
    [team.agents.alice, 'permissions', [], 'agents.alice.permissions'],
  ]) {
    const old = target[key]
    target[key] = value
    const result = run()
    assert.notEqual(result.status, 0)
    assert.ok(result.stderr.includes(expected), result.stderr)
    assert.match(result.stderr, /[가-힣]/)
    assert.doesNotMatch(result.stderr + result.stdout, /test-secret-value/)
    assert.equal(existsSync(out), false)
    if (old === undefined) delete target[key]
    else target[key] = old
  }
})

test('mutating and unregistered tools require a boolean opt-in and cannot bypass delegation or wildcards', t => {
  const { team, run } = fixture(t)
  for (const tool of ['write', 'edit', 'patch', 'bash', 'shell', 'future_tool', 'unregistered_search']) {
    team.agents.bob.tools = [tool]
    team.agents.bob.allow_write = false
    assert.match(run('--check').stderr, /agents\.bob\.tools/)
    team.agents.bob.allow_write = true
    const result = run('--check')
    assert.equal(result.status, 0, result.stderr)
  }
  for (const tool of ['*', 's*', 'subagent', 'unknown_*']) {
    team.agents.bob.tools = [tool]
    assert.match(run('--check').stderr, /agents\.bob\.tools/)
  }
})

test('public identifiers cannot expose literal credentials or contain malformed provider/model paths', t => {
  const { team, run } = fixture(t)
  const secret = 'sk-demo-private-token'
  for (const model of ['office/family//small', 'office/../key', 'office/__proto__', 'office/' + secret]) {
    team.models.strong = model
    const result = run('--check')
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /models\.strong/)
    assert.ok(!(result.stdout + result.stderr).includes(secret))
  }
  team.models.strong = 'office/family/large'
  team.agents[secret] = team.agents.bob
  const result = run('--check')
  assert.notEqual(result.status, 0)
  assert.ok(!(result.stdout + result.stderr).includes(secret))
})

test('generation leaves an existing populated source directory intact', t => {
  const { run, out } = fixture(t)
  mkdirSync(join(out, 'agents'), { recursive: true })
  writeFileSync(join(out, 'agents', 'work.md'), 'user-authored')
  const result = run()
  assert.notEqual(result.status, 0)
  assert.equal(read(join(out, 'agents/work.md')), 'user-authored')
  assert.equal(existsSync(join(out, 'opencode.json')), false)
})

test('file agents, templates and native request options compile under the same permission policy', t => {
  const { team, run, out } = fixture(t)
  const agentsDir = join(out, '..', 'agents')
  mkdirSync(agentsDir)
  const path = join(agentsDir, 'bob.md')
  team.agents.bob = 'agents/bob.md'
  team.fallback_model = 'fast'
  team.mcp.plant_catalog.enabled = false
  writeFileSync(path, [
    '---', 'name: 연구원', 'role: subagent', 'model: fast', 'tools: [grep, plant_catalog_search]',
    'temperature: 0.4', 'max_tokens: 512', 'character: researcher', 'suit: researcher-suit',
    'activities: [catalog]', '---', '{{team}} | {{tools}} | {{activities}}',
  ].join('\n'))
  const report = run()
  assert.equal(report.status, 0, report.stderr)
  const generated = read(join(out, 'agents/bob.md'))
  assert.match(generated, /alice, bob \(연구원\) \| grep, plant_catalog_search \| catalog/)
  assert.match(generated, /request: {"body":{"temperature":0.4,"max_tokens":512}}/)
  assert.match(generated, /"resource":"\*\.env\*","effect":"deny"/)
  assert.equal(json(join(out, 'opencode.json')).mcp.servers.plant_catalog.disabled, true)
  assert.equal(json(join(out, 'roster.json')).fallback_model, 'office/small')
  writeFileSync(path, '---\nrole: leader\nmodel: fast\ntools: []\n---\n')
  assert.match(run('--check').stderr, /정확히 한 명/)
  team.agents.bob = { role: 'subagent', model: 'fast', tools: [], max_tokens: 2.5 }
  assert.match(run('--check').stderr, /max_tokens/)
  team.agents.bob.max_tokens = 512
  team.models.fast = 'office/{env:OFFICE_LLM_API_KEY}'
  assert.match(run('--check').stderr, /모델 참조/)
})
