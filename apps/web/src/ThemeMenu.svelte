<script lang="ts">
  import { themeLabels, type Office } from '@agent-office/world/scene'
  import { request } from './api'

  let {
    office,
    password,
    guard,
    applied,
  }: {
    office: Office
    password: string
    guard: (fn: () => void) => void
    applied: (next: Office) => void
  } = $props()

  type Theme = keyof typeof themeLabels
  type Light = Office['display']['lighting']['mode']
  const themes: { id: Theme; swatch: string[] }[] = [
    { id: 'auto', swatch: ['#c9d7c0', '#e9d6a8', '#e3b48a', '#c9d6e4'] },
    { id: 'default', swatch: ['#dfe6ea', '#c9d2d8'] },
    { id: 'spring', swatch: ['#f3d3dc', '#cfe3bf'] },
    { id: 'summer', swatch: ['#bfe0ec', '#e7f0c8'] },
    { id: 'autumn', swatch: ['#e7b37c', '#c8784a'] },
    { id: 'winter', swatch: ['#2f5d48', '#b8312f', '#f1e6c8'] },
  ]
  const lights: { id: Light; label: string; sky: string }[] = [
    { id: 'auto', label: '자동 · 현지 시각', sky: 'linear-gradient(90deg,#f4c98d,#9cc8ea 45%,#1d2a4a)' },
    { id: 'day', label: '낮', sky: 'linear-gradient(#8ec5ec,#d9eefa)' },
    { id: 'sunset', label: '노을', sky: 'linear-gradient(#f08a5d,#f6c97f)' },
    { id: 'night', label: '밤', sky: 'linear-gradient(#0e1630,#26355e)' },
    { id: 'dawn', label: '새벽', sky: 'linear-gradient(#6d7fb0,#f2c6b4)' },
  ]

  let busy = $state(false),
    fault = $state(''),
    notice = $state('')
  let theme = $derived((office.display.officeTheme ?? 'default') as Theme)
  let lighting = $derived(office.display.lighting)

  function change(edit: (display: Office['display']) => void) {
    guard(() => void save(edit))
  }
  async function save(edit: (display: Office['display']) => void) {
    if (busy) return
    busy = true
    fault = ''
    notice = ''
    try {
      const current = await request('office')
      const next = (await current.json()) as Office
      edit(next.display)
      if (next.display.lighting.mode === 'auto' && next.display.lighting.sunrise >= next.display.lighting.sunset)
        throw new Error('일몰 시각은 일출 시각보다 늦어야 합니다.')
      const res = await request('office', 'PUT', next, password, current.headers.get('etag') ?? undefined)
      applied((await res.json()) as Office)
      notice = '적용했습니다.'
    } catch (e) {
      fault = (e as Error).message
    } finally {
      busy = false
    }
  }
  function hour(key: 'sunrise' | 'sunset', value: string) {
    const n = Number(value)
    if (Number.isInteger(n) && n >= 0 && n <= 23) change((d) => (d.lighting[key] = n))
  }
</script>

<section class="theme-menu" aria-label="사무실 테마" aria-busy={busy}>
  <h2>테마</h2>
  <div class="cards" role="group" aria-label="계절 테마">
    {#each themes as t}
      <button
        type="button"
        value={t.id}
        aria-pressed={theme === t.id}
        class:chosen={theme === t.id}
        disabled={busy}
        onclick={() => change((d) => (d.officeTheme = t.id))}
      >
        <span class="swatch">{#each t.swatch as c}<i style:background={c}></i>{/each}</span>
        {themeLabels[t.id]}
      </button>
    {/each}
  </div>

  <h2>시간대</h2>
  <div class="cards" role="group" aria-label="시간대">
    {#each lights as l}
      <button
        type="button"
        value={l.id}
        aria-pressed={lighting.mode === l.id}
        class:chosen={lighting.mode === l.id}
        disabled={busy}
        onclick={() => change((d) => (d.lighting.mode = l.id))}
      >
        <span class="sky" style:background={l.sky}></span>
        {l.label}
      </button>
    {/each}
  </div>
  {#if lighting.mode === 'auto'}
    <div class="hours">
      <label>일출 시각<input type="number" min="0" max="23" value={lighting.sunrise} disabled={busy}
          onchange={(e) => hour('sunrise', e.currentTarget.value)} /></label>
      <label>일몰 시각<input type="number" min="0" max="23" value={lighting.sunset} disabled={busy}
          onchange={(e) => hour('sunset', e.currentTarget.value)} /></label>
    </div>
  {/if}

  <h2>꾸미기</h2>
  <label class="switch-line"><strong>자동 장식</strong>
    <input type="checkbox" role="switch" checked={office.display.autoDecor ?? true} disabled={busy}
      onclick={(e) => { const v = e.currentTarget.checked; e.preventDefault(); change((d) => (d.autoDecor = v)) }} />
  </label>
  <label class="switch-line"><strong>테마 의상</strong>
    <input type="checkbox" role="switch" checked={office.display.themeOutfits ?? true} disabled={busy}
      onclick={(e) => { const v = e.currentTarget.checked; e.preventDefault(); change((d) => (d.themeOutfits = v)) }} />
  </label>
  <label class="switch-line"><strong>마스코트 인형</strong>
    <input type="checkbox" role="switch" checked={office.display.mascotDolls ?? true} disabled={busy}
      onclick={(e) => { const v = e.currentTarget.checked; e.preventDefault(); change((d) => (d.mascotDolls = v)) }} />
  </label>
  {#if !password}<p class="hint">바꾸려면 관리자 비밀번호가 필요합니다.</p>{/if}
  {#if fault}<p role="alert">{fault}</p>{/if}{#if notice}<p role="status">{notice}</p>{/if}
</section>

<style>
  .theme-menu { padding: 16px; overflow: auto; display: flex; flex-direction: column; gap: 10px; min-height: 0; }
  h2 { font-size: 14px; margin: 8px 0 0; }
  .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(112px, 1fr)); gap: 8px; }
  .cards button { display: flex; flex-direction: column; align-items: stretch; gap: 6px; padding: 8px;
    border: 1px solid var(--line); border-radius: 10px; background: var(--paper); text-align: left; font-size: 13px; }
  .cards button.chosen { border-color: var(--accent, #155d91); box-shadow: 0 0 0 2px var(--accent, #155d91) inset; }
  .swatch { display: flex; height: 28px; border-radius: 6px; overflow: hidden; }
  .swatch i { flex: 1; }
  .sky { height: 28px; border-radius: 6px; }
  .hours { display: flex; gap: 12px; }
  .hours input { width: 64px; margin-left: 6px; }
  .switch-line { display: flex; justify-content: space-between; align-items: center; }
  .hint { color: var(--soft); font-size: 13px; }
</style>
