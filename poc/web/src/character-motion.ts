import { hbmEquipment, isHbmEquipment, type PropType } from './props/catalog.ts';
import type { StepEvent } from './types';

/** The costume changes halfway through the turn, while both rigs have the same pose. */
export function showerPose(phase: 'badge' | 'shower' | 'gown', progress: number, entering: boolean) {
  return {
    clip: { badge: 'scan_badge', shower: 'air_shower_spin', gown: 'gown_up' }[phase],
    suit: phase === 'gown' && progress >= .5 ? entering : !entering,
  };
}

function waitingClip(seconds: number, reduced: boolean) {
  if (reduced) return 'idle';
  return seconds % 10 < 2.6 ? 'look_at_watch' : 'wait_tap_foot';
}

export function workClip(kind: string | null | undefined, status: string, seconds: number, reduced = false) {
  if (status === 'waiting' || (status === 'progress' && seconds > 12 && seconds % 10 < 9)) {
    return waitingClip(seconds, reduced);
  }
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
  if (seated && clip === 'idle') return 'sit_idle';
  if (seated && (clip === 'look_at_watch' || clip === 'wait_tap_foot')) return 'seated:' + clip;
  if (!seated && ['typing', 'typing_fast', 'typing_frustrated', 'read_screen', 'mouse_click', 'sit_idle'].includes(clip)) return 'think';
  return clip;
}

export function instrumentPose(type: PropType, seconds: number, waiting: boolean, reduced: boolean) {
  if (waiting) return waitingClip(seconds, reduced);
  if (type === 'stocker' || type === 'sampler' && seconds < 1) return 'carry_box';
  if (reduced) return type === 'queryTool' ? 'read_screen' : 'idle';
  if (type === 'visualization') return seconds % 8 < 4 ? 'write_whiteboard' : 'point_screen_explain';
  const cycle = seconds % 8;
  if (cycle >= 6) return waitingClip(seconds - 6, false);
  if (isHbmEquipment(type)) return hbmEquipment[type].motions[cycle < 3.2 ? 0 : 1];
  if (type.startsWith('pkg-')) return cycle < 3.2 ? 'operate_panel' : 'think';
  switch (type) {
    case 'queryTool':
      if (cycle < 2) return 'typing_fast';
      return cycle < 4 ? 'typing_frustrated' : 'read_screen';
    case 'sampler':
    case 'anomaly': return cycle < 3.2 ? 'inspect_crouch' : 'think';
    case 'validation':
    case 'correlation': return cycle < 3.2 ? 'clipboard_check' : 'take_notes';
    case 'timeseries': return cycle < 3.2 ? 'operate_panel' : 'point';
    case 'histogram': return cycle < 3.2 ? 'point_screen_explain' : 'think';
    default: return cycle < 2 ? 'point' : 'think';
  }
}

export function meetingClip(leader: boolean, seconds: number, verdict: string | undefined, reduced: boolean, slot = 0) {
  if (seconds < 2.83) return leader ? 'present' : 'talk_listen';
  if (seconds < 4.58) return leader ? (reduced ? 'point' : 'point_screen_explain') : 'nod_yes';
  if (verdict === '이상 없음' || verdict === '이상 확인') {
    if (reduced) return 'cheer';
    if (leader) return 'high_five';
    return slot % 2 === 1 ? 'applaud' : 'celebrate_jump';
  }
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

// Slot offsets keep colleagues on different beats without per-frame randomness.
function idleGesture(cycle: number) {
  if (cycle >= 13 && cycle < 17) return 'neck_stretch';
  if (cycle >= 29 && cycle < 33) return 'yawn';
  if (cycle >= 43 && cycle < 46.5) return 'sleepy_nod';
}

export function loungeClip(seconds: number, slot: number, reduced: boolean) {
  if (reduced) return 'idle';
  const cycle = (seconds + slot * 7) % 51;
  if (cycle < 3) return 'coffee_drink';
  if (cycle >= 5 && cycle < 9) return 'idle_look_around';
  if (cycle >= 20 && cycle < 23.5) return 'idle_stretch';
  return idleGesture(cycle) ?? 'idle';
}

export function deskIdleClip(seconds: number, slot: number, reduced: boolean, typing: boolean) {
  if (reduced) return 'sit_idle';
  if (seconds >= 4) {
    const gesture = idleGesture((seconds + slot * 7) % 51);
    if (gesture) return 'seated:' + gesture;
  }
  if (seconds > 65) return 'sleep_doze';
  return typing ? 'typing' : 'sit_idle';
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
