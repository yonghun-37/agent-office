import test from 'node:test'
import assert from 'node:assert/strict'
import { partTeamMembers } from '../dist/part-team.js'

test('leaders split independent investigations in parallel among four line-specific specialists', () => {
  const teams = ['cpkg', 'spkg'].map(id => partTeamMembers({ id, name: id.toUpperCase(), lineIds: [id] }))
  for (const [lead, ...workers] of teams) {
    assert.match(lead.prompt, /병렬|동시에/)
    for (const worker of workers) assert.ok(lead.prompt.includes(worker.id))
    assert.equal(new Set(workers.map(w => w.description)).size, 4)
    assert.match(workers.find(w => w.id.endsWith('-data')).description, /데이터 조회/)
    assert.match(workers.find(w => w.id.endsWith('-process')).description, /수율/)
  }
  assert.match(teams[0].find(w => w.id === 'cpkg-equipment').description, /공정·설비/)
  assert.match(teams[1].find(w => w.id === 'spkg-equipment').description, /TSV·범프/)
  assert.match(teams[1].find(w => w.id === 'spkg-quality').description, /적층·본딩/)
})
