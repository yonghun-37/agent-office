import { HttpError } from '../transport.js'

export function localDate(stamp: number | Date) {
  const d = new Date(stamp)
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-')
}

export function midnight(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, '날짜를 확인하세요.')
  const d = new Date(date + 'T00:00:00')
  if (localDate(d) !== date) throw new HttpError(400, '날짜를 확인하세요.')
  return +d
}

export function shift(date: number, days: number) {
  const d = new Date(date)
  d.setDate(d.getDate() + days)
  return +d
}

export function periodBounds(date: string, period: 'day' | 'week') {
  let from = midnight(date)
  if (period === 'week') from = shift(from, -((new Date(from).getDay() + 6) % 7))
  return { from, to: shift(from, period === 'week' ? 7 : 1) }
}
