import type {StepEvent} from './types';
export async function playSession(id:string, play:(event:StepEvent)=>void) {
  const indicator = document.getElementById('connection')!;
  const exit = document.createElement('a'); exit.textContent = '재생 종료';
  exit.title = '재생을 끝내고 실시간 현장으로 돌아가기';
  const url = new URL(location.href); url.searchParams.delete('replay'); exit.href = url.href;
  indicator.append(exit);
  indicator.dataset.state = 'replay';
  const summary = indicator.querySelector('span')!;
  try {
    const res = await fetch('/studio/replay?session=' + encodeURIComponent(id), {cache:'no-store'});
    if (!res.ok) throw Error();
    const {events} = await res.json() as {events:StepEvent[]};
    summary.textContent = '세션 재생';
    for (const event of events) play(event);
  } catch {summary.textContent = '재생할 기록이 없습니다.';}
}
