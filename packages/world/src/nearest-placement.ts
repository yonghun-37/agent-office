import type { Point } from './types.js'

const grids = new Map<number, Point[]>()

/** Quarter-metre snap offsets, nearest first. Equal distances use reading order. */
export function gridOffsets(radius: number): readonly Point[] {
  const cells = Math.floor(radius * 4)
  if (!Number.isFinite(cells) || cells < 0) throw Error('올바른 탐색 반경을 입력하세요.')
  const cached = grids.get(radius)
  if (cached) return cached
  const offsets: Point[] = []
  for (let z = -cells; z <= cells; z++) {
    for (let x = -cells; x <= cells; x++) {
      if (x * x + z * z <= (radius * 4) ** 2) offsets.push([x / 4 || 0, z / 4 || 0])
    }
  }
  const squared = ([x, z]: Point) => x * x + z * z
  offsets.sort((a, b) => squared(a) - squared(b))
  grids.set(radius, offsets)
  return offsets
}
