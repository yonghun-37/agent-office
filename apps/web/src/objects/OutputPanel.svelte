<script lang="ts">
  import type { Session } from '../api'
  import type { ReportReference } from '../artifacts/cards'
  import Dashboard from './Dashboard.svelte'
  import Library from './Library.svelte'
  let { mode, sessions, active, shared, password = '', revision, viewReport }: {
    mode: 'dashboard' | 'library' | 'reports'; sessions: Session[]; active: string; shared: boolean
    password?: string; revision?: unknown
    viewReport: (report: ReportReference, part?: string) => void
  } = $props()
  let latest = $state(false)
  const tabId = $props.id()
  function focusTab(event: KeyboardEvent) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    const tabs = Array.from((event.currentTarget as HTMLElement).querySelectorAll('button'))
    const current = tabs.findIndex(tab => tab === document.activeElement)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? 1 : 1 - current
    event.preventDefault()
    tabs[next]?.focus()
  }
</script>

{#if mode === 'dashboard'}
  <div class="tabs" role="tablist" aria-label="회의실 대시보드 보기" tabindex="-1" onkeydown={focusTab}>
    <button role="tab" id={tabId + '-graphs'} aria-controls={tabId} aria-selected={!latest} tabindex={latest ? -1 : 0}
      onclick={() => (latest = false)}>그래프</button>
    <button role="tab" id={tabId + '-latest'} aria-controls={tabId} aria-selected={latest} tabindex={latest ? 0 : -1}
      onclick={() => (latest = true)}>최신 리포트</button>
  </div>
  <div role="tabpanel" id={tabId} aria-labelledby={tabId + (latest ? '-latest' : '-graphs')} tabindex="0">
    {#if latest}
      <Library mode="latest" {shared} {revision} {viewReport} />
    {:else}
      <Dashboard {sessions} {active} {shared} {password} {revision} />
    {/if}
  </div>
{:else}
  <Library mode={mode === 'reports' ? 'reports' : 'all'} {shared} {revision} {viewReport} />
{/if}

<style>
  .tabs { display: flex; gap: 6px; margin-bottom: 14px; }
  button { min-height: 38px; }
  button[aria-selected=true] { border-color: var(--copper); color: var(--copper); }
  @media (pointer: coarse) { button { min-height: 44px; } }
</style>
