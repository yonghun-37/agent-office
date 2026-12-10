export type LightingMode = 'day' | 'night' | 'auto';
export interface DisplaySettings {
  mode: LightingMode;
  sunrise: number;
  sunset: number;
  cameraPreset: 'front' | 'iso' | 'top';
}

export const defaultDisplay: DisplaySettings = { mode: 'day', sunrise: 7, sunset: 19, cameraPreset: 'front' };

export function validateDisplay(value: unknown): value is DisplaySettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const settings = value as Record<string, unknown>;
  const hour = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 24;
  return Object.keys(settings).every(key => Object.hasOwn(defaultDisplay, key)) &&
    typeof settings.mode === 'string' && ['day', 'night', 'auto'].includes(settings.mode) &&
    typeof settings.cameraPreset === 'string' && ['front', 'iso', 'top'].includes(settings.cameraPreset) &&
    hour(settings.sunrise) && hour(settings.sunset) && settings.sunrise < settings.sunset;
}

export function lightingPhase(settings: Pick<DisplaySettings, 'mode' | 'sunrise' | 'sunset'>, now: Date) {
  if (settings.mode !== 'auto') return settings.mode;
  const hour = now.getHours();
  return hour >= settings.sunrise && hour < settings.sunset ? 'day' : 'night';
}

// Blend over 1.5 seconds; reversing a transition continues from the current mix.
export function transitionLighting(current: number, phase: 'day' | 'night', seconds: number, reduced: boolean) {
  const target = phase === 'day' ? 0 : 1;
  if (reduced) return target;
  const step = seconds / 1.5;
  return target ? Math.min(1, current + step) : Math.max(0, current - step);
}

export const titleDefaults = {
  pageTitle: '후공정 분석 현장', subtitle: '사무실과 데이터 팹', browserTitle: 'Agent Office | 후공정 분석 현장',
  product: 'Agent Office', teamName: '분석팀', countFormat: '{team} {count}명', chatTitle: '팀 대화',
  stage1: '질문', stage2: '탐색', stage3: '조회', stage4: '맥락', stage5: '구조', stage6: '판정', stage7: '보고',
};
export type TitleKey = keyof typeof titleDefaults;
export type Titles = Partial<Record<TitleKey, string>>;
export function validLabel(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim() && Array.from(value).length <= 40 && !/\p{Cc}/u.test(value);
}
export function validTitles(value: unknown): value is Titles {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.entries(value).every(([key, text]) => Object.hasOwn(titleDefaults, key) && validLabel(text) && (key !== 'countFormat' || text.includes('{count}')));
}
export const stageKeys = ['stage1','stage2','stage3','stage4','stage5','stage6','stage7'] as const;
export const labelError = '이름은 제어 문자 없이 1–40자로 입력하세요.';

export function formatMemberCount(titles: Titles, count: number) {
  const format = titles.countFormat ?? titleDefaults.countFormat;
  return format.replace(/\{(team|count)\}/g, (_, key) => key === 'team' ? titles.teamName ?? titleDefaults.teamName : String(count));
}
