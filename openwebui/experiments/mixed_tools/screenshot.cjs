const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '../../..');
const { chromium } = require(require.resolve('playwright', {paths: [path.join(root, 'poc/web')]}));

async function capture(lot) {
  const browser = await chromium.launch({executablePath: process.env.CHROMIUM_EXECUTABLE || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']});
  try {
    const page = await browser.newPage({viewport: {width: 1920, height: 1280}, reducedMotion: 'reduce'});
    await page.goto('http://127.0.0.1:8930/');
    await page.locator('#connection[data-state=live]').waitFor();
    const messages = page.locator(`.message[data-run="${lot}"]`);
    const verdict = messages.locator('.verdict-evidence');
    await verdict.locator('summary').first().click();
    const chat = await messages.allTextContents();
    for (const term of ['OOC', 'OpenAPI 카탈로그 검색', 'MCP ClickHouse 조회']) {
      assert.ok(chat.some(line => line.includes(term)), 'Missing scene/chat evidence: ' + term);
    }
    await verdict.scrollIntoViewIfNeeded();
    await page.screenshot({path: path.join(root, 'screenshots/kit-mixed-tools.png')});
  } finally {
    await browser.close();
  }
}
capture(process.argv[2]).catch(error => { console.error(error); process.exitCode = 1; });
