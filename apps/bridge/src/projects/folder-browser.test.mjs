import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'
import { startBridge } from '../../dist/startup.js'
import { ManagedServer } from '../../dist/projects/managed.js'
import { ProjectRegistry } from '../../dist/projects/registry.js'

async function until(check) {
  for (let attempt = 0; attempt < 150; attempt++) {
    try {
      if (await check()) return
    } catch (error) {
      // A pooled connection from before bridge shutdown may still be closing.
      if (!(error instanceof TypeError && error.message === 'fetch failed')) throw error
    }
    await delay(100)
  }
  assert.fail('Timed out waiting for project server')
}

test(
  'open a folder in the office, switch projects, restore the bridge, remove and reap the child',
  { timeout: 120000 },
  async (t) => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'office-open-')))
    const first = join(root, '기본 현장')
    const folder = join(root, '두 번째 현장')
    for (const dir of [first, folder, join(root, 'config/opencode')]) await mkdir(dir, { recursive: true })
    // This process is a dedicated test worker. Native config and caches belong to the fixture.
    for (const [key, dir] of Object.entries({
      XDG_CONFIG_HOME: 'config',
      XDG_DATA_HOME: 'data',
      XDG_STATE_HOME: 'state',
      XDG_CACHE_HOME: 'cache',
    }))
      process.env[key] = join(root, dir)
    await writeFile(
      join(root, 'config/opencode/opencode.json'),
      JSON.stringify({ agents: { 'team-helper': { description: 'team helper' } } }),
    )
    let port = 9086
    const listen = Server.prototype.listen
    t.mock.method(Server.prototype, 'listen', function (value, ...rest) {
      return listen.call(this, value === 0 ? port : value, ...rest)
    })
    const children = []
    const spawn = childProcess.spawn
    t.mock.method(childProcess, 'spawn', (command, args, options) => {
      const child = spawn(command, args, options)
      if (options?.cwd === folder && args.includes('serve')) children.push(child)
      return child
    })
    syncBuiltinESMExports()
    const admin = 'office-browser-test'
    const password = randomBytes(32).toString('base64url')
    const primary = new ManagedServer(first, password, () => {})
    let bridge, browser
    t.after(async () => {
      await browser?.close()
      await bridge?.close()
      await primary.stop()
      t.mock.restoreAll()
      syncBuiltinESMExports()
      await rm(root, { recursive: true, force: true })
    })
    const options = { url: await primary.start(), project: first, password, adminPassword: admin }
    port = 9088
    const start = () => startBridge(options, '127.0.0.1', 9084)
    bridge = await start()
    const origin = 'http://127.0.0.1:9084'
    const api = (path, options) => fetch(origin + '/api/' + path, options)
    const authorization = 'Bearer ' + admin
    for (const action of ['project-folders', 'project-open']) {
      const request = { method: 'POST', body: JSON.stringify({ path: root, project: folder }) }
      const path = 'projects/default/' + action
      assert.equal(
        (await api(path, { ...request, headers: { 'content-type': 'application/json' } })).status,
        401,
      )
      assert.equal(
        (
          await api(path, {
            ...request,
            headers: { authorization, 'content-type': 'application/json', 'x-forwarded-for': '192.0.2.1' },
          })
        ).status,
        403,
      )
    }
    assert.equal(children.length, 0)
    browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 0.5,
      reducedMotion: 'reduce',
    })
    async function settings() {
      await page.goto(origin + '/p/default/settings/projects')
      const dialog = page.getByRole('dialog')
      await dialog.getByLabel('관리자 비밀번호').fill(admin)
      await dialog.getByRole('button', { name: '로그인', exact: true }).click()
      await dialog.waitFor({ state: 'hidden' })
    }
    await settings()
    assert.equal(await page.getByLabel('opencode URL').isVisible(), false)
    await page.getByRole('button', { name: '찾아보기' }).click()
    await page.getByLabel('최근 프로젝트').selectOption(first)
    await page.getByRole('button', { name: '상위 폴더' }).click()
    await page.getByRole('button', { name: '두 번째 현장', exact: true }).click()
    await page.getByRole('button', { name: '이 폴더 선택' }).click()
    await page.getByLabel('기본 구성 만들기').check()
    let registration
    await page.route('**/project-open', async (route) => {
      const response = await route.fetch()
      registration = await response.json()
      await route.fulfill({ response })
    })
    await page.getByRole('button', { name: '폴더 열기', exact: true }).click()
    await page.waitForURL(/\/p\/[a-f0-9-]{36}\/$/)
    const id = new URL(page.url()).pathname.split('/')[2]
    const switcher = page.getByRole('button', { name: '프로젝트 전환' })
    const select = async (name) => {
      await switcher.click()
      await page.getByRole('link', { name, exact: false }).click()
    }
    const scoped = 'projects/' + id + '/'
    const office = await (await api(scoped + 'office')).json()
    assert.equal(office.parts.length, 2)
    for (const part of office.parts) {
      assert.equal(part.leadAgent, 'agent/' + part.id + '-lead')
      assert.equal(part.memberIds.length, 5)
    }
    let agents = []
    try {
      await until(async () => {
        const runtime = await (await api(scoped + 'settings/runtime')).json()
        agents = runtime.agents?.map((a) => a.id) ?? []
        return office.parts.every(part => part.memberIds.every(key => agents.includes(key.slice(6)))) && agents.includes('team-helper')
      })
    } catch {
      assert.fail('Runtime agent ids: ' + JSON.stringify(agents))
    }
    const [entry] = new ProjectRegistry(first).list()
    assert.ok(entry.password.length >= 32)
    assert.equal(registration.id, id)
    assert.equal(JSON.stringify(registration).includes(entry.password), false)
    for (const authorized of [true, false]) {
      const list = await (await api('projects', { headers: authorized ? { authorization } : {} })).json()
      const registered = list.projects.find((p) => p.id === id)
      assert.equal(registered.name, '두 번째 현장')
      assert.equal(registered.status, 'running')
      assert.equal('logs' in registered, authorized)
      assert.equal(JSON.stringify(list).includes(entry.password), false)
    }
    await select('기본 현장')
    await page.waitForURL('**/p/default/')
    await select('두 번째 현장')
    await page.waitForURL('**/p/' + id + '/')
    assert.equal(children.length, 1)
    const pid = children[0].pid
    const gone = (pid) => assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
    await page.goto('about:blank')
    children[0].kill()
    await until(
      async () =>
        children.length > 1 &&
        (await (await api('projects')).json()).projects.find((p) => p.id === id)?.status === 'running',
    )
    assert.equal((await api(scoped + 'snapshot')).status, 200)
    gone(pid)
    const recovered = children.at(-1).pid
    await bridge.close()
    gone(recovered)
    bridge = await start()
    await until(
      async () =>
        (await (await api('projects')).json()).projects.find((p) => p.id === id)?.status === 'running',
    )
    assert.equal((await api(scoped + 'snapshot')).status, 200)
    assert.ok(children.length >= 3)
    const restored = children.at(-1).pid
    for (const child of children.slice(0, -1)) gone(child.pid)
    await settings()
    const row = page.locator('.project-row').filter({ hasText: '두 번째 현장' })
    await row.getByRole('button', { name: '제거', exact: true }).click()
    await row.getByRole('button', { name: '제거 확인' }).click()
    await row.waitFor({ state: 'detached' })
    gone(restored)
    assert.deepEqual(new ProjectRegistry(first).list(), [])
    assert.deepEqual(JSON.parse(await readFile(join(folder, 'opencode.json'), 'utf8')), {})
    t.diagnostic(
      'Crash recovery replaced PID ' +
        pid +
        ', shutdown reaped PID ' +
        recovered +
        ', removal reaped restored PID ' +
        restored,
    )
  },
)
