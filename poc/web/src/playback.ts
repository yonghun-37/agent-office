import { isToolCall } from './team.ts';
import type { Delta, StepEvent } from './types';

const BURST_GAP = 250;
const MAX_SOURCE_GAP = 6000;
const MAX_BACKLOG = 45000;
const SWITCH_RUN = 2000;

function dwell(event: StepEvent, cleanroom: (event: StepEvent) => boolean) {
  const open = event.status === 'started' || event.status === 'running';
  if (isToolCall(event) && open) return cleanroom(event) ? 23500 : 6500;
  if (event.artifact?.kind === 'verdict') return 5000;
  if (open && (event.step_type === 'verify' || event.step_type === 'answer' ||
      event.step_type === 'thinking' && event.stage === 6)) return 6500;
  if (isToolCall(event)) return 1500;
  return 900;
}

// The filter emits these bookkeeping pairs from a single normal stream hook.
function sameTransition(before: StepEvent, after: StepEvent) {
  if (before.step_type === 'answer' && after.step_type === 'turn') {
    return before.status === after.status && ['succeeded', 'failed', 'cancelled'].includes(after.status);
  }
  if (before.step_type !== 'thinking' || before.status !== 'succeeded') return false;
  return (after.step_type === 'thinking' && after.stage === 6 && after.status === 'succeeded') ||
    (before.stage === 6 && after.step_type === 'answer' && after.status === 'started');
}

/** Queue positions are milliseconds on the presentation clock. Adjusting its
 * rate compresses all remaining gaps proportionally without rewriting events. */
export class PlaybackDirector {
  private queue: { delta: Delta; at: number }[] = [];
  private last?: { event: StepEvent; arrived: number; streaming: boolean };
  private playedAt = 0;
  private anchor = 0;
  private position = 0;
  private rate = 1;
  private readonly play: (delta: Delta) => void;
  private readonly cleanroom: (event: StepEvent) => boolean;
  private readonly reduced: () => boolean;

  constructor(play: (delta: Delta) => void, cleanroom: (event: StepEvent) => boolean, reduced: () => boolean) {
    this.play = play;
    this.cleanroom = cleanroom;
    this.reduced = reduced;
  }

  get pending() { return this.queue.length; }

  private clock(now: number) { return this.position + (now - this.anchor) * this.rate; }

  push(delta: Delta, now: number) {
    if (delta.replay) { this.play(delta); return; }
    const { event } = delta;
    const previous = this.last;
    const sameRun = previous?.event.run_id === event.run_id;
    const newRun = !sameRun && event.step_type === 'turn' && event.status === 'started';
    const sourceGap = previous ?
      Math.max(0, Date.parse(event.occurred_at) - Date.parse(previous.event.occurred_at)) : 0;
    const arrivalGap = previous ? now - previous.arrived : Infinity;
    const closeTogether = arrivalGap < BURST_GAP;
    const companion = previous?.streaming && sameRun && closeTogether && sourceGap < BURST_GAP &&
      sameTransition(previous.event, event);
    // A shared SSE connection can flush interleaved runs together. Only compare
    // producer/arrival ratios within one run (producers can have clock skew).
    const burst = !newRun && !companion && (closeTogether || sameRun &&
      (sourceGap < BURST_GAP || sourceGap > Math.max(1000, arrivalGap * 3)));
    const streamedStep = !burst && !this.pending && sameRun &&
      (previous?.event.step_type !== 'turn' || event.status === 'started' || event.status === 'running');
    this.last = { event, arrived: now, streaming: !!streamedStep };

    // Cumulative text already has a reading pace. Retire same-run scene cues in
    // order so a synthetic hold never turns one utterance into a long backlog.
    if (event.step_type === 'speech') {
      this.queue = this.queue.filter(item => {
        if (item.delta.event.run_id !== event.run_id) return true;
        this.play(item.delta);
        return false;
      });
      this.playedAt = now;
      this.play(delta);
      return;
    }
    if (!previous || (!this.pending && !burst)) {
      this.playedAt = now;
      this.play(delta);
      return;
    }
    if (!this.pending) {
      this.anchor = this.playedAt;
      this.position = 0;
      this.rate = 1;
    }
    let cursor = this.clock(now);
    let tail = this.queue.at(-1)?.at ?? 0;
    // Batched parallel openings should send both workers to the fab together.
    // The hold after the last opening still gives them time to work before a result.
    const parallel = sameRun && previous.event.status === 'started' && event.status === 'started' &&
      previous.event.step_id !== event.step_id && this.cleanroom(previous.event) && this.cleanroom(event);
    const hold = parallel ? 700 : dwell(previous.event, this.cleanroom);
    let gap = Math.max(Math.min(MAX_SOURCE_GAP, sourceGap), hold);
    if (this.reduced()) gap = Math.min(400, gap);
    if (newRun) {
      // Freeze the compressed prefix in wall time so the new run starts at 1x.
      const remaining = Math.max(0, (tail - cursor) / this.rate);
      const scale = Math.min(1, (SWITCH_RUN - 80) / Math.max(1, remaining));
      for (const item of this.queue) item.at = Math.max(0, (item.at - cursor) / this.rate) * scale;
      this.anchor = now;
      this.position = cursor = 0;
      this.rate = 1;
      tail = this.queue.at(-1)?.at ?? 0;
      gap = 80;
    }
    const at = tail + gap;
    this.queue.push({ delta, at });
    if ((at - cursor) / this.rate > MAX_BACKLOG) {
      this.anchor = now;
      this.position = cursor;
      this.rate = (at - cursor) / MAX_BACKLOG;
    }
    this.advance(now);
  }

  advance(now: number) {
    const cursor = this.clock(now);
    while (this.queue.length && this.queue[0].at <= cursor) {
      const item = this.queue.shift()!;
      this.playedAt = now;
      this.play(item.delta);
    }
  }

  /** A reconnect snapshot supersedes pending state. Preserve already observed
   * chat openings, which may have rolled out of the snapshot's recent window. */
  reset(): StepEvent[] {
    this.last = undefined;
    return this.queue.splice(0).map(item => item.delta.event);
  }
}
