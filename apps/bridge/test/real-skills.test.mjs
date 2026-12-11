import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { rulesForLevel } from '@agent-office/opencode-adapter/permissions'
import { startDemo } from '../../../scripts/viewer-demo.mjs'

test('OpenCode 2.3.2 discovers project, global and URL skills and enforces native skill IDs', { timeout: 90000 }, async t => {
  const skillId = 'yield-procedure'
  const marker = 'R48 skill instructions reached the native tool.'
  const demo = await startDemo('r48-real-skills', {
    settings: true, partTeams: false,
    testPorts: { upstream: 9350, model: 9351, mcp: 9352, bridge: 9353 },
    selectTool: (prompt, names) => prompt.includes('R48-CALL') && names.includes('skill')
      ? { name: 'skill', args: { id: skillId } } : undefined,
  })
  t.after(() => demo.close())

  const remote = createServer((req, res) => {
    if (req.url === '/registry/index.json') {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ skills: [{ name: 'registry-guide', version: '1', files: ['SKILL.md'] }] }))
    } else if (req.url === '/registry/registry-guide/SKILL.md') {
      res.end('---\nname: Registry guide\ndescription: Imported over HTTP\n---\nRemote instructions')
    } else {
      res.writeHead(404).end()
    }
  })
  remote.listen(9354, '127.0.0.1')
  await once(remote, 'listening')
  t.after(() => new Promise(resolve => remote.close(resolve)))

  const api = (route, method = 'GET', value, etag, admin = true) =>
    fetch(demo.url + '/api/' + route, {
      method,
      headers: {
        ...(admin && { authorization: 'Bearer ' + demo.adminPassword }),
        'content-type': 'application/json',
        ...(etag && { 'if-match': etag }),
      },
      body: value === undefined ? undefined : JSON.stringify(value),
    })
  const save = async (route, value, method = 'PUT', previous = route) => {
    const before = await api(previous)
    const response = await api(route, method, value, before.headers.get('etag'))
    assert.equal(response.status, 200, await response.text())
  }
  assert.match((await demo.client.detect()).version, /^2\.3\.2(?:$|[-+])/)
  const projectRoute = 'native/skills/' + skillId
  assert.equal((await api(projectRoute, 'PUT', { description: 'Unauthorized', markdown: '' }, '"missing"', false)).status, 401)
  await save(projectRoute, { description: 'How to review yield', markdown: marker })
  await t.waitFor(async () => {
    assert.ok((await demo.client.skills()).some(skill => skill.id === skillId),
      `OpenCode has not discovered ${skillId}`)
  }, { timeout: 15000 })

  // The label differs from the directory ID used by the native tool and permissions.
  const skillPath = join(demo.project, '.opencode/skills', skillId, 'SKILL.md')
  await writeFile(skillPath, '---\nname: Yield Procedure\ndescription: How to review yield\n---\n' + marker)
  const configDirectory = join(dirname(demo.project), 'xdg_config_home/opencode/skills/team-guide')
  await mkdir(configDirectory, { recursive: true })
  await writeFile(join(configDirectory, 'SKILL.md'), '---\nname: Team Guide\ndescription: A global guide\n---\nTeam instructions')
  await save('native/skills', { url: 'http://127.0.0.1:9354/registry' }, 'POST', 'native/config')

  for (const [id, effect] of [['skill-allowed', 'allow'], ['skill-blocked', 'deny']]) {
    const permissions = [
      ...rulesForLevel('read'),
      { action: 'skill', resource: skillId, effect },
      // The denied agent can load a different skill, so the native tool itself stays exposed.
      { action: 'skill', resource: 'team-guide', effect: 'allow' },
    ]
    await save('native/agents/' + id, {
      edits: [{ path: ['mode'], value: 'primary' }, { path: ['permissions'], value: permissions }],
      prompt: 'Load the requested skill.',
    })
  }
  assert.equal((await demo.reload()).status, 204)
  let catalog
  await t.waitFor(async () => {
    const response = await api('settings/skills')
    assert.ok(response.ok)
    catalog = await response.json()
    assert.ok(catalog.some(skill => skill.id === skillId && skill.agents.some(agent => agent.id === 'skill-allowed')) &&
      catalog.some(skill => skill.id === 'team-guide') && catalog.some(skill => skill.id === 'registry-guide'), JSON.stringify(catalog))
  }, { timeout: 15000 })
  const found = catalog.find(skill => skill.id === skillId)
  assert.equal(found.name, 'Yield Procedure')
  assert.equal(found.description, 'How to review yield')
  assert.equal(found.source, 'project')
  assert.equal(found.editable, true)
  assert.ok(!found.agents.some(agent => agent.id === 'skill-blocked'))
  assert.equal(catalog.find(skill => skill.id === 'team-guide').source, 'global')
  assert.equal(catalog.find(skill => skill.id === 'registry-guide').source, 'url')

  async function callSkill(agent) {
    const session = await demo.client.create({ agent })
    assert.equal(session.agent, agent)
    await demo.client.prompt(session.id, 'R48-CALL')
    return t.waitFor(async () => {
      const { data } = await demo.client.messages(session.id)
      const call = data.flatMap(message => message.content ?? []).find(part => part.type === 'tool' && part.name === 'skill' &&
        ['completed', 'error'].includes(part.state?.status))
      assert.ok(call, `OpenCode has not finished the skill call for ${agent}`)
      return call.state
    }, { timeout: 15000 })
  }
  const allowed = await callSkill('skill-allowed')
  assert.equal(allowed.status, 'completed', JSON.stringify(allowed))
  assert.ok(JSON.stringify(allowed).includes(marker))
  const denied = await callSkill('skill-blocked')
  assert.equal(denied.status, 'error', JSON.stringify(denied))
  assert.match(JSON.stringify(denied), /permission\.rejected|permission denied|unable to load skill/i)
  assert.ok(!JSON.stringify(denied).includes(marker))

  const capability = 'native/capabilities'
  const setGlobal = async enabled => {
    const revision = (await api(capability)).headers.get('etag')
    const result = await api(capability, 'PUT', { changes: [{ kind: 'skill', id: skillId, enabled }] }, revision)
    assert.equal(result.status, 200, await result.text())
    assert.equal((await demo.reload()).status, 204)
  }
  await setGlobal(false)
  await t.waitFor(async () => {
    assert.ok(!(await demo.client.skills()).some(skill => skill.id === skillId))
  }, { timeout: 15000 })
  const hidden = (await (await api('settings/skills')).json()).find(skill => skill.id === skillId)
  assert.equal(hidden.disabled, true)
  assert.deepEqual(hidden.agents, [])
  assert.equal((await callSkill('skill-allowed')).status, 'error')
  await setGlobal(true)
  await t.waitFor(async () => {
    assert.ok((await demo.client.skills()).some(skill => skill.id === skillId))
  }, { timeout: 15000 })
  assert.equal((await callSkill('skill-allowed')).status, 'completed')

})
