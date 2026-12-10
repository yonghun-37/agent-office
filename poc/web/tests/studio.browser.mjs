import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdir, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {createServer} from 'vite';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const gitDir = execFileSync('git',['rev-parse','--path-format=absolute','--git-common-dir'],{cwd:repo, encoding:'utf8'}).trim();
const shots = join(dirname(gitDir),'.dev-archive/screenshots');
const dummy = 'at-test-only-dummy';
const url = 'http://127.0.0.1:8900';
const webUrl = 'http://127.0.0.1:8901';

test('configure a workspace, model and two MCP tools, then seat the new agent', {timeout:120_000}, async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'at-studio-'));
  const project = join(scratch, 'analysis');
  await mkdir(project);
  let server, web, browser, exited;
  t.after(async () => {
    try {await browser?.close(); await web?.close();}
    finally {
      if (server && server.exitCode === null && server.signalCode === null) {server.kill('SIGTERM'); await exited;}
      await rm(scratch, {recursive:true, force:true});
    }
  });
  server = spawn(join(repo,'poc/.venv/bin/python'), ['-m','uvicorn','collector.app:app','--host','127.0.0.1','--port','8900'], {
    cwd:join(repo,'poc'), env:{...process.env, AGENT_OFFICE_DATA_DIR:join(scratch,'state'),
      AGENT_OFFICE_DISABLE_DOTENV:'1', AGENT_OFFICE_ADMIN_TOKEN:'', AGENT_OFFICE_UI_EDIT:'1', AGENT_OFFICE_UI_APPLY:'0',
      AGENT_OFFICE_WORKSPACE_ROOTS: project, AGENT_OFFICE_OPENCODE_URL:webUrl + '/test-upstream', AGENT_OFFICE_OPENCODE_AUTH:'', AGENT_OFFICE_TEAM_ROSTER:'',
      AGENT_OFFICE_ACTIVITY_MAP:'', AGENT_OFFICE_OFFICE_CONFIG:''}, stdio:['ignore','ignore','pipe'],
  });
  exited = once(server,'close');
  await new Promise((resolve,reject) => {
    server.stderr.on('data', line => {if (String(line).includes('Uvicorn running on')) resolve();});
    server.once('error', reject); server.once('exit',()=>reject(new Error('테스트 수집기를 시작할 수 없습니다.')));
  });
  let tested = false;
  web = await createServer({root:join(repo,'poc/web'), configFile:false, envDir:false,
    plugins:[{name:'test-model-catalog', configureServer(dev) {
      dev.middlewares.use('/test-upstream/api/rpc/agent-office-tools/list', (_req, res) => {
        res.setHeader('content-type','application/json');
        res.end(JSON.stringify({output:{servers:['plant_catalog','plant_clickhouse'], tools:[
          {server:'plant_catalog',tool:'search',description:'자료 검색'},
          {server:'plant_clickhouse',tool:'clickhouse_query',description:'데이터 조회'},
        ]}}));
      });
      dev.middlewares.use('/v1/models', (req,res) => {
        tested = req.headers.authorization === 'Bearer ' + dummy;
        res.setHeader('content-type','application/json');
        res.end(JSON.stringify({data:[{id:'fab-small'}]}));
      });
    }}], server:{host:'127.0.0.1', port:8901, strictPort:true, hmr:false,
      proxy:Object.fromEntries(['/studio','/team','/office','/stream','/ask'].map(path => [path,{target:url, changeOrigin:false}]))}});
  await web.listen();
  browser = await chromium.launch({args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  const page = await browser.newPage({viewport:{width:1400,height:900},reducedMotion:'reduce'});
  const inspected = [];
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('response', response => {
    const path = new URL(response.url()).pathname;
    if (!/^\/(studio\/|office\/|ask\/|team$|$)/.test(path)) return;
    inspected.push(response.text().then(body => !body.includes(dummy)));
  });
  await page.goto(webUrl);
  await page.getByRole('link',{name:'관리',exact:true}).click();
  const panel = page.locator('.admin-shell');
  const action = name => panel.getByRole('button',{name,exact:true});
  const navigate = name => panel.getByRole('navigation').getByRole('button',{name,exact:true}).click();
  const field = name => panel.getByLabel(name,{exact:true});
  async function saved(path, click) {
    const result = page.waitForResponse(r=>new URL(r.url()).pathname === '/studio/' + path && r.request().method() === 'PUT');
    await click.click();
    assert.equal((await result).status(),200);
  }
  await navigate('LLM·모델');
  await action('공급자 추가').click();
  await field('공급자 ID').fill('lab');
  await field('기본 URL').fill(webUrl + '/v1');
  await field('API 키').fill(dummy);
  await action('연결 테스트').click();
  await panel.getByText('연결했습니다. 사용 가능한 모델은 1개입니다.').waitFor();
  assert.ok(tested);
  await saved('providers/lab',action('공급자 저장'));
  await panel.getByText('설정됨',{exact:true}).waitFor();
  assert.equal(await field('API 키').inputValue(), '');
  await panel.getByRole('button', {name:/모델 별칭.*등록/}).click();
  await action('별칭 추가').click();
  const alias = panel.locator('.studio-model-row').last();
  await alias.getByLabel('별칭',{exact:true}).fill('fab');
  assert.ok(await panel.locator('datalist option[value="lab/fab-small"]').count());
  await alias.getByLabel('모델 검색 또는 입력').fill('lab/fab-small');
  await saved('models',action('모델 저장'));
  await navigate('워크스페이스');
  await field('최근 폴더와 허용 경로').selectOption(project);
  await saved('workspace',action('이 폴더 사용'));
  await panel.locator('.studio-current-path').filter({hasText:project}).waitFor();

  await navigate('활동·장소');
  await action('새 활동').click();
  await field('활동 ID').fill('fab-analysis'); await field('활동 이름').fill('팹 분석');
  await field('구역').selectOption('cleanroom'); await field('장소').fill('tag:analysis');
  await saved('activities',action('활동 저장'));
  await navigate('도구 매핑');
  await field('plant_catalog:search 활동').selectOption('fab-analysis');
  await saved('mapping',action('매핑 저장'));
  await field('규칙 테스트').fill('plant_catalog:search');
  await panel.locator('output').getByText(/팹 분석/).waitFor();
  await mkdir(shots,{recursive:true});
  await page.screenshot({timeout:60_000, path:join(shots,'bg-mapping.png')});
  await navigate('에이전트');
  await action('에이전트 추가').click();
  await field('ID').fill('fab-reader'); await field('표시 이름').fill('팹 분석 지민');
  await field('모델 별칭').selectOption('fab'); await field('팹 분석').check();
  await panel.getByRole('tab',{name:'프롬프트',exact:true}).click();
  await action('{{tools}}').click();
  assert.match(await field('시스템 프롬프트').inputValue(),/\{\{tools\}\}/);
  await panel.getByRole('tab',{name:'도구',exact:true}).click();
  for (const tool of ['plant_catalog_search','plant_clickhouse_clickhouse_query']) await field(tool).check();
  await saved('agents',action('팀 저장'));
  await page.getByRole('link',{name:'현장 보기'}).click();
  assert.equal(await page.locator('#ask-composer select[data-workspace]').inputValue(),project);
  await page.getByLabel('팹 분석 지민 팀원 정보').waitFor({state:'attached'});
  const person = page.getByRole('button',{name:'팹 분석 지민 팀원 정보'});
  await person.focus();
  assert.equal(await page.locator('#agent-alias').textContent(),'fab');
  assert.deepEqual(await page.locator('#agent-tools li').allTextContents(),['plant_catalog_search','plant_clickhouse_clickhouse_query']);
  await page.screenshot({timeout:60_000, path:join(shots,'bg-team.png')});
  assert.ok(!(await page.content()).includes(dummy));
  assert.ok((await Promise.all(inspected)).every(Boolean));
  assert.deepEqual(pageErrors,[]);
});
