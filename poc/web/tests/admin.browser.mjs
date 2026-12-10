import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp, mkdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {createServer} from 'vite';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const api = 'http://127.0.0.1:8910';
const origin = 'http://127.0.0.1:8911';

test('admin login, room expansion, orbit placement and shared display defaults', {timeout:420_000}, async t=>{
  const temp = await mkdtemp(join(tmpdir(),'office-admin-'));
  const token = 'test-admin-session';
  const server = spawn(join(repo,'poc/.venv/bin/python'),['-m','uvicorn','collector.app:app','--port','8910','--host','127.0.0.1','--timeout-graceful-shutdown','1'],{
    cwd:join(repo,'poc'),stdio:['ignore','ignore','pipe'],
    env:{...process.env,AGENT_OFFICE_DISABLE_DOTENV:'1',AGENT_OFFICE_DATA_DIR:temp,
      AGENT_OFFICE_ADMIN_TOKEN:token,AGENT_OFFICE_UI_EDIT:'1',AGENT_OFFICE_OPENCODE_URL:'',
      AGENT_OFFICE_OFFICE_CONFIG:join(temp,'config.json'),AGENT_OFFICE_LAYOUT:join(temp,'layout.json')},
  });
  const closed = once(server,'close');
  let browser, web;
  t.after(async()=>{
    await browser?.close(); await web?.close(); server.kill(); await closed; await rm(temp,{recursive:true,force:true});
  });
  await new Promise((resolve,reject)=>{
    server.stderr.on('data',chunk=>{if(String(chunk).includes('Uvicorn running')) resolve();});
    server.once('error',reject); server.once('exit',()=>reject(Error('collector exited')));
  });
  process.env.AGENT_OFFICE_DEV_COLLECTOR_URL=api;
  web = await createServer({root:join(repo,'poc/web'),envDir:false, cacheDir:join(temp,'vite-cache'),
    server:{host:'127.0.0.1',port:8911,strictPort:true,hmr:false}});
  await web.listen();
  browser = await chromium.launch({args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  const page = await browser.newPage({viewport:{width:1480,height:930},reducedMotion:'reduce'});
  page.setDefaultTimeout(60_000);
  const errors = [], scripts = [];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(r.resourceType()==='script') scripts.push(new URL(r.url()).pathname);});
  await page.goto(origin,{waitUntil:'domcontentloaded'});
  await page.locator('#connection[data-state=live]').waitFor();
  assert.ok(!scripts.some(s=>/\/(?:editor|studio)\/index\.ts|office-panel\.ts|avatar-editor\.ts/.test(s)));
  assert.equal(await page.locator('#editor-drawer,#office-panel').count(),0);
  await page.getByRole('link',{name:'관리',exact:true}).click();
  const input = page.getByLabel('관리자 토큰');
  await input.fill('wrong');
  await page.getByRole('button',{name:'관리 화면 열기'}).click();
  await page.getByText('관리자 토큰을 확인하세요.').waitFor();
  await input.fill(token);
  await page.getByRole('button',{name:'관리 화면 열기'}).click();
  const nav = page.getByRole('navigation',{name:'관리 메뉴'});
  await nav.waitFor();
  assert.equal(await nav.getByRole('button').count(),10);
  await page.goto(origin+'/admin?debug=layout#rooms',{waitUntil:'domcontentloaded'});
  await page.getByLabel('회의실 폭 (m)',{exact:true}).fill('18');
  await page.getByLabel('회의실 깊이 (m)',{exact:true}).fill('15');
  await page.getByLabel('방 크기에 맞춰 테이블 확대').check();
  await page.getByRole('button',{name:'회의실 크기 적용'}).click();
  const save = async (path, button)=>{
    const done = page.waitForResponse(r=>new URL(r.url()).pathname===path && r.request().method()==='PUT');
    await button.click();
    const response = await done;
    assert.equal(response.status(),200,await response.text());
    assert.equal(await response.request().headerValue('x-admin-token'),token);
    return response.json();
  };
  assert.equal(await page.locator('.ed-status.error').count(),0,await page.locator('.ed-status').innerText());
  const layout = await save('/office/layout',page.getByRole('button',{name:'배치 저장'}));
  assert.ok(layout.sizes.office.width>38 && layout.rooms.meeting.scaleTable);
  const shots = join(dirname(execFileSync('git',['rev-parse','--path-format=absolute','--git-common-dir'],{cwd:repo,encoding:'utf8'}).trim()),'.dev-archive/screenshots');
  await page.addStyleTag({content:'.layout-debug,.layout-debug-legend{display:none!important}'});
  await mkdir(shots,{recursive:true});
  await page.screenshot({path:join(shots,'bh-admin-rooms.png')});
  await nav.getByText('사무실 꾸미기').click();
  const viewport = page.locator('#viewport'); await viewport.press('e');
  assert.equal(await page.locator('#camera-preset').inputValue(),'');
  await page.getByRole('button',{name:'라운지',exact:true}).click();
  await page.locator('.ed-tile[data-type="plant"]').click();
  const point = await page.evaluate(()=>window.officeFloorPoint(-35,5));
  await page.mouse.click(point.x,point.y);
  const saved = await save('/office/layout',page.getByRole('button',{name:'배치 저장'}));
  assert.ok(Object.values(saved.items).some(i=>i?.type==='plant' && i.x===-35 && i.z===5));
  await page.screenshot({path:join(shots,'bh-admin-decorate.png')});
  await viewport.press('Escape');
  await page.locator('.ed-inspector').waitFor({state:'hidden'});
  const [west,,east,south] = layout.rooms.meeting.bounds;
  const plate = await page.evaluate(([x,z])=>window.officeFloorPoint(x,z,.48),[(west+east)/2,south-.63]);
  assert.ok(await page.evaluate(p=>document.getElementById('viewport').contains(document.elementFromPoint(p.x,p.y)),plate),
    'the projected meeting-room sign must be unobstructed');
  await page.mouse.dblclick(plate.x,plate.y);
  const inline = page.getByRole('textbox',{name:'회의실 이름',exact:true});
  await inline.fill('검토 회의실');
  await inline.press('Enter');
  const renamed = await save('/office/layout',page.getByRole('button',{name:'배치 저장'}));
  assert.equal(renamed.rooms.meeting.label,'검토 회의실');
  await viewport.press('Escape');
  // The canvas lays out chips around nearby characters and machines each frame.
  // Hit the center of a rendered machine chip at this camera angle.
  const equipment = (await (await page.request.get(origin+'/manifest.json')).json()).cleanroom.equipment;
  if (!await page.evaluate(ids=>ids.some(id=>window.officeLabelPoint('item:'+id)),equipment.map(it=>it.id)))
    await page.locator('#zoom-in').click();
  const machinePoint = await page.waitForFunction(ids=>{
    for (const id of ids) {
      const point = window.officeLabelPoint('item:'+id);
      if (point) return {id,...point};
    }
    return false;
  },equipment.map(it=>it.id));
  const machine = await machinePoint.jsonValue();
  await page.mouse.dblclick(machine.x,machine.y);
  const machineInput = page.locator('.ed-inline-name input');
  await machineInput.fill('검사 1호기');
  await machineInput.press('Enter');
  const machines = await save('/office/layout',page.getByRole('button',{name:'배치 저장'}));
  assert.equal(machines.items[machine.id].label,'검사 1호기');
  await page.locator('#lighting-mode').click();
  await viewport.locator('xpath=self::*[@data-lighting="night"]').waitFor();
  await nav.getByText('화면',{exact:true}).click();
  await page.getByLabel('풍경',{exact:true}).selectOption('night');
  await page.getByLabel('기본 카메라').selectOption('iso');
  const updated = await save('/office/config',page.getByRole('button',{name:'화면 설정 저장'}));
  assert.deepEqual(updated.display,{mode:'night',sunrise:7,sunset:19,cameraPreset:'iso'});
  const live = await browser.newPage({viewport:{width:800,height:560},reducedMotion:'reduce'});
  await live.goto(origin,{waitUntil:'domcontentloaded'});
  await live.locator('#connection[data-state=live]').waitFor();
  assert.match(await live.locator('#map-rooms').textContent(),/검토 회의실/);
  await live.evaluate(()=>{
    window.sharedLabelTimes={};
    for (const [id,value] of [['map-title','후공정 검토실'],['map-rooms','수율 회의실']]) {
      const node=document.getElementById(id);
      const observer=new MutationObserver(()=>{
        if (!node.textContent.includes(value)) return;
        window.sharedLabelTimes[id]=Date.now();
        observer.disconnect();
      });
      observer.observe(node,{subtree:true,characterData:true,childList:true});
    }
  });
  await page.getByLabel('페이지 제목',{exact:true}).fill('후공정 검토실');
  await page.getByLabel('브라우저 탭 제목',{exact:true}).fill('검토실 현황');
  const titled = await save('/office/config',page.getByRole('button',{name:'제목 저장'}));
  const titleSavedAt=Date.now();
  assert.equal(titled.titles.pageTitle,'후공정 검토실');
  await page.locator('[data-label-key="room:meeting"]').fill('수율 회의실');
  const roomLabels = await save('/office/layout',page.getByRole('button',{name:'현장 이름 저장'}));
  const roomSavedAt=Date.now();
  assert.equal(roomLabels.rooms.meeting.label,'수율 회의실');
  await live.getByRole('heading',{name:'후공정 검토실',exact:true}).waitFor({timeout:12000});
  await live.waitForFunction(()=>document.querySelector('#map-rooms').textContent.includes('수율 회의실'),undefined,{timeout:12000});
  const times=await live.evaluate(()=>window.sharedLabelTimes);
  const titleDelay=Math.max(0,times['map-title']-titleSavedAt),roomDelay=Math.max(0,times['map-rooms']-roomSavedAt);
  t.diagnostic('Running viewer updates: title '+titleDelay+' ms, room '+roomDelay+' ms');
  assert.ok(titleDelay<=5500 && roomDelay<=5500, 'shared titles and geometry labels should update within about five seconds');
  assert.equal(await live.title(),'검토실 현황');
  await live.close();
  await page.reload({waitUntil:'domcontentloaded'});
  await page.locator('[data-label-key="room:meeting"]').waitFor();
  assert.equal(await page.getByLabel('페이지 제목',{exact:true}).inputValue(),'후공정 검토실');
  assert.equal(await page.locator('[data-label-key="room:meeting"]').inputValue(),'수율 회의실');
  await page.screenshot({path:join(shots,'bh-admin-display.png')});
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:join(shots,'bh-admin-mobile.png')});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  await page.close();
  const viewer = await browser.newPage({reducedMotion:'reduce'});
  const diagnostics = [];
  viewer.on('console',m=>{if(m.type()==='error') diagnostics.push(m.text());});
  viewer.on('pageerror',e=>errors.push(e.message));
  await viewer.goto(origin,{waitUntil:'domcontentloaded'});
  try {
    await viewer.locator('#viewport[data-lighting=night]').waitFor();
  } catch(error) {
    throw Error([error.message,await viewer.locator('body').innerText(),...errors,...diagnostics].join(' · '),{cause:error});
  }
  assert.equal(await viewer.locator('#camera-preset').inputValue(),'iso');
  assert.equal(await viewer.locator('#map-title').textContent(),'후공정 검토실');
  assert.match(await viewer.locator('#map-rooms').textContent(),/수율 회의실/);
  const step = async (step_type,step_id,status,tool_kind)=>{
    const response = await viewer.request.post(api+'/events',{data:{
      schema_version:1, event_id:[step_id,status].join('-'), session_id:'meeting',run_id:'meeting',agent_id:'analysis',
      occurred_at:new Date().toISOString(), step_type,step_id,status,
      ...(tool_kind && {tool_kind}),
    }});
    assert.ok(response.ok());
  };
  await viewer.locator('#connection[data-state=live]').waitFor();
  await step('turn','turn','started');
  for (const kind of ['rag','structure']) {
    await step('tool',kind,'started',kind);
    await step('tool',kind,'succeeded',kind);
  }
  await step('verify','review','started');
  await viewer.locator('#viewport[data-meeting=gathered]').waitFor();
  const seated = await viewer.locator('.member-feedback[data-destination^="meeting-"][data-clip^="seated:"]')
    .evaluateAll(elements=>elements.map(element=>element.dataset.member).sort());
  assert.deepEqual(seated,['leader','research','structure']);
  assert.deepEqual(errors,[]);
});
