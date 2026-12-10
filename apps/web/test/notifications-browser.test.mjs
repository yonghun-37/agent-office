import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import test from 'node:test'
import { chromium } from 'playwright'
import { startDemo } from './demo.mjs'

test(
  'real root answers reach the inbox and webhook once, including a provider rejection',
  { timeout: 180000 },
  async (t) => {
    const password = 'notification-test'
    const finalText = '# 수율 요약\n조회 결과를 확인했습니다.\n측정값을 정리했습니다.\n검토를 마쳤습니다.'
    const demo = await startDemo(password, { settings: true, finalText })
    t.after(() => demo.close())
    const received = []
    const receiver = createServer(async (req, res) => {
      if (req.url !== '/receiver') {
        res.writeHead(400, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            error: { message: 'Fixture rejected this question.', type: 'invalid_request_error' },
          }),
        )
        return
      }
      let body = ''
      for await (const chunk of req) body += chunk
      received.push(JSON.parse(body))
      res.writeHead(204).end()
    })
    receiver.listen(9067, '127.0.0.1')
    await once(receiver, 'listening')
    t.after(() => new Promise((resolve) => receiver.close(resolve)))
    const base = 'http://127.0.0.1:' + receiver.address().port
    const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
    t.after(() => browser.close())
    const context = await browser.newContext({ reducedMotion: 'reduce' })
    const page = await context.newPage()
    const inbox = await context.newPage()
    const login = async (page) => {
      const dialog = page.getByRole('dialog')
      await dialog.getByLabel('관리자 비밀번호').fill(password)
      await dialog.getByRole('button', { name: '로그인', exact: true }).click()
      await dialog.waitFor({ state: 'hidden' })
    }
    await inbox.goto(demo.url + '/p/default/settings/notifications')
    await login(inbox)
    await inbox.getByLabel('채널 사용').check()
    await inbox.getByLabel('웹훅 URL').fill(base + '/receiver')
    await inbox.getByRole('button', { name: '알림 설정 저장' }).click()
    await inbox.getByText('알림 설정을 저장했습니다.').waitFor()
    await inbox.getByText('메시지 미리보기').click()
    await inbox.getByText('오늘의 질문, 답변과 산출물 요약').waitFor()
    await page.goto(demo.url)
    const ask = async (text) => {
      const input = page.getByLabel('후속 질문')
      await input.fill(text)
      await input.press('Enter')
    }
    const question = 'R9-FAIL 없는 테이블을 확인해 주세요'
    await ask(question)
    await login(page)
    await page.locator('.chat-reply').filter({ hasText: '조회 결과를 확인했습니다.' }).first().waitFor()
    await inbox.getByLabel('최근 알림 · 읽지 않은 알림 1건', { exact: true }).click()
    const panel = inbox.getByRole('region', { name: '최근 알림' })
    await panel.getByText('답변 완료', { exact: true }).waitFor()
    assert.match(await panel.innerText(), /R9-FAIL/)
    await t.waitFor(() => received.length > 0, { timeout: 10000 })
    assert.equal(received[0].deliverables, 1)
    const session = received[0].sessionID
    assert.equal(
      await panel.getByRole('link', { name: '대화 열기' }).getAttribute('href'),
      demo.url + '/c/' + session,
    )
    assert.deepEqual(
      received.map((n) => [n.title, n.link]),
      [['답변 완료', demo.url + '/c/' + session]],
    )
    const history = await (await page.request.get(demo.url + '/api/history/' + session)).json()
    assert.ok(history.steps.some((s) => s.kind === 'tool.end' && s.status === 'failed'))
    await panel.getByRole('button', { name: '모두 읽음' }).click()
    await inbox.reload()
    await login(inbox)
    await inbox.getByLabel('최근 알림 · 읽지 않은 알림 0건', { exact: true }).waitFor()

    const followup = '다음 질문의 수율도 확인해 주세요'
    await ask(followup)
    await inbox.getByLabel('최근 알림 · 읽지 않은 알림 1건', { exact: true }).click()
    await panel.getByText(new RegExp(followup)).waitFor()
    await panel.getByRole('button', { name: '읽음 표시' }).click()
    await inbox.getByLabel('최근 알림 · 읽지 않은 알림 0건', { exact: true }).click()

    // Send just this isolated project's model requests to a rejecting provider.
    const configPath = join(demo.project, 'opencode.jsonc')
    const config = await readFile(configPath, 'utf8')
    assert.ok(config.includes(demo.providerUrl))
    await writeFile(configPath, config.replace(demo.providerUrl, base + '/v1'))
    assert.ok((await demo.reload()).ok)
    await ask('거절된 질문')
    await inbox.getByLabel('최근 알림 · 읽지 않은 알림 1건', { exact: true }).click()
    await panel.getByText('답변 실패·중단', { exact: true }).waitFor()
    await t.waitFor(() => received.length === 3, { timeout: 10000 })
    assert.deepEqual(
      received.map((n) => [n.title, n.question]),
      [
        ['답변 완료', question],
        ['답변 완료', followup],
        ['답변 실패·중단', '거절된 질문'],
      ],
    )
  },
)
