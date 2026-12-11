import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { chromium } from 'playwright'
import { OpenCodeClient } from '@agent-office/opencode-adapter'
import { demoServer } from '../../../opencode/demo/mcp-demo.mjs'
import { contractBinary } from '../../../scripts/contract-binary.mjs'
import { isolatedChildEnv, spawnOpenCode, stopChild } from '../../../scripts/opencode-process.mjs'
import { startBridge } from '../../bridge/dist/startup.js'

const host = '127.0.0.1'
const base = Number(process.env.AGENT_OFFICE_PARTS_PORT_BASE || 9060)
const url = 'http://' + host + ':' + base
const site = 'http://' + host + ':' + (base + 3)
const admin = 'fresh-install-test'
const agentIds = ['cpkg', 'spkg'].flatMap(part => ['data', 'equipment', 'lead', 'process', 'quality'].map(role => part + '-' + role))
const stdio = fileURLToPath(new URL('./fixtures/inventory-stdio.mjs', import.meta.url))

async function until(check, message) {
  const end = Date.now() + 30000
  do {
    if (await check()) return
    await wait(200)
  } while (Date.now() < end)
  assert.fail(message)
}

test('fresh company project discovers uncalled global stdio and project remote tools and seats the default team', { timeout: 180000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'office-fresh-'))
  const project = join(root, 'project')
  const config = join(root, 'config')
  const env = {
    PATH: process.env.PATH,
    HOME: join(root, 'home'), XDG_CONFIG_HOME: config, XDG_CONFIG_DIRS: config,
    XDG_DATA_HOME: join(root, 'data'), XDG_CACHE_HOME: join(root, 'cache'), XDG_STATE_HOME: join(root, 'state'),
    XDG_RUNTIME_DIR: join(root, 'runtime'), TMPDIR: join(root, 'tmp'),
    OPENCODE_DISABLE_AUTOUPDATE: 'true', OPENCODE_DISABLE_MODELS_FETCH: 'true', OPENCODE_PASSWORD: 'fresh-test',
    OPENCODE_CONFIG_CONTENT: JSON.stringify({ plugins: [
      new URL('../', import.meta.resolve('@agent-office/opencode-adapter/server')).href,
    ] }),
  }
  await Promise.all(['home', 'data', 'cache', 'state', 'runtime', 'tmp', 'project', 'config/opencode'].map(dir => mkdir(join(root, dir), { recursive: true })))
  const demo = demoServer()
  let browser, service, upstream
  t.after(async () => {
    await browser?.close()
    await service?.close()
    await stopChild(upstream)
    if (demo.listening) await new Promise(done => demo.close(done))
    await rm(root, { recursive: true, force: true })
  })
  demo.listen(base + 2, host)
  await once(demo, 'listening')
  await writeFile(join(config, 'opencode/opencode.jsonc'), '// company-wide tools\n' + JSON.stringify({
    mcp: { servers: {
      metrology: { type: 'local', command: [process.execPath, stdio] },
      empty: { type: 'local', command: [process.execPath, stdio, '--empty'] },
    } },
  }))
  await writeFile(join(project, 'opencode.json'), JSON.stringify({
    update: 'disable', mcp: { servers: { catalog: { type: 'remote', url: 'http://' + host + ':' + (base + 2) + '/catalog/mcp', oauth: false } } },
  }))
  upstream = spawnOpenCode(contractBinary(), ['serve', '--hostname', host, '--port', String(base)], {
    cwd: project, env: isolatedChildEnv(env), stdio: 'ignore',
  })
  const options = { url, directory: project, project, password: env.OPENCODE_PASSWORD, adminPassword: admin }
  const client = new OpenCodeClient(options)
  await until(async () => {
    try {
      return (await client.inventory()).tools.some(t => t.server === 'metrology' && t.tool === 'read_measurement') &&
        (await client.mcp()).filter(m => m.status.status === 'connected').length === 3
    } catch { return false }
  }, 'OpenCode connects both MCP transports')
  service = await startBridge(options, host, base + 3)
  browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  await page.addInitScript(() => {
    localStorage.setItem('agent-office:tour:viewer', 'done')
    localStorage.setItem('agent-office:tour:admin', 'done')
  })
  page.setDefaultTimeout(25000)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const create = page.getByRole('button', { name: /^기본 팀 만들기 \(/ })
  const shot = async name => {
    const dir = process.env.AGENT_OFFICE_R33_SCREENSHOTS
    if (dir) {
      await mkdir(dir, { recursive: true })
      await page.screenshot({ path: join(dir, 'r33-' + name + '.png') })
    }
  }
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.goto(site)
  await create.waitFor()
  await page.getByText('사무실 0명', { exact: true }).waitFor()
  await shot('empty-office')
  const login = async () => {
    await page.getByLabel('관리자 비밀번호').fill(admin)
    await button('로그인').click()
  }
  await create.click()
  await login()
  const dialog = page.getByRole('dialog', { name: '기본 팀 만들기' })
  await dialog.locator('li code').first().waitFor()
  assert.deepEqual((await dialog.locator('li code').allTextContents()).sort(), agentIds.map(id => '.opencode/agents/' + id + '.md'))
  await shot('confirm-files')
  await dialog.getByRole('button', { name: '확인하고 만들기' }).click()
  await dialog.getByText('생성 10개 · 건너뜀 0개').waitFor()
  await dialog.getByRole('button', { name: '닫기' }).click()
  await page.getByText('사무실 10명', { exact: true }).waitFor()
  await shot('occupied-office')
  const office = await (await fetch(site + '/api/office')).json()
  assert.deepEqual(office.parts.map(p => [p.memberIds.length, p.leadAgent]), [[5, 'agent/cpkg-lead'], [5, 'agent/spkg-lead']])
  assert.deepEqual(Object.values(office.world.items).flatMap(i => i.deskOwner ? [i.deskOwner] : []).sort(), agentIds.map(id => 'agent/' + id))
  const folder = join(project, '.opencode', 'agents')
  assert.deepEqual((await readdir(folder)).sort(), agentIds.map(id => id + '.md'))
  assert.match(await readFile(join(folder, 'cpkg-lead.md'), 'utf8'), /action: metrology_read_measurement\n\s+resource: "\*"\n\s+effect: allow/)
  await until(async () => (await client.agents()).filter(a => agentIds.includes(a.id)).length === 10, 'native agent registry reload')
  await button('관리자 설정').click()
  await page.getByRole('link', { name: '에이전트', exact: true }).click()
  await button('도구').click()
  await button('도구 새로고침').click()
  await page.locator('.r-tool').filter({ hasText: 'read_measurement' }).waitFor()
  await page.locator('.r-tool').filter({ hasText: 'catalog_table' }).waitFor()
  await page.getByRole('region', { name: 'empty', exact: true }).getByText('연결됐지만 공개된 도구가 없습니다.').waitFor()
  assert.equal((await client.sessions()).data.length, 0)
  await shot('mcp-tools')

  // A previously installed agent was customized and a different team member was removed.
  const custom = '---\nmode: primary\ndescription: 현장 담당자가 작성한 설명\n---\n보존할 지침\n'
  const lead = join(folder, 'cpkg-lead.md')
  await writeFile(lead, custom)
  await rm(join(folder, 'cpkg-data.md'))
  await page.goto(site + '/settings/agents')
  await login()
  await create.click()
  await dialog.getByText('.opencode/agents/cpkg-data.md').waitFor()
  await dialog.getByRole('button', { name: '확인하고 만들기' }).click()
  await dialog.getByText(/생성 1개 · 건너뜀 [1-9]/).waitFor()
  assert.equal(await readFile(lead, 'utf8'), custom)
  assert.equal((await readdir(folder)).length, 10)
  await shot('preserved-agent')
  await page.goto(site + '/stats')
  await page.getByLabel('도구 선택').locator('option').filter({ hasText: 'metrology:read_measurement' }).waitFor({ state: 'attached' })
  assert.deepEqual(errors, [])
})
