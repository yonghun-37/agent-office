import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createDefaultOffice } from '@agent-office/world'
import { HistoryStore } from '../dist/history/index.js'

test('answer evidence includes only this turn and results actually delivered before the answer, in order', async (t) => {
  const { assembleEvidence } = await import('../dist/history/evidence.js')
  const dir = mkdtempSync(join(tmpdir(), 'office-evidence-'))
  const office = createDefaultOffice()
  const now = Date.now()
  const history = new HistoryStore(
    dir,
    () => office,
    30,
    () => now,
  )
  t.after(() => {
    history.close()
    rmSync(dir, { recursive: true, force: true })
  })
  let seq = 0
  const append = (patch) =>
    history.append(
      {
        id: String(++seq),
        created: now + seq,
        directory: '/project',
        kind: 'tool.end',
        status: 'succeeded',
        agent: 'lead',
        sessionID: 's',
        rootSessionID: 's',
        lot: 'turn',
        ...patch,
      },
      patch.place,
    )
  append({ tool: 'old', lot: 'previous' })
  append({ kind: 'text', messageID: 'previous-answer', lot: 'previous' })
  append({
    tool: 'read',
    place: 'terminal',
    evidence: { input: 'file args', output: 'local output', filePath: '/project/docs/input.md' },
  })
  append({
    tool: 'lookup',
    server: 'catalog',
    sessionID: 'child',
    parentSessionID: 's',
    agent: 'worker',
    evidence: { output: 'worker data', resources: ['mcp://catalog/items'] },
  })
  append({ tool: 'unused', sessionID: 'other', parentSessionID: 's', agent: 'unused-worker' })
  append({ kind: 'text', messageID: 'early', text: 'still running' })
  append({
    id: 'artifact/receipt/inbox',
    kind: 'session.status',
    timelineKind: 'session',
    childSessionID: 'child',
    childAgent: 'worker',
    evidence: { output: 'delivered worker report' },
  })
  append({ kind: 'text', messageID: 'answer', text: 'result' })
  append({ tool: 'late' })
  const get = (messageID) =>
    assembleEvidence(history.session('s'), 's', { sessionID: 's', messageID }, office.display.shareText)
  assert.deepEqual(
    get('early').map((r) => r.name),
    ['read'],
  )
  const rows = get('answer')
  assert.deepEqual(
    rows.map((r) => r.name),
    ['read', 'catalog.lookup', '위임 결과'],
  )
  assert.deepEqual(
    rows.map((r) => r.member),
    ['lead', 'worker', 'worker'],
  )
  assert.equal(rows[0].file.path, 'docs/input.md')
  assert.ok(rows[0].file.id.startsWith('read-'))
  assert.equal(rows[0].place, 'terminal')
  assert.equal(rows[2].output, 'delivered worker report')
  assert.deepEqual(assembleEvidence(history.session('s'), 's', undefined, true).map(row => row.name),
    ['old', 'read', 'catalog.lookup', '위임 결과'])
  office.display.shareText = false
  const privateRows = get('answer')
  assert.deepEqual(
    privateRows.map((r) => r.name),
    rows.map((r) => r.name),
  )
  assert.equal(privateRows[0].file.name, 'input.md')
  assert.equal(privateRows[1].resourceCount, 1)
  assert.doesNotMatch(
    JSON.stringify(privateRows),
    /docs\/|file args|local output|worker data|delivered worker report|mcp:\/\/|read-/,
  )
  office.display.shareText = true
  assert.doesNotMatch(JSON.stringify(get('answer')), /docs\/|local output|worker data|mcp:\/\//)
})

test('message-only history recovers individual code-mode MCP arguments, observed results, and read paths', async (t) => {
  const { assembleEvidence } = await import('../dist/history/evidence.js')
  const { backfillHistory } = await import('../dist/history/index.js')
  const dir = mkdtempSync(join(tmpdir(), 'office-evidence-backfill-'))
  const now = Date.now()
  const history = new HistoryStore(dir, createDefaultOffice)
  t.after(() => {
    history.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const location = { directory: '/project', project: { id: 'p' } }
  const session = { id: 's', agent: 'lead', projectID: 'p', location, time: { created: now, updated: now } }
  const page = (data) => ({ data, cursor: {} })
  const client = {
    detect: async () => ({ sessions: true, messages: true, mcp: true }),
    sessions: async () => page([session]),
    mcp: async () => [{ name: 'catalog' }],
    messages: async () =>
      page([
        { type: 'user', id: 'q', text: 'query', time: { created: now - 3 } },
        {
          type: 'assistant',
          id: 'm',
          time: { created: now - 2 },
          content: [
            {
              type: 'tool',
              name: 'execute',
              id: 'call',
              state: {
                status: 'completed',
                metadata: {
                  toolCalls: [
                    {
                      tool: 'catalog.search',
                      status: 'completed',
                      input: { term: 'wafer' },
                      output: 'matched 4',
                    },
                    { tool: 'tools.read', status: 'completed', input: { path: 'docs/input.txt' } },
                  ],
                },
                content: [{ type: 'text', text: 'combined result' }],
              },
            },
          ],
        },
        {
          type: 'assistant',
          id: 'a',
          finish: 'stop',
          time: { created: now - 1 },
          content: [{ type: 'text', text: 'done' }],
        },
      ]),
  }
  await backfillHistory(history, client, location, new AbortController().signal)
  await backfillHistory(history, client, location, new AbortController().signal)
  const rows = assembleEvidence(history.session('s'), 's', undefined, true)
  assert.deepEqual(
    rows.map((r) => r.name),
    ['catalog.search', 'read', 'execute'],
  )
  assert.equal(rows[0].output, 'matched 4')
  assert.match(rows[0].input, /wafer/)
  assert.equal(rows[1].file.path, 'docs/input.txt')
  assert.equal(rows[1].output, undefined)
  assert.equal(rows[2].output, 'combined result')
})

test('message-only answers use results observed before their text, including calls in the same message', async (t) => {
  const { backfillHistory } = await import('../dist/history/index.js')
  const { assembleEvidence } = await import('../dist/history/evidence.js')
  const dir = mkdtempSync(join(tmpdir(), 'office-evidence-order-'))
  const history = new HistoryStore(dir, createDefaultOffice)
  t.after(() => {
    history.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const now = Date.now()
  const location = { directory: '/project', project: { id: 'p' } }
  const session = { id: 's', projectID: 'p', location, time: { created: now, updated: now } }
  const page = (data) => ({ data, cursor: {} })
  const tool = (name) => ({
    type: 'tool',
    name,
    id: name,
    state: { status: 'completed', content: [{ type: 'text', text: name }] },
  })
  const client = {
    detect: async () => ({ sessions: true, messages: true }),
    sessions: async () => page([session]),
    messages: async () =>
      page([
        {
          id: 'a',
          type: 'assistant',
          finish: 'stop',
          time: { created: now },
          content: [tool('before'), { type: 'text', text: 'answer' }, tool('after')],
        },
      ]),
  }
  await backfillHistory(history, client, location, new AbortController().signal)
  assert.deepEqual(
    assembleEvidence(history.session('s'), 's', { sessionID: 's', messageID: 'a' }, true).map((r) => r.name),
    ['before'],
  )
})
