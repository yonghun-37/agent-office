import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { stopChild } from '../../bin/opencode-process.mjs'
import { ManagedServer } from '../../dist/projects/managed.js'

const fixture = `#!/usr/bin/env node
const { createServer } = require('node:http')
const { appendFileSync, existsSync } = require('node:fs')
const password = process.env.OPENCODE_PASSWORD
const port = Number(process.argv.at(-1))
console.error('secret material: ' + password)
const authorization = 'Basic ' + Buffer.from('opencode:' + password).toString('base64')
const server = createServer((req,res) => {
  if (req.url !== '/api/info') { res.writeHead(404).end(); return }
  if (req.headers.authorization !== authorization) { res.writeHead(401).end(); return }
  res.setHeader('Content-Type','application/json')
  res.end(JSON.stringify({version:'2.3.2'}))
  if (existsSync('crash')) setTimeout(() => process.exit(3), 100)
})
server.listen(port, '127.0.0.1', () => {
  appendFileSync('attempts', JSON.stringify({time:Date.now(), argv:process.argv.slice(2),pid:process.pid}) + '\\n')
  console.log('server listening on http://127.0.0.1:' + port)
})
`

async function until(fn) {
  for (let i = 0; i < 250; i++) {
    if (await fn()) return
    await delay(40)
  }
  assert.fail('Timed out waiting for managed process')
}

test('managed process uses authenticated loopback, keeps logs private and backs off after repeated crashes', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'office managed & '))
  const entry = join(folder, 'fixture.cjs')
  await writeFile(entry, fixture)
  await chmod(entry, 0o700)
  const win = process.platform === 'win32'
  const shim = join(folder, 'opencode.cmd')
  if (win) await writeFile(shim, '"%_prog%" "%dp0%\\fixture.cjs" %*')
  const priorBin = process.env.AGENT_OFFICE_OPENCODE_BIN
  process.env.AGENT_OFFICE_OPENCODE_BIN = win ? shim : entry
  const listen = Server.prototype.listen
  t.mock.method(Server.prototype, 'listen', function (port, ...args) {
    return listen.call(this, port === 0 ? 9087 : port, ...args)
  })
  let crashes = 0
  const password = randomUUID()
  let online = 0
  const service = new ManagedServer(
    folder,
    password,
    () => {
      crashes++
    },
    () => {
      online++
    },
  )
  t.after(async () => {
    await service.stop()
    if (priorBin === undefined) delete process.env.AGENT_OFFICE_OPENCODE_BIN
    else process.env.AGENT_OFFICE_OPENCODE_BIN = priorBin
    await rm(folder, { recursive: true, force: true })
  })
  const starts = async () =>
    (await readFile(join(folder, 'attempts'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
  const urls = await Promise.all([service.start(), service.start()])
  assert.deepEqual(urls, ['http://127.0.0.1:9087', 'http://127.0.0.1:9087'])
  assert.equal(service.status, 'running')
  const [first] = await starts()
  assert.deepEqual(first.argv, ['serve', '--hostname', '127.0.0.1', '--port', '9087'])
  assert.equal((await starts()).length, 1)
  assert.equal((await fetch(urls[0] + '/api/info')).status, 401)
  assert.ok(service.logs.length)
  assert.ok(!JSON.stringify(service.logs).includes(password))
  await writeFile(join(folder, 'crash'), '')
  process.kill(first.pid)
  await until(async () => (await starts()).length >= 3)
  const [a, b, c] = await starts()
  assert.ok(b.time - a.time >= 450)
  assert.ok(c.time - b.time >= 900, 'second crash should increase the retry delay')
  await until(() => crashes === 3)
  assert.equal(online, 3)
  assert.equal(service.status, 'error')
  await service.stop()
  assert.equal(service.status, 'stopped')
  await delay(2100)
  assert.equal((await starts()).length, 3)
  assert.throws(() => process.kill(c.pid, 0))
  assert.ok(!service.logs.join('\n').includes(password))
})

test('managed shutdown stops a wrapper and the server it spawned', async (t) => {
  const script = `
    const { spawn } = require('node:child_process')
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 60000)'], { stdio: 'ignore' })
    child.once('spawn', () => console.log(child.pid))
    // As in a shim, wait for the wrapped executable to finish.
    process.on('SIGTERM', () => {})
    child.once('exit', () => process.exit(0))
  `
  const wrapper = spawn(process.execPath, ['-e', script], {
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  t.after(() => stopChild(wrapper, { processGroup: true }))
  const [message] = await once(wrapper.stdout, 'data')
  const pid = Number(message.toString().trim())
  assert.ok(pid > 0)
  process.kill(pid, 0)
  await stopChild(wrapper, { processGroup: true })
  assert.throws(() => process.kill(pid, 0))
  assert.throws(() => process.kill(wrapper.pid, 0))
})
