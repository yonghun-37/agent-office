import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
const vite = await createServer({ root, server: { middlewareMode: true, ws: false, hmr: false, watch: null } })
after(() => vite.close())
const { render } = await vite.ssrLoadModule('svelte/server')
const { default: Record } = await vite.ssrLoadModule('/src/Record.svelte')
const props = { draft: '계속', selected: '', busy: false, canCompact: true, session: 's', notice: '' }

test('the selected visitor is distinguished from a resident in the scene callout', async () => {
  const { createDefaultOffice } = await import('@agent-office/world')
  const { default: ScenePane } = await vite.ssrLoadModule('/src/ScenePane.svelte')
  const office = createDefaultOffice(['agent/office-analyst'])
  const scene = { assignments: [], timeline: [], lights: {}, chat: [] }
  const callout = selected => render(ScenePane, { props: { office, scene, selected, dark: false, pick() {} } }).body
  assert.match(callout('agent/build'), /방문자/)
  assert.doesNotMatch(callout('agent/office-analyst'), /방문자/)
})

test('selected work chip, measured context and follow-up controls render together', () => {
  const { body } = render(Record, {
    props: {
      ...props,
      rows: [
        {
          kind: 'work',
          id: 't',
          actor: 'agent/office-analyst',
          who: '쿼리 엔지니어',
          what: '작업 완료 · 도구 1건',
          calls: [{ id: 't', tool: 'query' }],
          time: 1,
        },
      ],
      selected: 'agent/office-analyst',
      usage: 30,
      limit: 100,
    },
  })
  assert.match(body, /chosen/)
  assert.match(body, /작업 완료 · 도구 1건/)
  assert.match(body, /width: 30%/)
  assert.match(body, /후속 질문/)
  assert.match(body, /대화 요약/)
})

test('replies render escaped Markdown, with a single timestamp and author per minute and turn', () => {
  const reply = { id: 'a', kind: 'reply', actor: 'agent/m', who: '구조 분석', time: 60100 }
  const { body } = render(Record, {
    props: {
      ...props,
      rows: [
        {
          ...reply,
          what: '## 결과\n\n- **완료**\n- `SELECT`\n\n<img src=x> [위험](javascript:alert) [참고](https://example.org)',
        },
        { ...reply, id: 'b', what: '두 번째 답변' },
        { ...reply, id: 'c', time: 120000, what: '다음 분' },
      ],
    },
  })
  assert.match(body, /<h2>/)
  assert.match(body, /<strong>완료<\/strong>/)
  assert.match(body, /<code>SELECT<\/code>/)
  assert.match(body, /&lt;img/)
  assert.match(body, /href="https:\/\/example.org"/)
  assert.doesNotMatch(body, /<img|href="javascript:/)
  assert.equal((body.match(/<time /g) ?? []).length, 2)
  assert.equal((body.match(/aria-label="구조 분석 활동 보기"/g) ?? []).length, 2)
})

test('long replies expose a readable Markdown preview and preserve unquoted tool identifiers', () => {
  const text =
    'mold_void_rate · plant_clickhouse.clickhouse_query · _기울임_\n\n' +
    '분석 결과입니다. '.repeat(70) +
    '답변의 끝'
  const { body } = render(Record, {
    props: {
      ...props,
      rows: [{ id: 'long', kind: 'reply', actor: 'agent/m', who: '담당자', time: 1, what: text }],
    },
  })
  assert.match(body, /mold_void_rate · plant_clickhouse.clickhouse_query/)
  assert.match(body, /<em>기울임<\/em>/)
  assert.match(body, /더 보기/)
  assert.doesNotMatch(body, /답변의 끝| inert/)
})

test('selecting any equipment in a group highlights its collapsed chip', () => {
  const row = {
    id: 'job',
    kind: 'work',
    actor: 'agent/m',
    who: '작업자',
    what: '작업 종료 · 도구 2건',
    time: 1,
    place: 'last',
    calls: [
      { id: 'one', tool: 'first-tool', place: 'first' },
      { id: 'two', tool: 'last-tool', place: 'last' },
    ],
  }
  for (const selected of ['first', 'last', 'agent/m']) {
    const { body } = render(Record, { props: { ...props, rows: [row], selected } })
    assert.match(body, /work-chip row chosen/)
    assert.doesNotMatch(body, /class="tool-list"/)
  }
})
