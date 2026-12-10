import assert from 'node:assert/strict'
import test from 'node:test'
import { agentMarkdown } from '../dist/agent-markdown.js'

test('editable templates travel with native Markdown and honor hand-edited system prompts', () => {
  const original = '---\r\n# operator note\r\ndescription: Reviewer # stay\r\n---\r\nOld'
  const template = 'Use {{tools}}.\n---\n{{team}}'
  const compiled = 'Use catalog_search.\n---\nTeam A'
  const stored = agentMarkdown(original).update([], compiled, template)
  assert.match(stored, /# operator note\r\ndescription: Reviewer # stay\r\n/)
  assert.equal(agentMarkdown(stored).prompt, compiled)
  assert.equal(agentMarkdown(stored).template, template)
  const edit = agentMarkdown(stored).update([{ path: ['mode'], value: 'subagent' }])
  assert.equal(agentMarkdown(edit).template, template)
  const hand = edit.replace(compiled, 'Manual override')
  assert.equal(agentMarkdown(hand).template, undefined)
  const cleared = agentMarkdown(edit).update([], 'Direct text', 'Direct text')
  assert.doesNotMatch(cleared, /agent-office-template/)
  assert.equal(agentMarkdown(cleared).prompt, 'Direct text')
})

test('adding an allowed tool keeps comments on unchanged native permission rules', () => {
  const original =
    '---\npermissions:\n  - action: read # review-only access\n    resource: "*"\n    effect: allow\n---\nReview.'
  const before = agentMarkdown(original)
  const added = { action: 'catalog_scan', resource: '*', effect: 'allow' }
  const result = before.update([{ path: ['permissions'], value: [...before.metadata.permissions, added] }])
  assert.match(result, /# review-only access/)
  assert.equal(agentMarkdown(result).metadata.permissions[1].action, 'catalog_scan')
})

test('JSONC permission edits preserve comments and truncate the correct array tail', async () => {
  const { updateJsonText } = await import('../dist/native-edits.js')
  const { parseConfig } = await import('@agent-office/opencode-adapter/files')
  const text =
    '{\n  "permissions": [\n    // by hand\n    {"action":"read"}, {"action":"edit"}, {"action":"patch"}\n  ]\n}'
  const update = [{ action: 'read' }, { action: 'shell' }, { action: 'patch' }, { action: 'glob' }]
  const longer = updateJsonText(text, parseConfig(text).permissions, update, ['permissions'])
  assert.match(longer, /\/\/ by hand/)
  assert.deepEqual(parseConfig(longer).permissions, update)
  const shorter = updateJsonText(longer, update, update.slice(0, 1), ['permissions'])
  assert.deepEqual(parseConfig(shorter).permissions, update.slice(0, 1))
  assert.match(shorter, /\/\/ by hand/)
})
