import { editJson, parseConfig, ProjectFiles, type Document } from '@agent-office/opencode-adapter/files'
import {
  createDefaultOffice, defaultLayoutRecipe, generateOfficeLayout, migrateOffice,
} from '@agent-office/world'
import { preparePartTeams, reportTemplateEdit } from './projects/part-teams.js'
import { prepareTeamLeader, saveWithLeaderSync } from './projects/team-leader.js'

const legacyAgents = ['office-analyst', 'office-researcher'].map(id => '.opencode/agents/' + id + '.md')
const demoTools = [
  ['plant_catalog', 'catalog_search'], ['plant_catalog', 'catalog_table'],
  ['plant_docs', 'doc_search'], ['plant_clickhouse', 'clickhouse_query'],
].map(([server, tool]) => ({ server, tool, annotations: { readOnlyHint: true } }))

/** Only the bundled demo or a newly created isolated demo calls this installer. */
export function installDemoTeams(project: string) {
  const files = new ProjectFiles(project)
  const existing = files.agents()
  const officePath = '.agent-office/office.json'
  const stored = files.read(officePath)
  const legacy = existing.length === legacyAgents.length && legacyAgents.every(path => existing.includes(path))
  // Keep administrator edits, including removing generated agents on a later visit.
  if (!legacy && (existing.length || stored.text !== null)) return false
  const configPath = files.configs()[0] ?? 'opencode.json'
  const config = files.read(configPath)
  const current = parseConfig(config.text ?? '{}')
  let office = stored.text === null ? createDefaultOffice() : migrateOffice(parseConfig(stored.text), [])
  // The original v1 demo migrates into a single part on its first launch.
  if (!['cpkg', 'spkg'].every(id => office.parts.some(part => part.id === id)))
    office = generateOfficeLayout(office, defaultLayoutRecipe())
  const teams = preparePartTeams(office, ['cpkg', 'spkg'], demoTools)
  const leader = prepareTeamLeader(teams.office, 'team-lead', demoTools)
  const edits: { path: string; before: Document; text: string | null }[] = [...teams.files, leader.file].map(({ path, text }) => ({
    path, text, before: { text: null, etag: '"missing"' },
  }))
  const template = reportTemplateEdit(files)
  if (template) edits.unshift(template)
  if (!current.default_agent || current.default_agent === 'office-analyst' || current.default_agent === 'office-researcher')
    edits.push({ path: configPath, before: config, text: editJson(config.text ?? '{}\n', ['default_agent'], 'cpkg-lead') })
  for (const path of existing) edits.push({ path, before: files.read(path), text: null })
  const undo: { path: string; before: Document; etag: string }[] = []
  try {
    for (const { path, before, text } of edits) {
      const saved = text === null ? files.remove(path, before.etag) : files.write(path, before.etag, text)
      undo.push({ path, before, etag: saved.etag })
    }
    return saveWithLeaderSync(files, leader.office, () => {
      files.write(officePath, stored.etag, JSON.stringify(leader.office, null, 2) + '\n')
      return true
    })
  } catch (error) {
    for (const { path, before, etag } of undo.reverse()) {
      if (before.text === null) files.remove(path, etag)
      else files.write(path, etag, before.text)
    }
    throw error
  }
}
