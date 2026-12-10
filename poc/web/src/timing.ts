import { lotLabel } from './chat.ts';
import type { Delta } from './types';

interface Sample {
  occurred: number;
  received?: number;
  arrived: number;
}

interface RunSamples {
  last: Sample;
  gaps: string[];
  buffered: boolean;
  upstream: boolean;
  count: number;
  tailMin: number;
  tailMax: number;
}

const duration = (ms: number | undefined) => ms === undefined ? '—' : (ms / 1000).toFixed(2) + '초';

/** Read actual delivery before playback. Keep observations scoped to their run
 * even when concurrent runs interleave or the last pair is an immediate close. */
export class TimingDebug {
  private runs = new Map<string, RunSamples>();
  private output: HTMLElement;

  constructor(output: HTMLElement) {
    this.output = output;
    this.reset();
  }

  reset() {
    this.runs.clear();
    this.output.hidden = false;
    this.output.textContent = '수신 간격을 측정합니다. 다음 질문을 보내 주세요.';
  }

  observe({ event, received_at, replay }: Delta, arrived: number) {
    if (replay) return;
    const id = event.run_id;
    const sample = { occurred: Date.parse(event.occurred_at), received: received_at ? Date.parse(received_at) : undefined, arrived };
    const run = this.runs.get(id);
    if (!run) {
      const inlet = event.step_type === 'turn' && event.status === 'started';
      this.runs.set(id, { last: sample, gaps: [], count: 1, buffered: false, upstream: false,
        tailMin: inlet ? Infinity : sample.occurred, tailMax: inlet ? -Infinity : sample.occurred });
      if (this.runs.size > 32) this.runs.delete(this.runs.keys().next().value!);
      this.output.textContent = lotLabel(id) + ' · 첫 이벤트 수신';
      return;
    }
    const occurred = sample.occurred - run.last.occurred;
    const received = sample.received !== undefined && run.last.received !== undefined ?
      sample.received - run.last.received : undefined;
    const arrival = arrived - run.last.arrived;
    run.buffered ||= (received ?? occurred) >= 500 && arrival < (received ?? occurred) / 2;
    run.upstream ||= received !== undefined && occurred >= 500 && received < occurred / 2;
    run.tailMin = Math.min(run.tailMin, sample.occurred);
    run.tailMax = Math.max(run.tailMax, sample.occurred);
    run.count++;
    run.gaps.push([duration(occurred), duration(received), duration(arrival)].join(' / '));
    if (run.gaps.length > 3) run.gaps.shift();
    run.last = sample;
    const collapsed = run.count >= 3 && run.tailMax - run.tailMin <= 500;
    const finished = event.step_type === 'turn' && ['succeeded', 'failed', 'cancelled'].includes(event.status);
    const hint = run.buffered ? '브라우저까지의 버퍼링 확인' : collapsed ? '이벤트 발생 집중' :
      run.upstream ? '수집기 이전 전송 경로 확인' : finished ? '정상' : '수신 중';
    this.output.textContent = lotLabel(id) + ' · ' + hint + ' · 발생 / 수집 / 브라우저 간격 (최근 순) · ' +
      run.gaps.toReversed().join('  |  ');
  }
}
