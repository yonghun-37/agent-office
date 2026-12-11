import test from 'node:test'
import assert from 'node:assert/strict'
import { artifactIndex, fileOnlyAnswers } from '../src/artifacts/cards.ts'
import { records } from '../src/records.ts'

test('each answer keeps its cards and the panel lists the last visible file version at the replay cursor', () => {
  const file = { id: 'a1', name: 'index.html', type: 'text/html', sessionID: 'child', messageID: 'm', root: 'r', created: 10, pathKey: 'dir-a', available: true }
  const files = [
    file,
    { ...file, id: 'b', pathKey: 'dir-b' },
    { ...file, id: 'a2', sessionID: 'r', created: 20 },
    { ...file, id: 'virtual', pathKey: undefined, created: 22, sessionID: 'r' },
  ]
  const timeline = [
    { id: 's1', kind: 'text', sessionID: 'child', rootSessionID: 'r', messageID: 'm', text: '완료', created: 10 },
    { id: 's2', kind: 'text', sessionID: 'r', messageID: 'm', text: '답변', created: 20 },
  ]
  const rows = records({ timeline, assignments: [] }, undefined, 'r', [])
  assert.deepEqual(rows.map(r => r.artifactRoot), ['r', 'r'])
  const first = artifactIndex(files, rows.slice(0, 1), 10)
  assert.deepEqual(first.panel.map(a => a.id).sort(), ['a1', 'b'])
  const latest = artifactIndex(files, rows, 22)
  assert.deepEqual(latest.byReply.get(rows[0].id).map(a => a.id), ['a1', 'b'])
  assert.deepEqual(latest.byReply.get(rows[1].id).map(a => a.id), ['a2', 'virtual'])
  assert.deepEqual(latest.panel.map(a => a.id).sort(), ['a2', 'b', 'virtual'])
  assert.deepEqual(artifactIndex(files, [], 100).panel, [])
})

test('cards escape previews, use project URLs, and suppress private or remote device actions', async (t) => {
  const { fileURLToPath } = await import('node:url')
  const { createServer } = await import('vite')
  const root = fileURLToPath(new URL('../', import.meta.url))
  const vite = await createServer({ root, server: { middlewareMode: true, ws: false, hmr: false, watch: null } })
  t.after(() => vite.close())
  const { render } = await vite.ssrLoadModule('svelte/server')
  const { default: Cards } = await vite.ssrLoadModule('/src/artifacts/ArtifactCards.svelte')
  const { default: ReportViewer } = await vite.ssrLoadModule('/src/artifacts/ReportViewer.svelte')
  globalThis.location = new URL('http://localhost/p/example/')
  t.after(() => { delete globalThis.location })
  const file = { id: 'version', root: 's', name: 'page.html', type: 'text/html', member: 'writer',
    size: 1024, preview: '<section>first lines</section>', available: true, local: true, reveal: true }
  const card = (f, props = {}) => render(Cards, { props: { files: [f], viewReport: () => {}, ...props } }).body
  const local = card(file, { password: 'admin' })
  assert.match(local, /data-icon="code"/)
  assert.match(local, /&lt;section>first lines/)
  assert.match(local, /<button[^>]*>보기<\/button>/)
  assert.match(card({ ...file, name: 'page.md', type: 'text/markdown' }), /\/api\/projects\/example\/artifacts\/s\/version\/open/)
  assert.match(local, /\/api\/projects\/example\/artifacts\/s\/version\/download/)
  assert.match(local, /1 KiB/)
  assert.match(local, /PC에서 열기/)
  assert.match(local, /폴더에서 보기/)
  assert.doesNotMatch(card(file), /PC에서 열기|폴더에서 보기/)
  assert.doesNotMatch(card({ ...file, local: false, reveal: false }, { password: 'admin' }), /PC에서 열기|폴더에서 보기/)
  const privateView = card(file, { shared: false, password: 'admin' })
  assert.match(privateView, /page.html/)
  assert.doesNotMatch(privateView, /first lines|writer|KiB|href=|PC에서 열기|다운로드/)
  const { body: viewer } = render(ReportViewer, {
    props: { report: { ...file, created: 1000 }, close: () => {}, showEvidence: () => {} },
  })
  assert.match(viewer, /<iframe[^>]*src="\/api\/projects\/example\/artifacts\/s\/version\/view"[^>]*sandbox="allow-scripts"/)
  assert.doesNotMatch(viewer, /allow-same-origin/)
  assert.match(viewer, /새 탭에서 열기/)
  assert.match(viewer, /근거 보기/)
})

test('attachment-only live answers acquire one turn anchor in chronological order', () => {
  const files = ['a', 'b'].map(id => ({
    id, root: 'r', sessionID: 'r', messageID: 'finished', name: id + '.md',
    created: 5, type: 'MD', available: true,
  }))
  const later = { kind: 'question', id: 'q2', time: 9 }
  const earlier = { kind: 'question', id: 'q1', time: 3 }
  const rows = fileOnlyAnswers([earlier, later], files)
  assert.deepEqual(rows.map(row => row.what ?? row.id), ['q1', '파일 첨부', 'q2'])
  assert.equal(artifactIndex(files, rows).panel.length, 2)
  assert.deepEqual(fileOnlyAnswers(rows, files), rows)
})

test('a report bookmark includes a file-only reply recorded in the same millisecond as completion', async () => {
  const { replayCursor } = await import('../src/operations/routes.ts')
  const steps = [
    { created: 1, timelineKind: 'prompt' },
    { created: 5, timelineKind: 'execution' },
    { created: 5, timelineKind: 'speech' },
    { created: 9, timelineKind: 'prompt' },
  ]
  assert.equal(replayCursor(steps, '5'), 3)
  assert.equal(replayCursor(steps, null), 1)
})
