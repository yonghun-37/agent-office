import { defaultDisplay, lightingPhase, transitionLighting, type DisplaySettings, type LightingMode } from './display-settings';

const nextMode: Record<LightingMode, LightingMode> = { day: 'night', night: 'auto', auto: 'day' };
const modeLabel = { day: '낮', night: '밤', auto: '자동' };

export class LightingControl {
  private saved = defaultDisplay;
  private mode: LightingMode = this.saved.mode;
  private phase: 'day' | 'night' = 'day';
  private minute = -1;
  private mix = 0;
  private initialized = false;
  private button: HTMLButtonElement | null;

  constructor(private viewport: HTMLElement) {
    this.button = viewport.closest('.map')?.querySelector('#lighting-mode') ?? null;
    if (this.button) {
      this.button.hidden = false;
      this.button.addEventListener('click', () => {
        this.mode = nextMode[this.mode];
        this.resolve();
      });
    }
  }

  configure(settings: DisplaySettings = defaultDisplay) {
    const changed = !this.initialized || this.saved.mode !== settings.mode ||
      this.saved.sunrise !== settings.sunrise || this.saved.sunset !== settings.sunset;
    this.saved = settings;
    if (!changed) return;
    this.mode = settings.mode;
    this.resolve();
    if (!this.initialized) this.mix = this.phase === 'night' ? 1 : 0;
    this.initialized = true;
  }

  private resolve() {
    const date = new Date();
    this.minute = Math.floor(date.getTime() / 60_000);
    this.phase = lightingPhase({ ...this.saved, mode: this.mode }, date);
    this.viewport.dataset.lighting = this.phase;
    if (this.button) {
      const phase = modeLabel[this.phase];
      const label = this.mode === 'auto' ? '자동 (현재 ' + phase + ')' : phase;
      this.button.dataset.mode = this.mode;
      this.button.firstElementChild!.textContent = this.phase === 'day' ? '☀' : '☾';
      this.button.lastElementChild!.textContent = modeLabel[this.mode];
      this.button.title = '현장 조명 ' + label + ', ' + modeLabel[nextMode[this.mode]] + '으로 전환';
      this.button.setAttribute('aria-label', this.button.title);
    }
  }

  update(dt: number, reduced: boolean) {
    if (this.mode === 'auto' && Math.floor(Date.now() / 60_000) !== this.minute) this.resolve();
    this.mix = transitionLighting(this.mix, this.phase, dt, reduced);
    return this.mix;
  }
}
