import { themeForMonth, type Office, type OfficeTheme } from '@agent-office/world/scene'
import { api } from './api'

async function bridgeSeason() {
  const calendar = await api<{ date: string; refreshAfterMs: number }>('office/calendar')
  return { season: themeForMonth(Number(calendar.date.slice(5, 7))), wait: calendar.refreshAfterMs + 100 }
}

function seasonalOffice(office: Office, season: OfficeTheme): Office {
  return { ...office, display: { ...office.display, officeTheme: season } }
}

// A motion preview has a fixed lifecycle. Long-lived viewers also refresh at bridge midnight.
export async function previewOfficeTheme(office: Office) {
  return office.display.officeTheme === 'auto' ? seasonalOffice(office, (await bridgeSeason()).season) : office
}

export function officeThemeView(readOffice: () => Office) {
  let season = $state<OfficeTheme>()
  $effect(() => {
    if (readOffice().display.officeTheme !== 'auto') return
    let stopped = false, timer: ReturnType<typeof setTimeout>
    async function refresh() {
      let wait = 60000
      try {
        const calendar = await bridgeSeason()
        if (!stopped) season = calendar.season
        wait = calendar.wait
      } catch (error) {
        console.warn(error)
        if (!stopped) season ??= 'default'
      }
      if (!stopped) timer = setTimeout(refresh, wait)
    }
    void refresh()
    return () => { stopped = true; clearTimeout(timer) }
  })
  const resolved = $derived.by(() => {
    const office = readOffice()
    return office.display.officeTheme === 'auto' ? season && seasonalOffice(office, season) : office
  })
  return () => resolved
}
