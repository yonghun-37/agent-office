import { failureKind } from '@agent-office/opencode-adapter/failure'
import type { ProjectFiles } from '@agent-office/opencode-adapter/files'
import type { Report } from '../reports/aggregate.js'
import { localDate, midnight, shift } from '../history/dates.js'

const path = (date: string) => '.agent-office/reports/' + date + '.json'

function activityOnly(report: Report): Report {
  return {
    ...report,
    artifacts: (report.artifacts ?? []).map(({ session, artifacts }) => ({
      session, artifacts: artifacts.map(({ member: _, ...item }) => item),
    })),
    questions: report.questions.map(({ text: _, ...row }) => row),
    conclusions: report.conclusions.map(({ text: _, ...row }) => row),
    failures: report.failures.map(row => ({
      session: row.session, lot: row.lot, at: row.at, status: row.status,
      failure: failureKind(row, false),
    })),
  }
}

export class ScheduledReports {
  private shareText?: boolean
  private cutoff = ''
  constructor(private files: ProjectFiles) {}

  maintain(now: Date, days: number, shareText: boolean) {
    const cutoff = localDate(shift(midnight(localDate(now)), 1 - days))
    const redact = !shareText && this.shareText !== false
    if (!redact && cutoff === this.cutoff) {
      this.shareText = shareText
      return
    }
    for (const date of this.files.reportDates()) {
      if (date >= cutoff && !redact) continue
      const file = path(date)
      const stored = this.files.read(file)
      if (!stored.text) continue
      if (date < cutoff) this.files.remove(file, stored.etag)
      else {
        const report = activityOnly(JSON.parse(stored.text))
        this.files.write(file, stored.etag, JSON.stringify(report))
      }
    }
    this.shareText = shareText
    this.cutoff = cutoff
  }
  read(date: string): Report | undefined {
    midnight(date)
    const document = this.files.read(path(date))
    if (document.text) return JSON.parse(document.text)
  }
  save(date: string, report: Report, shareText: boolean) {
    const snapshot = shareText ? report : activityOnly(report)
    this.files.write(path(date), '"missing"', JSON.stringify(snapshot))
    return snapshot
  }
}
