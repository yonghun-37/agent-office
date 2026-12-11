export const officeObjectLabels = {
  dashboard: '대시보드 열기',
  library: '보고서 보기',
  evidence: '근거 보기',
  reports: '리포트 보드',
} as const

export type OfficeObjectAction = keyof typeof officeObjectLabels

export function officeObjectAction(type?: string): OfficeObjectAction | undefined {
  switch (type) {
    case 'screen':
    case 'chartBoard':
    case 'visualization':
      return 'dashboard'
    case 'catalogShelf':
    case 'libraryShelf':
      return 'library'
    case 'evidenceBoard':
      return 'evidence'
    case 'reportBoard':
      return 'reports'
  }
}
