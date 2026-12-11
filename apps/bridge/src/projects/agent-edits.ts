import { FileConflict, type Document, type ProjectFiles } from '@agent-office/opencode-adapter/files'
import { addPartMember, isTeamLeaderDesk, nextMemberPart, reconcileOfficeAgents, removePartMember, type Office } from '@agent-office/world'
import { HttpError, type Fields } from '../transport.js'
import { agentFileId, memberIds, projectAgent, type ProjectAgents } from './agents.js'

export type WriteAgent = (
  path: string,
  old: Document,
  text: string | null,
  input: Fields,
) => { path: string; etag: string }

function placement(office: Office, key: string, input: Fields) {
  if (input.avatar !== undefined) office.avatars[key] = input.avatar as Office['avatars'][string]
  if (key === office.routing.leaderAgent) {
    if (!input.deskId) return
    const desk = typeof input.deskId === 'string' ? office.world.items[input.deskId] : undefined
    if (!desk || !isTeamLeaderDesk(office, desk) || (desk.deskOwner && desk.deskOwner !== key))
      throw new HttpError(422, '팀 리더의 빈 사무실 책상을 선택하세요.', 'desk')
    for (const item of Object.values(office.world.items)) if (item.deskOwner === key) delete item.deskOwner
    desk.deskOwner = key
    return
  }
  // Roster reconciliation creates a work area for the first agent on an empty floor.
  if (!office.parts.length && input.partId === undefined && !input.deskId) return
  const target = input.partId === undefined
    ? office.parts.find(p => p.memberIds.includes(key)) ?? nextMemberPart(office)
    : office.parts.find(p => p.id === input.partId)
  if (!target) throw new HttpError(422, '에이전트의 파트를 선택하세요.', 'partId')
  for (const p of office.parts) {
    if (p === target) continue
    removePartMember(office, p, key)
  }
  addPartMember(office, target, key)
  if (!input.deskId) return
  const seat = typeof input.deskId === 'string' ? office.world.items[input.deskId] : undefined
  if (
    !seat || !['workstation', 'desk'].includes(seat.type) || !seat.capabilities.includes('seat') ||
    seat.room !== target.areaId || (seat.deskOwner && seat.deskOwner !== key)
  ) throw new HttpError(422, '선택한 파트의 빈 책상을 지정하세요.', 'desk')
  if (seat.deskOwner !== key && office.world.rooms[seat.room].kind === 'work')
    office.world.rooms[seat.room].podSeats = 'custom'
  for (const item of Object.values(office.world.items)) if (item.deskOwner === key) delete item.deskOwner
  seat.deskOwner = key
}

// Native edits and layout publication are synchronous. Undo completed edits using their
// exact revisions if the layout cannot be saved or a concurrent writer wins a rename.
export function writeAgent(
  files: ProjectFiles,
  agents: ProjectAgents,
  state: { office: Office; etag: string },
  saveOffice: (office: Office, etag: string) => void,
  path: string,
  old: Document,
  text: string | null,
  input: Fields,
) {
  if (input.officeEtag !== undefined && input.officeEtag !== state.etag)
    throw new HttpError(412, '사무실 배치가 변경되었습니다.', 'office')
  const original = agentFileId(path)
  const id = input.renameTo ?? original
  if (typeof id !== 'string' || !/^(?:[A-Za-z0-9][\w.-]*\/)*[A-Za-z0-9][\w.-]*$/.test(id) || !projectAgent(id))
    throw new HttpError(422, '사용 가능한 에이전트 ID를 입력하세요.', 'id')
  const rename = id !== original
  if (rename && (old.text === null || text === null)) throw new HttpError(422, '이름을 변경할 파일이 없습니다.')
  if ((rename || old.text === null) && agents.view().ids.includes(id))
    throw new HttpError(409, '이미 사용 중인 에이전트 ID입니다.')
  const target = path.split('/').slice(0, 2).join('/') + '/' + id + '.md'
  const key = 'agent/' + original
  let next = structuredClone(state.office)
  if (text !== null) {
    if (old.text === null) next.avatars[key] ??= {}
    placement(next, key, input)
  }

  const undo: (() => void)[] = []
  function replace(file: string, before: Document, content: string | null) {
    const saved = content === null ? files.remove(file, before.etag) : files.write(file, before.etag, content)
    if (saved.etag !== before.etag) {
      undo.push(() => {
        if (before.text === null) files.remove(file, saved.etag)
        else files.write(file, saved.etag, before.text)
      })
    }
    return saved
  }
  try {
    replace(target, rename ? { text: null, etag: '"missing"' } : old, text)
    if (rename) replace(path, old, null)
    agents.refreshFiles()
    try {
      next = reconcileOfficeAgents(next, memberIds(agents.view().ids), rename ? { from: key, to: 'agent/' + id } : undefined)
    } catch (error) {
      throw new HttpError(422, error instanceof Error ? error.message : '좌석 배정을 확인하세요.')
    }
    saveOffice(next, state.etag)
  } catch (error) {
    for (const restore of undo.reverse()) restore()
    agents.refreshFiles()
    if (error instanceof FileConflict && files.read('.agent-office/office.json').etag !== state.etag)
      throw new HttpError(412, '사무실 배치가 변경되었습니다.', 'office')
    throw error
  }
  return { path: target, etag: files.read(target).etag }
}
