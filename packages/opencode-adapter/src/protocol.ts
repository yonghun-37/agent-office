export type ObjectValue = Record<string, unknown>
export function object(value: unknown): ObjectValue {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as ObjectValue) : {}
}
export function string(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}
export function number(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}
export function modelRef(value: unknown) {
  const m = object(value)
  if (typeof m.id === 'string' && typeof m.providerID === 'string') {
    return { id: m.id, providerID: m.providerID, variant: string(m.variant) }
  }
}
export function tokenTotal(value: unknown): number | undefined {
  const t = object(value),
    cache = object(t.cache)
  const counts = [t.input, t.output, t.reasoning, cache.read, cache.write]
  if (counts.every((v): v is number => typeof v === 'number' && Number.isFinite(v))) {
    return counts.reduce((a, b) => a + b, 0)
  }
}
