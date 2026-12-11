<script lang="ts">
  import { failureMessage, type FailureKind } from '@agent-office/opencode-adapter/failure'
  import FailureDetail from '../FailureDetail.svelte'
  import { onMount } from 'svelte'
  import type { Runtime, Tool } from '../runtime-forms'
  import { api } from '../api'
  import { day, projectLink, replayPath } from './routes'
  type Row = {
    server: string
    tool: string
    agent: string
    equipment: string | null
    calls: number
    failures: number
    failureRate: number
    p50: number | null
    p95: number | null
    lastFailure: { at: number; failure?: FailureKind; detailId?: string; session: string; lot?: string } | null
    trend: number[]
  }
  let { path, password, shared }: { path: string; password: string; shared: boolean } = $props()
  const week = new Date()
  week.setDate(week.getDate() - 6)
  let from = $state(day(week)),
    to = $state(day()),
    group = $state('detail'),
    rows = $state.raw<Row[]>([]),
    error = $state(''),
    loading = $state(true)
  let tools = $state.raw<Tool[]>([]), selectedTool = $state<Tool | null>(null)
  let inventoryError = $state('')
  async function loadTools() {
    inventoryError = ''
    try {
      const runtime = await api<Pick<Runtime, 'tools'>>('settings/runtime')
      tools = runtime.tools
    } catch (e) {
      inventoryError = e instanceof Error ? e.message : '도구 목록을 불러오지 못했습니다.'
    }
  }
  onMount(() => { void loadTools() })
  let filter = $derived(new URL(path, location.origin).searchParams.get('equipment') ?? '')
  const columns = [
    ['tool', '도구'],
    ['equipment', '장비'],
    ['agent', '에이전트'],
    ['calls', '호출'],
    ['failureRate', '실패율'],
    ['p50', 'p50'],
    ['p95', 'p95'],
    ['lastFailure', '최근 실패'],
  ] as const
  type Column = (typeof columns)[number][0]
  let sort = $state<Column>('calls'),
    ascending = $state(false)
  function val(r: Row) {
    return sort === 'lastFailure' ? (r.lastFailure?.at ?? 0) : (r[sort] ?? '')
  }
  let sorted = $derived(
    rows.slice().sort((a, b) => {
      const v = val(a),
        w = val(b)
      return (
        (typeof v === 'number' && typeof w === 'number' ? v - w : String(v).localeCompare(String(w), 'ko')) *
        (ascending ? 1 : -1)
      )
    }),
  )
  $effect(() => {
    let current = true
    rows = []
    error = ''
    loading = true
    if (from && to && from <= to)
      api<{ rows: Row[] }>(
        'stats?' + new URLSearchParams({
          from, to, group, ...(filter && { equipment: filter }),
          ...(selectedTool && { server: selectedTool.server ?? '', tool: selectedTool.tool }),
        }),
      )
        .then((v) => {
          if (current) rows = v.rows
        })
        .catch((e) => {
          if (current) error = e.message
        })
        .finally(() => {
          if (current) loading = false
        })
    else {
      error = '시작일과 종료일을 확인하세요.'
      loading = false
    }
    return () => {
      current = false
    }
  })
  const ms = (v: number | null) => (v == null ? '—' : Math.round(v) + ' ms')
  const points = (trend: number[]) =>
    trend
      .map(
        (v, i) =>
          2 + (56 * i) / Math.max(1, trend.length - 1) + ',' + (20 - (17 * v) / Math.max(1, ...trend)),
      )
      .join(' ')
</script>

<div class="ops-page">
  <div class="ops-controls">
    <label>시작일<input type="date" bind:value={from} /></label><label
      >종료일<input type="date" bind:value={to} /></label
    >
    <label
      >집계 기준<select bind:value={group}
        ><option value="detail">도구 · 장비 · 에이전트</option><option value="tool">도구별</option><option
          value="equipment">장비별</option
        ><option value="agent">에이전트별</option></select
      ></label
    >
    <label>도구 선택<select bind:value={selectedTool}>
      <option value={null}>전체 도구</option>
      {#each tools as tool}
        <option value={tool}>{tool.server ? tool.server + ':' : ''}{tool.tool}{tool.source === 'history' ? ' · 호출 기록' : ''}</option>
      {/each}
    </select></label>
    {#if inventoryError}<span role="alert">{inventoryError} <button onclick={loadTools}>도구 목록 다시 읽기</button></span>{/if}
    {#if filter}<a href={projectLink('/stats')}>{filter} · 필터 해제</a>{/if}
  </div>
  <div class="table-scroll">
    <table>
      <thead
        ><tr
          >{#each columns as [key, label]}<th
              aria-sort={sort === key ? (ascending ? 'ascending' : 'descending') : undefined}
              ><button
                onclick={() => {
                  ascending = sort === key ? !ascending : ['tool', 'agent', 'equipment'].includes(key)
                  sort = key
                }}>{label}{sort === key ? (ascending ? ' ↑' : ' ↓') : ''}</button
              ></th
            >{/each}<th>호출 추이</th></tr
        ></thead
      >
      <tbody
        >{#each sorted as r}<tr
            ><td>{r.server ? r.server + ' · ' : ''}{r.tool || '—'}</td><td>{r.equipment || '—'}</td><td
              >{r.agent || '—'}</td
            ><td>{r.calls}</td><td>{(r.failureRate * 100).toFixed(1)}%</td><td>{ms(r.p50)}</td><td
              >{ms(r.p95)}</td
            ><td
              >{#if r.lastFailure}
                {@const failure = r.lastFailure}
                {@const message = failureMessage(failure.failure ?? 'unknown')}
                <a href={projectLink(replayPath(failure.session, failure.lot, failure.at))}>{message.cause} ↗</a>
                <small>{message.next}</small>
                <small>{new Date(failure.at).toLocaleString('ko-KR')}</small>
                {#if shared && password && failure.detailId}
                  <FailureDetail {password} id={failure.detailId} session={failure.session} />
                {/if}
              {:else}—{/if}</td
            ><td
              ><svg
                viewBox="0 0 60 24"
                width="60"
                height="24"
                role="img"
                aria-label={'호출 추이 ' + r.trend.join(', ')}
                ><polyline fill="none" stroke="currentColor" stroke-width="2" points={points(r.trend)} /></svg
              ></td
            ></tr
          >{/each}</tbody
      >
    </table>
  </div>
  {#if error}<p role="alert">{error}</p>{:else if loading}<p role="status">
      통계를 불러오는 중…
    </p>{:else if !sorted.length}<p>이 기간에 완료된 도구 호출이 없습니다.</p>{/if}
</div>
