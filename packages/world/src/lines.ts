import type { Office } from './types.js'

/** An independently added bay can immediately be selected in the part settings. */
export function registerBayLine(office: Office, bayId: string) {
  const existing = office.lines.find((line) => line.bayIds.includes(bayId))
  if (existing) return existing
  let id = bayId
  for (let suffix = 2; office.lines.some((line) => line.id === id); suffix++) id = bayId + '-' + suffix
  const line = { id, name: office.world.bays[bayId].label, bayIds: [bayId] }
  office.lines.push(line)
  return line
}
