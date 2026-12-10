// Resolve once before starting a contract so missing prerequisites fail with an
// actionable error, including when npm supplied opencode on the command PATH.
import { accessSync, constants, statSync } from 'node:fs'
import { delimiter, join, resolve } from 'node:path'

export function contractBinary() {
  const name = process.env.AGENT_OFFICE_CONTRACT_BIN || process.env.AGENT_OFFICE_OPENCODE_BIN || 'opencode'
  const paths = name.includes('/')
    ? [resolve(name)]
    : (process.env.PATH || '').split(delimiter).map((dir) => join(dir, name))
  for (const path of paths) {
    try {
      accessSync(path, constants.X_OK)
      if (statSync(path).isFile()) return resolve(path)
    } catch {}
  }
  throw new Error('Install the OpenCode CLI or set AGENT_OFFICE_OPENCODE_BIN to its executable path')
}
