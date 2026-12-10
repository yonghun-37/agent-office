import test from 'node:test'
import assert from 'node:assert/strict'
import { chartData } from '../src/objects/chart-data.ts'

test('CSV categories retain quoted labels, missing cells, zero and negative series values', () => {
  const data = chartData('trend.CSV', '\ufeffzone,count,delta\r\n"A, west",12,-3\r\n"B ""east""",,0\r\n')
  assert.equal(data.kind, 'bar')
  assert.deepEqual(data.series.map(s => [s.name, s.points.map(p => [p.label, p.value])]), [
    ['count', [['A, west', 12]]],
    ['delta', [['A, west', -3], ['B "east"', 0]]],
  ])
})

test('numeric TSV and ISO dates preserve the spacings of their x values in a line chart', () => {
  const data = chartData('pressure.tsv', 'time\tkPa\n0\t10\n1\t8\n4\t-2')
  assert.equal(data.kind, 'line')
  assert.deepEqual(data.series[0].points.map(p => p.x), [0,1,4])
  const dated = chartData('yield.json', '[{"date":"2025-03-01","yield":0.95},{"date":"2025-03-04","yield":0.88}]')
  assert.equal(dated.kind, 'line')
  assert.equal(dated.series[0].points[1].x - dated.series[0].points[0].x, 3 * 86400000)
})

test('detects numeric-only JSON, a headerless table and record keys that appear after the first row', () => {
  assert.deepEqual(chartData('x.json', '[2,-4,0]').series[0].points.map(p => p.value), [2,-4,0])
  assert.deepEqual(chartData('a.csv', 'east,4\nwest,8').series[0].points.map(p => p.value), [4,8])
  const sparse = chartData('d.json', '[{"part":"a"},{"part":"b","count":3}]')
  assert.equal(sparse.series[0].name, 'count')
  assert.equal(sparse.series[0].points[0].label, 'b')
})

test('text-only files, malformed JSON and non-tabular values do not make synthetic charts', () => {
  for (const [name, body] of [['a.csv','part,state\nA,failed'], ['x.json','{}'], ['x.json','['], ['x.json','[true,null,{}]'], ['x.md','name,count\na,4']]) {
    assert.equal(chartData(name, body), undefined)
  }
})

test('the rendered sample is bounded and signals the omitted rows', () => {
  const data = chartData('x.csv', 'part,count\n' + Array.from({length: 1000}, (_, i) => 'A,' + i).join('\n'))
  assert.ok(data.series[0].points.length < 1000)
  assert.ok(data.truncated)
})

test('JSON query results keep the numeric columns inside the MCP rows envelope', () => {
  const file = JSON.stringify({ synthetic: true, rows: [{ 공정: '접합', 수량: 43 }], truncated: false })
  assert.equal(chartData('query.json', file)?.series[0].points[0].value, 43)
})
