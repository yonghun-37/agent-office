import type { Item, Office, OfficePart } from '@agent-office/world/scene'

/** The editor and the live scene label the same desk regardless of its rotation. */
export function deskPlate(office: Office, desk: Item, part?: OfficePart) {
  const owner = desk.deskOwner
  if (!owner || !part) return desk.label
  const name = office.avatars[owner]?.displayName || owner.slice('agent/'.length)
  return office.world.rooms[desk.room].podSeats !== undefined ? name : part.name + ' · ' + name
}

export function lineLabels(office: Office, bayId: string) {
  return (office.lines ?? []).filter((line) => line.bayIds.includes(bayId)).map((line) => line.name)
}

export function signInk(color: string) {
  const channels = [1, 3, 5]
    .map((i) => parseInt(color.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2] > 0.179 ? '#10191d' : '#ffffff'
}
