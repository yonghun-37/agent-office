export const GOWNING_VARIANTS = [
  { id: 'gown_classic', frames: 102, label: '정석 착용' },
  { id: 'gown_hop', frames: 74, label: '서두르는 착용' },
  { id: 'gown_check', frames: 94, label: '꼼꼼한 점검' },
  { id: 'gown_boots', frames: 100, label: '부츠 먼저' },
  { id: 'gown_wave', frames: 84, label: '손 흔들며 착용' },
] as const;

export type GowningChoice = 'random' | typeof GOWNING_VARIANTS[number]['id'];
