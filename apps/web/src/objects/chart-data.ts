export interface ChartPoint { label: string; value: number; x: number }
export interface ChartData {
  kind: 'line' | 'bar'
  label: string
  series: { name: string; points: ChartPoint[] }[]
  truncated: boolean
}

const maxRows = 160
const maxColumns = 32
const numeric = (cell: unknown): number | undefined => {
  if (typeof cell !== 'string' && typeof cell !== 'number') return
  const text = String(cell).trim()
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) return
  const value = Number(text)
  if (Number.isFinite(value)) return value
}
const blank = (cell: unknown) => cell == null || (typeof cell === 'string' && !cell.trim())

// Keep quotes, line breaks and doubled quotes in a cell according to CSV rules.
function delimited(body: string, delimiter: string) {
  const rows: string[][] = []
  let row: string[] = [], cell = '', quoted = false
  function endCell() {
    if (row.length <= maxColumns) row.push(cell.trim())
    cell = ''
  }
  function endRow() {
    endCell()
    if (row.some(value => value !== '')) rows.push(row)
    row = []
  }
  for (let i = 0; i < body.length; i++) {
    const c = body[i]
    if (quoted) {
      if (c !== '"') cell += c
      else if (body[i + 1] === '"') { cell += '"'; i++ }
      else quoted = false
    } else if (c === '"' && !cell) quoted = true
    else if (c === delimiter) endCell()
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && body[i + 1] === '\n') i++
      endRow()
      if (rows.length >= maxRows + 2) break
    } else cell += c
  }
  if (quoted) return []
  endRow()
  return rows
}

interface Table { headers: string[]; rows: unknown[][]; truncated: boolean }
function tableOf(raw: unknown[][]): Table {
  const header = raw[0]?.some(cell => !blank(cell)) && raw[0].every(cell => numeric(cell) === undefined)
  const rows = header ? raw.slice(1) : raw
  const width = rows.slice(0, maxRows).reduce((max, row) => Math.max(max, row.length), raw[0]?.length ?? 0)
  const headers = Array.from({length: Math.min(width, maxColumns)}, (_, i) =>
    (header && String(raw[0][i] ?? '').trim()) || '열 ' + (i + 1))
  return { headers, rows: rows.slice(0, maxRows), truncated: rows.length > maxRows || width > maxColumns }
}

function jsonTable(body: string): Table | undefined {
  let data: unknown
  try { data = JSON.parse(body) } catch { return }
  // The project's query MCP serializes its result as { rows, truncated }.
  if (data && typeof data === 'object' && 'rows' in data) data = data.rows
  if (!Array.isArray(data) || !data.length) return
  const sample = data.slice(0, maxRows + 2)
  if (sample.every(Array.isArray)) return tableOf(sample)
  const records = sample.every(row => row !== null && typeof row === 'object' && !Array.isArray(row))
  if (records) {
    const keys = new Set<string>()
    for (const row of sample) {
      for (const key of Object.keys(row)) {
        keys.add(key)
        if (keys.size > maxColumns) break
      }
      if (keys.size > maxColumns) break
    }
    const headers = [...keys].slice(0, maxColumns)
    return {
      headers, rows: sample.slice(0, maxRows).map(row => headers.map(k => row[k])),
      truncated: data.length > maxRows || keys.size > maxColumns,
    }
  }
  if (sample.every(cell => blank(cell) || numeric(cell) !== undefined))
    return { headers: ['값'], rows: sample.slice(0, maxRows).map(cell => [cell]), truncated: data.length > maxRows }
}

function position(value: unknown) {
  const n = numeric(value)
  if (n !== undefined) return n
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(?:$|T)/.test(value)) {
    const timestamp = Date.parse(value)
    if (Number.isFinite(timestamp)) return timestamp
  }
}

export function chartData(name: string, body: string): ChartData | undefined {
  const ext = name.split('.').at(-1)?.toLowerCase()
  const clean = body.replace(/^\uFEFF/, '')
  const table = ext === 'json' ? jsonTable(clean) :
    ext === 'csv' || ext === 'tsv' ? tableOf(delimited(clean, ext === 'csv' ? ',' : '\t')) : undefined
  if (!table || !table.rows.length) return
  const { headers, rows, truncated } = table
  const columns = headers.map((_, i) => rows.some(r => numeric(r[i]) !== undefined) &&
    rows.every(r => blank(r[i]) || numeric(r[i]) !== undefined))
  const category = columns.findIndex((isNumeric, i) => !isNumeric && rows.some(r => !blank(r[i])))
  const axis = category >= 0 ? category : columns.filter(Boolean).length > 1 ? columns.indexOf(true) : -1
  const kind = axis < 0 || rows.every(r => position(r[axis]) !== undefined) ? 'line' : 'bar'
  const series = headers.flatMap((name, i) => {
    if (!columns[i] || i === axis) return []
    return [{ name, points: rows.flatMap((row, index) => {
      const value = numeric(row[i])
      if (value === undefined) return []
      const label = axis < 0 ? String(index + 1) : String(row[axis] ?? '')
      return [{ label, value, x: kind === 'line' && axis >= 0 ? position(row[axis])! : index }]
    }) }]
  })
  if (series.length) return { kind, label: axis >= 0 ? headers[axis] : '순서', series, truncated }
}
