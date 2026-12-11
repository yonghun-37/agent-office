import { object, string } from './protocol.js'

const messages = {
  agent: ['에이전트가 실행 환경에 로드되지 않음', '관리자에게 실행 환경 재시작을 요청하세요.'],
  auth: ['모델 인증 실패', '관리자에게 모델 제공자 인증 설정 확인을 요청하세요.'],
  quota: ['모델 사용 한도 초과', '사용 한도가 갱신된 뒤 다시 시도하거나 관리자에게 다른 모델을 요청하세요.'],
  network: ['연결 오류 또는 응답 시간 초과', '연결이 안정되면 다시 시도하세요.'],
  mcp: ['MCP 서버 또는 도구 사용 불가', '관리자에게 MCP 연결과 도구 설정 확인을 요청하세요.'],
  permission: ['작업 권한 거부', '관리자에게 에이전트의 도구 권한 확인을 요청하세요.'],
  cancelled: ['사용자 요청으로 중단됨', '계속하려면 질문을 다시 보내세요.'],
  environment: ['실행 환경 오류', '관리자에게 실행 환경 확인을 요청하세요.'],
  unknown: ['실행 실패', '다시 시도하세요. 문제가 반복되면 관리자에게 문의하세요.'],
} as const

export type FailureKind = keyof typeof messages

export function classifyFailure(message = ''): FailureKind {
  if (/agent\s+(?:not found|.+?\snot found|.+?\s(?:does not exist|is not available))|unknown agent/i.test(message)) return 'agent'
  if (/(?:abort|cancel)(?:led|ed)? by (?:the )?user|UserAbort|AbortError/i.test(message)) return 'cancelled'
  if (/insufficient.quota|quota|rate.limit|too many requests|\b429\b|(?:usage|spending|credit) limit|insufficient (?:credits|balance)/i.test(message)) return 'quota'
  if (/api[ _-]?key|authentication|unauthenticated|unauthori[sz]ed|invalid (?:access )?token|\b401\b|provider.*(?:auth|credentials)/i.test(message)) return 'auth'
  if (/permission|\bEACCES\b|\bEPERM\b|access denied|\bforbidden\b|\b403\b/i.test(message)) return 'permission'
  if (/\bMCP(?:\b|_)|(?:unknown|missing) tool|no tool named|tool.+(?:unavailable|not (?:found|available)|does not exist)/i.test(message)) return 'mcp'
  if (/time[ -]?out|timed out|network|fetch failed|failed to fetch|ECONN|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|socket hang up|connection (?:closed|refused|reset|lost)|\b(?:408|504)\b/i.test(message)) return 'network'
  return 'unknown'
}

export function openCodeFailure(value: unknown, fallback?: string) {
  const error = object(value)
  const data = object(error.data)
  const message = string(error.message) ?? string(data.message) ?? string(value) ?? fallback
  const kind = classifyFailure([
    message, error.type, error.name, error.statusCode, data.statusCode, error.code, data.code,
  ].filter(value => typeof value === 'string' || typeof value === 'number').join(' '))
  return { kind, message }
}

type FailureStep = {
  kind?: string
  timelineKind?: string
  status?: string
  phase?: string
  failure?: FailureKind
  errorMessage?: string
  text?: string
}

export function failureDetail(step: FailureStep) {
  return step.errorMessage || (step.timelineKind !== 'prompt' ? step.text : undefined)
}

export function failureKind(step: FailureStep, shared = true): FailureKind | undefined {
  const kind = step.status === 'cancelled' || step.phase === 'cancelled'
    ? 'cancelled'
    : step.failure ?? (step.status === 'failed' || step.phase === 'failed' ||
        step.kind === 'error' || step.timelineKind === 'error'
      ? classifyFailure(failureDetail(step))
      : undefined)
  return !shared && kind && kind !== 'cancelled' && kind !== 'unknown' ? 'environment' : kind
}

export function failureMessage(kind: FailureKind) {
  const [cause, next] = messages[kind]
  return { cause, next }
}

export function failureText(kind: FailureKind) {
  const { cause, next } = failureMessage(kind)
  return cause + ' · ' + next
}
