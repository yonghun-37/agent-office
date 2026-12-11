import test from 'node:test'
import assert from 'node:assert/strict'
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, delimiter } from 'node:path'
import { launchBrowser, testDpr } from './browser.mjs'
import { startDemo } from './demo.mjs'

const files = new Map([
  ['조사 요약.md', '# 조사 요약\n\n이번 조사에서 확인한 세 가지 결과를 정리했습니다.\n'],
  ['analysis.html', '<!doctype html>\n<html lang="ko"><title>분석 결과</title><h1>분석 결과</h1></html>\n'],
  ['summary.py', 'def mean(values):\n    return sum(values) / len(values)\n'],
])
const answer = [
  '조사 요약과 분석 페이지, 재사용할 계산 코드를 정리했습니다.',
  '```javascript',
  'function summarize(samples) {',
  '  const total = samples.reduce((sum, value) => sum + value, 0)',
  '  return samples.length ? total / samples.length : 0',
  '}',
  '```',
].join('\n')

async function installOpeners(t) {
  const dir = await mkdtemp(join(tmpdir(), 'r14-openers-'))
  const log = join(dir, 'opened.jsonl')
  const previous = process.env.PATH
  for (const name of ['xdg-open', 'open', 'explorer.exe', 'wslpath']) {
    const path = join(dir, name + '.cjs')
    await writeFile(
      path,
      '#!' +
        process.execPath +
        '\n' +
        (name === 'wslpath'
          ? 'console.log("C:" + process.argv[3].replaceAll("/", "\\\\"))'
          : 'require("fs").appendFileSync(' +
            JSON.stringify(log) +
            ',JSON.stringify(process.argv.slice(2))+"\\n")'),
    )
    await chmod(path, 0o700)
    await symlink(path, join(dir, name))
  }
  process.env.PATH = dir + delimiter + previous
  t.after(async () => {
    process.env.PATH = previous
    await rm(dir, { recursive: true, force: true })
  })
  return log
}

test(
  '실제 OpenCode 답변의 산출물을 다운로드하고 로컬 관리자만 PC에서 연다',
  { timeout: 120000, skip: process.platform === 'win32' && 'the opener fixture requires POSIX shebangs' },
  async (t) => {
    const log = await installOpeners(t)
    const demo = await startDemo('r14-demo-admin', {
      settings: true,
      finalText: answer,
      selectTool: () => [...files].map(([path, content]) => ({ name: 'write', args: { path, content } })),
    })
    t.after(() => demo.close())
    const agent = join(demo.project, '.opencode/agents/office-analyst.md')
    await writeFile(
      agent,
      (await readFile(agent, 'utf8')).replace(
        '  - {"action":"execute"',
        '  - {"action":"edit","resource":"*","effect":"allow"}\n  - {"action":"execute"',
      ),
    )
    assert.equal((await demo.reload()).status, 204)
    const browser = await launchBrowser()
    t.after(() => browser.close())
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      reducedMotion: 'reduce',
      deviceScaleFactor: testDpr,
    })
    page.setDefaultTimeout(15000)
    const login = async (p) => {
      const dialog = p.getByRole('dialog')
      await dialog.getByLabel('관리자 비밀번호').fill(demo.adminPassword)
      await dialog.getByRole('button', { name: '로그인', exact: true }).click()
      await dialog.waitFor({ state: 'hidden' })
    }
    const shots = process.env.AGENT_OFFICE_R14_SCREENSHOTS
    const shot = async (name) => {
      if (shots) {
        await mkdir(shots, { recursive: true })
        await page.screenshot({ path: join(shots, 'r14-' + name + '.png'), scale: 'css' })
      }
    }
    await page.goto(demo.url)
    const input = page.getByLabel('후속 질문')
    await input.fill('수율 조사 결과를 문서와 코드로 정리해 주세요.')
    await input.press('Enter')
    await login(page)
    const reply = page.locator('.chat-entry[data-kind="reply"]').filter({ hasText: '재사용할 계산 코드' })
    const card = (name) => reply.locator('.artifact-card').filter({ hasText: name })
    await card('analysis.html').waitFor()
    assert.equal(await reply.locator('.artifact-card').count(), 4)
    assert.equal(
      await reply.locator('.chat-reply ~ * .artifact-card, .chat-reply ~ .artifact-card').count(),
      4,
    )
    for (const [name, content] of files)
      assert.equal(await readFile(join(demo.project, name), 'utf8'), content)
    for (const [name, mime] of [
      ['analysis.html', 'text/html'],
      ['조사 요약.md', 'text/markdown'],
      ['summary.py', 'text/x-python'],
    ]) {
      const link = card(name).getByRole('link', { name: mime === 'text/html' ? '다운로드' : '열기', exact: true })
      const url = new URL(await link.getAttribute('href'), page.url())
      const res = await page.request.get(url.href)
      assert.equal(res.status(), 200)
      assert.ok(res.headers()['content-type'].startsWith(mime))
      assert.match(res.headers()['content-disposition'], /^attachment;/)
      const downloaded = page.waitForEvent('download')
      await link.click()
      const file = await downloaded
      assert.equal(file.suggestedFilename(), name)
      assert.equal(await readFile(await file.path(), 'utf8'), files.get(name))
    }
    const md = card('조사 요약.md')
    const pc = md.getByRole('button', { name: 'PC에서 열기', exact: true })
    await Promise.all([page.waitForResponse((r) => r.url().endsWith('/pc') && r.ok()), pc.click()])
    const [argv] = (await readFile(log, 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    const path = join(demo.project, '조사 요약.md')
    assert.ok(argv.length === 1 && (argv[0] === path || argv[0] === 'C:' + path.replaceAll('/', '\\')))
    const reveal = md.getByRole('button', { name: '폴더에서 보기', exact: true })
    await Promise.all([page.waitForResponse((r) => r.url().endsWith('/reveal') && r.ok()), reveal.click()])
    const folderArgs = JSON.parse((await readFile(log, 'utf8')).trim().split('\n').at(-1))
    if (argv[0] !== path) assert.deepEqual(folderArgs, ['/select,', argv[0]])
    else if (process.platform === 'darwin') assert.deepEqual(folderArgs, ['-R', path])
    else assert.deepEqual(folderArgs, [demo.project])
    const downloadCode = page.waitForEvent('download')
    await card('code-1.js').getByRole('link', { name: '다운로드', exact: true }).click()
    const virtual = await downloadCode
    assert.equal(virtual.suggestedFilename(), 'code-1.js')
    assert.match(await readFile(await virtual.path(), 'utf8'), /^function summarize/)
    await md.scrollIntoViewIfNeeded()
    await shot('chat')
    const panel = page.getByRole('button', { name: /산출물/ }).first()
    await panel.click()
    await shot('panel')
    await panel.click()
    await page.setViewportSize({ width: 390, height: 844 })
    const closeSidebar = page.getByRole('button', { name: '사이드바 접기' })
    if (await closeSidebar.isVisible()) await closeSidebar.click()
    await md.scrollIntoViewIfNeeded()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    await shot('mobile')

    const session = (await (await page.request.get(demo.url + '/api/conversations')).json()).data[0].id
    const listURL = demo.url + '/api/artifacts/' + session
    const authorization = 'Bearer ' + demo.adminPassword
    const remote = await browser.newPage({
      extraHTTPHeaders: { 'X-Forwarded-For': '192.0.2.10' },
      reducedMotion: 'reduce',
    })
    await remote.goto(demo.url + '/settings/agents')
    await login(remote)
    await remote.getByRole('link', { name: '현장으로 돌아가기' }).click()
    await remote.locator('.chat-entry .artifact-card').first().waitFor()
    assert.equal(await remote.getByRole('button', { name: 'PC에서 열기', exact: true }).count(), 0)
    assert.equal(await remote.getByRole('button', { name: '폴더에서 보기', exact: true }).count(), 0)
    const remoteList = await (await remote.request.get(listURL, { headers: { authorization } })).json()
    assert.equal(remoteList.localActions, false)
    const markdown = remoteList.artifacts.find((a) => a.name === '조사 요약.md')
    assert.equal(
      (
        await remote.request.post(listURL + '/' + markdown.id + '/pc', { headers: { authorization } })
      ).status(),
      403,
    )
    await remote.close()

    const report = await (await page.request.get(demo.url + '/api/reports')).json()
    assert.equal(report.artifacts.find((row) => row.session === session).artifacts.length, 4)
    await page.goto(demo.url + '/p/default/reports')
    await page.getByRole('link', { name: /analysis\.html/ }).click()
    const slider = page.getByRole('slider', { name: '재생 단계' })
    await slider.focus()
    await slider.press('Home')
    assert.equal(await page.locator('.chat-entry .artifact-card').count(), 0)
    await slider.press('End')
    await page.locator('.chat-entry .artifact-card').filter({ hasText: 'analysis.html' }).waitFor()

    const office = await page.request.get(demo.url + '/api/office')
    const layout = await office.json()
    layout.display.shareText = false
    assert.ok(
      (
        await page.request.put(demo.url + '/api/office', {
          headers: { authorization, 'if-match': office.headers().etag },
          data: layout,
        })
      ).ok(),
    )
    const hidden = await (await page.request.get(listURL, { headers: { authorization } })).json()
    assert.ok(hidden.artifacts.some((a) => a.name === 'analysis.html'))
    assert.ok(hidden.artifacts.every((a) => !a.available && a.preview === undefined && a.size === undefined))
    assert.equal(
      (
        await page.request.get(listURL + '/' + markdown.id + '/download', { headers: { authorization } })
      ).status(),
      403,
    )
  },
)
