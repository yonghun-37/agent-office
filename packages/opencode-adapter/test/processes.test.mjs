import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { opencodeBinary, spawnCommand, stopChild } from '../../../scripts/opencode-process.mjs'

const env = {
  PATH: 'C:\\bin;D:\\team tools',
  npm_config_prefix: 'C:\\node global',
  APPDATA: 'C:\\Roaming',
  LOCALAPPDATA: 'C:\\Local',
}
const shim = 'C:\\node global\\opencode.cmd'

test('win32 discovers the configured executable, PATH, npm prefix and per-user installs', () => {
  const candidates = [
    'D:\\team tools\\opencode.exe',
    shim,
    'C:\\Roaming\\npm\\opencode.cmd',
    'C:\\Local\\Programs\\OpenCode\\opencode.exe',
  ]
  for (const [index, expected] of candidates.entries())
    assert.equal(
      opencodeBinary('opencode', {
        platform: 'win32',
        env,
        isFile: (f) => candidates.slice(index).includes(f),
      }),
      expected,
    )
  assert.equal(
    opencodeBinary('opencode', {
      platform: 'win32',
      env: { Path: 'D:\\team tools' },
      isFile: (f) => f === 'D:\\team tools\\opencode.exe' || f === shim,
      npmPrefix: () => 'C:\\node global',
    }),
    'D:\\team tools\\opencode.exe',
  )
  assert.equal(
    opencodeBinary('opencode', {
      platform: 'win32',
      env: {},
      isFile: (f) => f === shim,
      npmPrefix: () => 'C:\\node global',
    }),
    shim,
  )
  assert.equal(opencodeBinary(shim, { platform: 'win32', env, isFile: () => true }), shim)
  assert.throws(
    () => opencodeBinary('D:\\missing\\opencode.exe', { platform: 'win32', env, isFile: () => false }),
    /AGENT_OFFICE_OPENCODE_BIN/,
  )
})

test('npm .cmd execution passes literal argv directly to the installed native or Node entry', () => {
  const args = ['serve', 'a "quoted" & %value%!']
  const prefix = 'C:\\node global'
  for (const [line, binary, expectedArgs] of [
    [
      '"%dp0%\\node_modules\\@opencode\\cli\\bin\\opencode.exe"   %*',
      prefix + '\\node_modules\\@opencode\\cli\\bin\\opencode.exe',
      args,
    ],
    [
      '"%_prog%"  "%dp0%\\node_modules\\opencode-ai\\bin\\opencode" %*',
      process.execPath,
      [prefix + '\\node_modules\\opencode-ai\\bin\\opencode', ...args],
    ],
  ]) {
    const options = { platform: 'win32', readShim: () => '@ECHO off\r\n' + line + '\r\n' }
    assert.deepEqual(spawnCommand(shim, args, options), [binary, expectedArgs])
  }
  assert.throws(
    () => spawnCommand(shim, args, { platform: 'win32', readShim: () => '@echo off\r\nother %*' }),
    /npm shim/,
  )
  assert.deepEqual(spawnCommand('C:\\bin\\opencode.exe', args, { platform: 'win32' }), [
    'C:\\bin\\opencode.exe',
    args,
  ])
})

test('PowerShell parses both native entry scripts', (t) => {
  const shell = process.platform === 'win32' ? 'powershell.exe' : 'pwsh'
  // Keep filenames as data even when the checkout path contains spaces or apostrophes.
  const check = [
    '$errors = $null',
    '[void][System.Management.Automation.Language.Parser]::ParseFile($env:SCRIPT_TO_CHECK, [ref]$null, [ref]$errors)',
    'if ($errors.Count) { $errors | Out-String | Write-Error; exit 1 }',
  ].join('\n')
  for (const script of ['run.ps1', 'demo.ps1']) {
    const result = spawnSync(shell, ['-NoProfile', '-NonInteractive', '-Command', check], {
      env: {
        ...process.env,
        SCRIPT_TO_CHECK: fileURLToPath(new URL('../../../scripts/' + script, import.meta.url)),
      },
      encoding: 'utf8',
    })
    if (result.error?.code === 'ENOENT' && process.platform !== 'win32') {
      t.skip('pwsh is unavailable')
      return
    }
    assert.ifError(result.error)
    assert.equal(result.status, 0, result.stderr)
  }
})

test('demo cleanup waits for child termination and tolerates repeated shutdown', async (t) => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 60000)'], { stdio: 'ignore' })
  t.after(() => stopChild(child))
  await once(child, 'spawn')
  await stopChild(child)
  assert.ok(child.exitCode !== null || child.signalCode !== null)
  await stopChild(child)
})
