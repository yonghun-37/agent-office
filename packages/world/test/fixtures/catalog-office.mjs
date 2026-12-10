import { catalogOffice, reconcileOfficeAgents } from '../../dist/index.js'

// The furnished, single-line catalog floor has fixed dimensions for editing and migration fixtures.
export function catalogLayout(memberIds = []) {
  const office = structuredClone(catalogOffice)
  return memberIds.length ? reconcileOfficeAgents(office, memberIds) : office
}
