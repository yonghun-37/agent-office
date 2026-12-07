import type { StepEvent } from './types';

/** The costume changes halfway through the turn, while both rigs have the same pose. */
export function showerPose(phase: 'badge' | 'shower' | 'gown', progress: number, entering: boolean) {
  return {
    clip: { badge: 'scan_badge', shower: 'air_shower_spin', gown: 'gown_up' }[phase],
    suit: phase === 'gown' && progress >= .5 ? entering : !entering,
  };
}

export function workClip(kind: string | null | undefined, status: string, seconds: number) {
  if (status === 'waiting' || (status === 'progress' && seconds > 12 && seconds % 10 < 9)) return 'wait_tap_foot';
  switch (kind) {
    case 'sql': return 'typing_fast';
    case 'catalog':
    case 'rag': return 'read_screen';
    case 'glossary': return seconds % 3 < 1.25 ? 'mouse_click' : 'read_screen';
    case 'structure': return seconds % 6 < 2.7 ? 'think' : 'point';
    default: return 'typing';
  }
}

export function workstationPose(clip: string, seated: boolean) {
  if (clip === 'wait_tap_foot' && seated) return 'seated:' + clip;
  if (!seated && ['typing', 'typing_fast', 'read_screen', 'mouse_click', 'sit_idle'].includes(clip)) return 'think';
  return clip;
}

export function meetingClip(leader: boolean, seconds: number, verdict: string | undefined, reduced: boolean) {
  if (seconds < 2.83) return leader ? 'present' : 'talk_listen';
  if (seconds < 4.58) return leader ? 'point' : 'nod_yes';
  if (verdict === '이상 없음' || verdict === '이상 확인') return leader || reduced ? 'cheer' : 'celebrate_jump';
  if (verdict === '데이터 이상') return 'think';
  return leader ? 'talk' : 'talk_listen';
}

export function reactionClip(event: StepEvent, assignmentTitle?: string) {
  if (event.status !== 'failed' && event.status !== 'cancelled') return;
  const reason = [assignmentTitle, event.label, event.artifact?.error, event.summary].join(' ');
  if (/재시도|재조회|retry/i.test(reason) && /거절|거부|취소|reject|denied|cancel/i.test(reason)) return 'shake_no';
  if (event.status === 'failed') {
    if (event.step_type === 'tool' || event.step_type === 'retrieval') return 'error_shock';
    if (event.step_type === 'verify') return 'facepalm';
    if (event.step_type === 'turn' || event.step_type === 'answer') return 'sad';
  }
}

export function loungeClip(seconds: number, slot: number, reduced: boolean) {
  if (reduced) return 'idle';
  const cycle = (seconds + slot * 5) % 26;
  if (cycle < 3) return 'coffee_drink';
  if (cycle < 9 && cycle >= 5) return 'idle_look_around';
  if (cycle >= 17 && cycle < 20.5) return 'idle_stretch';
  return 'idle';
}

export type Gait = 'walk' | 'walk_fast';
/** Integrate the planted foot's cosine sweep in motion_v2.gait, including wraparound. */
export function gaitStep(clip: Gait, start: number, end: number, scale: number) {
  const [duration, stride] = clip === 'walk' ? [26 / 24, .123] : [22 / 24, .162];
  const distance = (time: number) => {
    const halves = time * 2 / duration;
    const complete = Math.floor(halves);
    return (complete * 2 + 1 - Math.cos(Math.PI * (halves - complete))) * stride * scale;
  };
  return distance(end) - distance(start);
}

export class Stride {
  private time = 0;
  private clip?: Gait;

  step(clip: Gait, dt: number, rate: number, scale: number) {
    if (clip !== this.clip) this.time = 0;
    this.clip = clip;
    const start = this.time;
    this.time += dt * rate;
    return gaitStep(clip, start, this.time, scale);
  }

  reset() { this.clip = undefined; }
}

export class Seat {
  private sitting = false;
  private until = 0;

  get seated() { return this.sitting; }

  pose(sitting: boolean, now: number, reduced: boolean) {
    if (this.sitting !== sitting) {
      this.sitting = sitting;
      this.until = now + (sitting ? 32 / 24 : 28 / 24);
    }
    if (reduced) this.until = now;
    if (now < this.until) return sitting ? 'sit_down' : 'stand_up';
  }
}
