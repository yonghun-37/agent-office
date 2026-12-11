import type { Step } from '@agent-office/opencode-adapter'
import { failureDetail, failureKind } from '@agent-office/opencode-adapter/failure'

export type PublicStep = Omit<Step, 'errorMessage'> & { hasErrorDetail?: boolean }

export function publicFailureStep({ errorMessage, ...step }: Step): PublicStep {
  const failure = failureKind({ ...step, errorMessage })
  if (!failure) return step
  return {
    ...step,
    text: step.timelineKind === 'prompt' ? step.text : undefined,
    failure,
    hasErrorDetail: !!failureDetail({ ...step, errorMessage }),
  }
}
