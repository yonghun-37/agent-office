import type { FailureKind } from '@agent-office/opencode-adapter/failure'
import type { Channel, Settings } from './settings.js'
import { sendMail } from './smtp.js'

export interface Notice {
  kind: 'test' | 'run-error' | 'finished' | 'daily-report'
  title: string
  body: string
  created: number
  sessionID?: string
  lot?: string
  question?: string
  partId?: string
  agent?: string
  durationMs?: number
  deliverables?: number
  failure?: FailureKind
  detailId?: string
  link?: string
  date?: string
}
export async function deliver(channel: Exclude<Channel, 'browser'>, config: Settings, notice: Notice) {
  if (channel === 'smtp') return sendMail(config.channels.smtp, notice.title, notice.body)
  const text = notice.title + '\n' + notice.body
  const payload =
    channel === 'webhook'
      ? notice
      : channel === 'slack'
        ? { text, unfurl_links: false, unfurl_media: false }
        : {
            type: 'message',
            attachments: [
              {
                contentType: 'application/vnd.microsoft.card.adaptive',
                content: {
                  type: 'AdaptiveCard',
                  version: '1.2',
                  body: [
                    { type: 'TextBlock', text: notice.title, weight: 'Bolder', wrap: true },
                    { type: 'TextBlock', text: notice.body, wrap: true },
                  ],
                },
              },
            ],
          }
  const response = await fetch(config.channels[channel].url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  })
  await response.body?.cancel()
  if (!response.ok) throw new Error('Webhook delivery failed')
}
