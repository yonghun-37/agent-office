import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { accessSync, constants, readFileSync, statSync } from 'node:fs'
import { posix, win32 } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

function executable(file) {
  try {
    accessSync(file, constants.X_OK)
    return statSync(file).isFile()
  } catch {
    return false
  }
}

// A direct PowerShell launch does not inherit npm's lifecycle variables. Query the
// npm bundled with this Node installation for a prefix configured in npmrc.
function windowsNpmPrefix() {
  const cli = win32.join(win32.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')
  if (!executable(cli)) return
  const result = spawnSync(process.execPath, [cli, 'prefix', '--global'], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 5000,
  })
  const prefix = result.status === 0 && result.stdout.trim()
  if (prefix && win32.isAbsolute(prefix)) return prefix
}

export function opencodeBinary(
  name = process.env.AGENT_OFFICE_OPENCODE_BIN || 'opencode',
  { platform = process.platform, env = process.env, isFile = executable, npmPrefix = windowsNpmPrefix } = {},
) {
  const windows = platform === 'win32'
  const path = windows ? win32 : posix
  const dirs = (env.PATH || (windows && env.Path) || '').split(path.delimiter).filter(Boolean)
  if (windows) {
    const prefix = env.npm_config_prefix || env.NPM_CONFIG_PREFIX || env.npm_config_global_prefix
    if (prefix) dirs.push(prefix)
    if (env.APPDATA) dirs.push(path.join(env.APPDATA, 'npm'))
    if (env.LOCALAPPDATA)
      dirs.push(
        path.join(env.LOCALAPPDATA, 'Programs', 'OpenCode'),
        path.join(env.LOCALAPPDATA, 'opencode', 'bin'),
      )
  }
  const specified = name.includes('/') || (windows && /[\\:]/.test(name))
  const bases = specified ? [path.resolve(name)] : dirs.map((dir) => path.resolve(dir, name))
  function lookup(base) {
    const candidates = windows && !path.extname(base) ? [base + '.exe', base + '.cmd'] : [base]
    return candidates.find(isFile)
  }
  for (const base of bases) {
    const found = lookup(base)
    if (found) return found
  }
  if (windows && !specified) {
    const prefix = npmPrefix()
    if (prefix) {
      const found = lookup(path.join(prefix, name))
      if (found) return found
    }
  }
  throw new Error('Install the OpenCode CLI or set AGENT_OFFICE_OPENCODE_BIN to its executable path')
}

// npm's Windows shim ends with the package entry relative to %dp0%.
// Invoke that entry directly so project paths and arguments never enter cmd.exe.
export function spawnCommand(bin, args, { platform = process.platform, readShim = readFileSync } = {}) {
  if (platform !== 'win32' || !/\.cmd$/i.test(bin)) return [bin, args]
  const line = readShim(bin, 'utf8').trimEnd().split(/\r?\n/).at(-1)
  const target = /"%dp0%\\([^"%\r\n]+)"\s+%\*$/i.exec(line)
  if (target) {
    const entry = win32.resolve(win32.dirname(bin), target[1])
    if (/\.exe$/i.test(entry)) return [entry, args]
    if (/"%_prog%"\s+"%dp0%/i.test(line)) return [process.execPath, [entry, ...args]]
  }
  throw new Error(
    'Unrecognized OpenCode npm shim. Set AGENT_OFFICE_OPENCODE_BIN to the installed executable.',
  )
}

// Preserve required Windows system paths in an otherwise isolated demo/contract environment.
export function isolatedChildEnv(env) {
  if (process.platform !== 'win32') return env
  return {
    SystemRoot: process.env.SystemRoot,
    ComSpec: process.env.ComSpec,
    PATHEXT: process.env.PATHEXT,
    USERPROFILE: env.HOME,
    APPDATA: env.XDG_CONFIG_HOME,
    LOCALAPPDATA: env.XDG_DATA_HOME,
    TEMP: env.TMPDIR,
    TMP: env.TMPDIR,
    ...env,
  }
}

export function spawnOpenCode(bin, args, options) {
  const [command, argv] = spawnCommand(bin, args)
  return spawn(command, argv, { ...options, shell: false, windowsHide: true })
}

export async function stopChild(child, { processGroup = false } = {}) {
  // Managed POSIX servers are group leaders. A package shim or a server crash
  // can leave descendants alive even after the direct child has exited.
  if (processGroup && process.platform !== 'win32' && child?.pid) {
    const signalGroup = (signal) => {
      try {
        return process.kill(-child.pid, signal)
      } catch (error) {
        if (error.code === 'ESRCH') return false
        throw error
      }
    }
    if (!signalGroup('SIGTERM')) return
    for (let i = 0; i < 40 && signalGroup(0); i++) await delay(50)
    if (signalGroup(0)) signalGroup('SIGKILL')
    if (child.exitCode === null && child.signalCode === null) await once(child, 'exit')
    return
  }
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return
  const closed = once(child, 'close').then(() => true)
  for (const force of [false, true]) {
    if (process.platform === 'win32') {
      const taskkill = win32.join(process.env.SystemRoot, 'System32', 'taskkill.exe')
      spawnSync(taskkill, ['/PID', String(child.pid), '/T', ...(force ? ['/F'] : [])], {
        windowsHide: true,
        stdio: 'ignore',
        timeout: 2000,
      })
    } else {
      child.kill(force ? 'SIGKILL' : 'SIGTERM')
    }
    if (await Promise.race([closed, delay(2000, false, { ref: false })])) return
  }
  throw new Error('Unable to stop child process ' + child.pid)
}
