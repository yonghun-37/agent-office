// Run SQLite in a separate process so the MCP server can bound a long query's
// execution time even on Node 22, which exposes synchronous statements.
import { DatabaseSync } from 'node:sqlite'
import tables from './tables.json' with { type: 'json' }

function select(sql) {
  if (typeof sql !== 'string' || sql.length > 100000 || !/^\s*SELECT\b/i.test(sql))
    throw Error('Only a single SELECT statement is supported.')
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(
      "PRAGMA hard_heap_limit = 16777216; PRAGMA temp_store = MEMORY; ATTACH DATABASE ':memory:' AS fab",
    )
    for (const [fqn, table] of Object.entries(tables)) {
      const columns = Object.entries(table.schema).map(([name, kind]) => name + ' ' + kind)
      db.exec('CREATE TABLE ' + fqn + '(' + columns.join(',') + ')')
      const insert = db.prepare('INSERT INTO ' + fqn + ' VALUES (' + columns.map(() => '?').join(',') + ')')
      for (const row of table.rows) insert.run(...row)
    }
    db.exec('PRAGMA query_only = ON')
    const statement = db.prepare(sql)
    if (sql.slice(statement.sourceSQL.length).trim()) throw Error('Provide one SELECT statement.')
    const rows = []
    for (const row of statement.iterate()) {
      if (rows.length === 10) return { rows, truncated: true }
      rows.push(row)
    }
    return { rows, truncated: false }
  } finally {
    db.close()
  }
}

try {
  process.stdout.write(JSON.stringify(select(process.argv[2])))
} catch (error) {
  process.stdout.write(JSON.stringify({ error: error.message }))
}
