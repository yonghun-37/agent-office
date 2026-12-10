import { parseArgs } from 'node:util'
import { resolve } from 'node:path'
import { OpenCodeClient } from '@agent-office/opencode-adapter'
import { migrateProject } from './migration.js'
import { openBridge } from './http.js'

const usage = `agent-office migrate <project> [--apply] [--url URL]
agent-office serve --url URL [--project DIR] [--directory UPSTREAM_DIR] [--static DIR] [--port N] [--host HOST] [--plugin]

Set AGENT_OFFICE_ADMIN_PASSWORD to enable administrative writes. Without it the bridge is read-only.
AGENT_OFFICE_OPENCODE_URL,
AGENT_OFFICE_PROJECT, AGENT_OFFICE_DIRECTORY, AGENT_OFFICE_STATIC_DIR,
AGENT_OFFICE_PORT, AGENT_OFFICE_HOST, AGENT_OFFICE_OPENCODE_USERNAME and
AGENT_OFFICE_OPENCODE_PASSWORD can be set in the service environment.`

export async function main(argv: string[]) {
  const [command, ...args] = argv
  if (command === '--help' || command === '-h') {
    console.log(usage)
    return
  }
  if (command !== 'migrate' && command !== 'serve') throw new Error(usage)
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      url: { type: 'string' },
      project: { type: 'string' },
      directory: { type: 'string' },
      static: { type: 'string' },
      host: { type: 'string' },
      port: { type: 'string' },
      plugin: { type: 'boolean' },
      apply: { type: 'boolean' },
    },
  })
  const url = values.url ?? process.env.AGENT_OFFICE_OPENCODE_URL
  const auth = {
    username: process.env.AGENT_OFFICE_OPENCODE_USERNAME,
    password: process.env.AGENT_OFFICE_OPENCODE_PASSWORD,
  }
  if (command === 'migrate') {
    if (positionals.length !== 1) throw new Error(usage)
    const project = resolve(positionals[0])
    const upstream = url ? new OpenCodeClient({ url, directory: project, ...auth }) : undefined
    const report = await migrateProject(project, { apply: values.apply, upstream })
    console.log(values.apply ? 'Apply' : 'Dry run')
    for (const line of report.diff) console.log(line)
    for (const line of [...report.warnings, ...report.problems]) console.log(line)
    if (report.backup) console.log('Backup ' + report.backup)
    console.log(report.diff.length + ' change(s)')
    if (report.problems.length) process.exitCode = 2
    return
  }
  if (!url || positionals.length || values.apply) throw new Error(usage)
  const project = values.project ?? process.env.AGENT_OFFICE_PROJECT
  const host = values.host ?? process.env.AGENT_OFFICE_HOST ?? '127.0.0.1'
  const port = Number(values.port ?? process.env.AGENT_OFFICE_PORT ?? 8969)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid bridge port')
  const bridge = await openBridge({
    url,
    ...auth,
    project,
    directory: values.directory ?? process.env.AGENT_OFFICE_DIRECTORY,
    adminPassword: process.env.AGENT_OFFICE_ADMIN_PASSWORD ?? '',
    plugin: values.plugin ?? process.env.AGENT_OFFICE_PLUGIN === '1',
    staticDir: values.static ?? process.env.AGENT_OFFICE_STATIC_DIR,
  })
  for (const signal of ['SIGINT', 'SIGTERM'] as const)
    process.once(signal, () => {
      void bridge.close()
    })
  bridge.server.once('error', () => {
    process.exitCode = 1
    console.error('Bridge listener failed')
    void bridge.close()
  })
  bridge.server.listen(port, host, () => console.log('Agent Office bridge listening on ' + host + ':' + port))
}
