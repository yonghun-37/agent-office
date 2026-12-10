import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { stopChild } from './opencode-process.mjs'

const [name, ...args] = process.argv.slice(2)
if (!['run', 'demo'].includes(name)) throw new Error('Expected run or demo')
const windows = process.platform === 'win32'
const script = fileURLToPath(new URL(name + (windows ? '.ps1' : '.sh'), import.meta.url))
const command = windows
  ? join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe')
  : 'sh'
const child = spawn(
  command,
  [...(windows ? ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File'] : []), script, ...args],
  {
    shell: false,
    stdio: 'inherit',
  },
)
// Ctrl+C reaches the foreground console group. Forward a service manager's SIGTERM as well.
process.on('SIGINT', () => {})
process.once('SIGTERM', () => {
  void stopChild(child).catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
})
try {
  const [code, signal] = await once(child, 'close')
  process.exitCode = code ?? (signal === 'SIGINT' ? 130 : 1)
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
