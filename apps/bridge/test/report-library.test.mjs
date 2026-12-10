import test from 'node:test'
import assert from 'node:assert/strict'
import { reportLibrary } from '../dist/reports/library.js'
import { aggregate } from '../dist/reports/aggregate.js'

const part = (id, member) => ({id, name:id, memberIds:['agent/' + member]})
const parts = [part('part-a','alice'), part('part-b','bob')]
const day = new Date('2025-01-17T12:00:00').getTime()
const prompt = (session, text, time, partId) => ({
  id:session + text, sessionID:session, kind:'session.status', timelineKind:'prompt', phase:'started',
  created:time, partId, text, agent:'user',
})
const steps = [
  prompt('a','alpha question',day,'part-a'),
  {id:'f', sessionID:'a', kind:'text', messageID:'reply', agent:'alice', created:day+3000, artifactFinal:true,
    artifactSources:[{key:'path:key', name:'alpha.md', path:'alpha.md'}, {key:'path:other',name:'alpha.csv',path:'alpha.csv'}]},
  prompt('b','beta question',day+4000,'part-b'),
  prompt('a','next day',day+86400000,'part-a'),
]

test('library links daily and conversation reports and only document deliverables with recorded parts', () => {
  const rows = reportLibrary(steps, parts).entries
  assert.deepEqual(rows.filter(r=>r.kind==='day').map(r=>[r.date,r.parts]),[
    ['2025-01-18',['part-a']],['2025-01-17',['part-a','part-b']],
  ])
  assert.deepEqual(rows.filter(r=>r.kind==='conversation').map(r=>r.name),['대화 리포트 · alpha question','대화 리포트 · beta question'])
  const docs = rows.filter(r=>r.kind==='document')
  assert.equal(docs.length,1)
  assert.deepEqual([docs[0].name, docs[0].parts, docs[0].session],['alpha.md',['part-a'],'a'])
  assert.match(docs[0].file,/^[a-f0-9]+$/)
  assert.equal(reportLibrary([{...steps[1],artifactSources:[{key:'path:key',name:'alpha.md'}]}],parts)
    .entries.find(r=>r.kind==='document').file, undefined)
})

test('conversation report spans all days in the selected session and excludes other sessions', () => {
  const report = aggregate(steps.filter(s=>s.sessionID==='a'),'2025-01-18','conversation')
  assert.deepEqual(report.questions.map(q=>q.text),['alpha question','next day'])
  assert.equal(report.artifacts[0].artifacts[0].name, 'alpha.md')
})
