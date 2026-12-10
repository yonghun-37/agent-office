import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { compile } from 'svelte/compiler'
import { render } from 'svelte/server'

// Render the shipped component directly so the accessible form also works before any 3D code loads.
const src = await readFile(new URL('../src/Record.svelte', import.meta.url), 'utf8')
const { js } = compile(src, { filename: 'Record.svelte', generate: 'server' })
const code = js.code.replace(
  /from ['"](svelte(?:\/internal\/server)?)['"]/g,
  (_, id) => 'from ' + JSON.stringify(import.meta.resolve(id)),
)
const { default: Record } = await import(
  'data:text/javascript;base64,' + Buffer.from(code).toString('base64')
)
test('selected step, measured context, follow-up field and native compact command render together', () => {
  const { body } = render(Record, {
    props: {
      rows: [
        { id: 't', actor: 'cast/query', who: '쿼리 엔지니어', what: '조회 완료', tool: 'query', time: 1 },
      ],
      selected: 'cast/query',
      question: '조사할까요?',
      draft: '계속',
      busy: false,
      usage: 30,
      limit: 100,
      canCompact: true,
      session: 's',
      notice: '',
    },
  })
  assert.match(body, /chosen/)
  assert.match(body, /조회 완료/)
  assert.match(body, /width: 30%/)
  assert.match(body, /후속 질문/)
  assert.match(body, /대화 요약/)
})
