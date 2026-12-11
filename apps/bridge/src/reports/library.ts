import type { OfficePart } from '@agent-office/world'
import { detectArtifacts, type ArtifactStep } from '../artifacts/detect.js'
import { isHtmlArtifact } from '../artifacts/files.js'
import { localDate } from '../history/dates.js'
import { sessionOf } from './aggregate.js'

interface Entry {
  kind: 'day' | 'conversation' | 'document' | 'html'
  name: string
  time: number
  parts: string[]
  date?: string
  session?: string
  file?: string
  member?: string
  answer?: { sessionID: string; messageID: string }
}

export function reportLibrary(steps: readonly ArtifactStep[], parts: readonly OfficePart[], canShare = (_created: number) => true) {
  const sessions = new Map<string, ArtifactStep[]>()
  const days = new Map<string, Set<string>>()
  const entries: Entry[] = []
  const memberParts = new Map(parts.flatMap(p => p.memberIds.map(member => [member, p.id] as const)))
  const memberPart = (member?: string) => member && memberParts.get(
    member.startsWith('agent/') ? member : 'agent/' + member)
  for (const step of steps) {
    const root = sessionOf(step)
    if (!sessions.has(root)) sessions.set(root, [])
    sessions.get(root)!.push(step)
  }
  for (const [session, records] of sessions) {
    const conversationParts = new Set<string>()
    const turns = new Map<string, string>()
    const answers = new Map<string, string>()
    let title = '', routedPart: string | undefined
    for (const step of records) {
      if (step.timelineKind === 'prompt' && step.sessionID === session) {
        title ||= step.text?.slice(0, 120) ?? ''
        routedPart = step.partId
        if (routedPart && step.lot) turns.set(step.lot, routedPart)
      }
      const part = step.partId || memberPart(step.agent) || (step.lot && turns.get(step.lot)) || routedPart
      const date = localDate(step.created)
      if (!days.has(date)) days.set(date, new Set())
      if (part) {
        days.get(date)!.add(part)
        conversationParts.add(part)
        if (step.messageID) answers.set(JSON.stringify([step.sessionID, step.messageID]), part)
      }
    }
    entries.push({
      kind: 'conversation', session, name: '대화 리포트 · ' + (title || '조사 기록'),
      time: records.at(-1)!.created, parts: [...conversationParts],
    })
    const files = new Map<string, Entry>()
    for (const item of detectArtifacts(records, [], session)) {
      const html = isHtmlArtifact(item.name)
      if (!html && !/\.(?:md|markdown|pdf|docx?|odt|rtf|txt|pptx?|odp|xlsx?|ods|hwpx?)$/i.test(item.name)) continue
      const part = memberPart(item.member) || answers.get(JSON.stringify([item.sessionID, item.messageID]))
      const file = (item.path || item.content !== undefined) && (!html || canShare(item.created)) ? item.id : undefined
      files.set(item.pathKey ?? item.id, {
        kind: html ? 'html' : 'document', name: item.name, session, time: item.created,
        parts: part ? [part] : [],
        file,
        ...(html && file ? { member: item.member, answer: { sessionID: item.sessionID, messageID: item.messageID } } : {}),
      })
    }
    entries.push(...files.values())
  }
  for (const [date, members] of days) entries.push({
    kind: 'day', name: '일일 리포트 · ' + date, parts: [...members], date,
    time: new Date(date + 'T00:00:00').getTime(),
  })
  return {
    parts: parts.map(({ id, name }) => ({ id, name })),
    entries: entries.sort((a, b) => b.time - a.time),
  }
}
