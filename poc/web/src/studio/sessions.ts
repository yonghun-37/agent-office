import {api, button, el, status} from './forms';
import type {StepEvent} from '../types';

interface Session {id:string; status:string; latest:string|null; events:number; partial:boolean}
interface Log {time:string; type:string; status:string; session:string}

const labels:Record<string,string> = {running:'실행 중', succeeded:'완료', failed:'실패', cancelled:'취소',
  started:'시작', waiting:'대기', idle:'유휴', unknown:'확인 중', online:'연결됨', offline:'연결 실패', unconfigured:'미설정'};
const label = (value:string) => labels[value] ?? value;
const time = (value:string) => new Date(value).toLocaleString('ko-KR', {hour12:false});

export async function sessionsPage(host:HTMLElement) {
  const data = await api<{collector:string; opencode:string; sessions:Session[]; logs:Log[]}>('sessions');
  const head = el('div', '', 'studio-actions');
  const health = el('p', '수집기 ' + label(data.collector) + '　·　opencode ' + label(data.opencode));
  const feedback = status();
  const refresh = button('새로고침', async () => {
    refresh.disabled = true;
    try {await sessionsPage(host);} catch {feedback.textContent = '세션을 다시 불러오지 못했습니다.';}
    finally {refresh.disabled = false;}
  });
  head.append(health,refresh);
  const rows = el('ul', '', 'studio-sessions');
  for (const s of data.sessions) {
    const row = el('li');
    const info = el('div');
    info.append(el('strong',s.id), el('small',[label(s.status),s.latest && time(s.latest), s.events ? s.events + '개 이벤트' : '보관된 이벤트 없음'].filter(Boolean).join(' · ')));
    row.append(info);
    if (s.events) {
      const link = el('a', s.partial ? '남은 기록 재생' : '사무실 재생');
      const url = new URL(location.href); url.searchParams.set('replay',s.id);
      link.href = url.href;
      row.append(link);
    }
    rows.append(row);
  }
  if (!rows.children.length) rows.append(el('li','최근 세션이 없습니다.'));
  const logs = el('ul', '', 'studio-log');
  for (const log of data.logs) logs.append(el('li',[time(log.time), log.type, label(log.status), log.session].join(' · ')));
  if (!logs.children.length) logs.append(el('li','수집한 opencode 이벤트가 없습니다.'));
  host.replaceChildren(head, feedback, el('h3','최근 세션'),rows,el('h3','최근 이벤트'),logs);
}

export async function playSession(id:string, play:(event:StepEvent)=>void) {
  const indicator = document.getElementById('connection')!;
  const exit = el('a','실시간으로 돌아가기');
  const url = new URL(location.href); url.searchParams.delete('replay'); exit.href = url.href;
  indicator.after(exit);
  indicator.dataset.state = 'replay';
  const summary = indicator.querySelector('span')!;
  try {
    const {events} = await api<{events:StepEvent[]}>('replay?session=' + encodeURIComponent(id));
    summary.textContent = '세션 재생';
    for (const event of events) play(event);
  } catch {summary.textContent = '재생할 기록이 없습니다.';}
}
