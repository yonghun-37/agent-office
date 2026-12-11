<script lang="ts">
  import { failureMessage, type FailureKind } from '@agent-office/opencode-adapter/failure'
  import FailureDetail from '../FailureDetail.svelte'
  import { api } from '../api'
  import { day, apiUrl, projectLink, replayPath } from './routes'
  type EventRow = { session: string; lot?: string; at: number; text?: string }
  type FailureRow = Omit<EventRow, 'text'> & { status: string; failure?: FailureKind; detailId?: string }
  type Investigation = { session: string; lot?: string; started: number; ended: number; durationMs?: number }
  type Report = {
    date: string
    period: string
    questions: EventRow[]
    lots: Investigation[]
    agents: { agent: string; steps: number; calls: number; sessions: string[] }[]
    artifacts?: { session: string; artifacts: { name: string; type: string; member?: string; created?: number }[] }[]
    conclusions: EventRow[]
    failures: FailureRow[]
    longest: Investigation[]
  }
  let { path, password }: { path: string; password: string } = $props()
  let date = $state(day()),
    period = $state('day'),
    data = $state.raw<Report>(),
    error = $state('')
  let session = $derived(new URL(path, location.origin).searchParams.get('session'))
  let query = $derived(new URLSearchParams(session ? { session } : { date, period }).toString())
  $effect(() => {
    const params = new URL(path, location.origin).searchParams
    date = params.get('date') ?? day()
    period = params.get('period') === 'week' ? 'week' : 'day'
  })
  $effect(() => {
    let current = true
    data = undefined
    error = ''
    if (date)
      api<Report>('reports?' + query)
        .then((v) => {
          if (current) data = v
        })
        .catch((e) => {
          if (current) error = e.message
        })
    return () => {
      current = false
    }
  })
  const time = (ms: number) =>
    new Date(ms).toLocaleString('ko-KR', {
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
  const link = (r: { session: string; lot?: string; at?: number }) =>
    projectLink(replayPath(r.session, r.lot, r.at))
  const duration = (ms: number) =>
    ms >= 60000 ? Math.round(ms / 6000) / 10 + '분' : Math.round(ms / 100) / 10 + '초'
</script>

<div class="ops-page">
  <div class="ops-controls">
    {#if session}<strong>대화 리포트 · {data?.questions[0]?.text || '조사 기록'}</strong>{:else}
    <label>기준 날짜<input type="date" bind:value={date} /></label>
    <label
      >집계 기간<select bind:value={period}
        ><option value="day">일간</option><option value="week">주간</option></select
      ></label
    >
    {/if}
    <a
      class="ops-action"
      href={apiUrl('reports?' + query + '&format=markdown')}
      download={'report-' + date + '.md'}>Markdown 내보내기</a
    >
    <button onclick={() => window.print()}>인쇄</button>
  </div>
  {#if error}<p role="alert">{error}</p>{:else if data}
    <p class="print-period">{data.date} · {session ? '대화 리포트' : period === 'week' ? '주간 리포트' : '일일 리포트'}</p>
    <div class="ops-counts">
      {#each [['질문', data.questions.length], ['조사 LOT', new Set(data.lots.map((r) => r.lot)).size], ['참여 에이전트', data.agents.length], ['실패 · 중단', data.failures.length]] as [label, count]}<div
        >
          <small>{label}</small><b>{count}</b>
        </div>{/each}
    </div>
    {#each [{ title: '질문', entries: data.questions }, { title: '조사 결론', entries: data.conclusions }] as section}
      <section>
        <h2>{section.title}</h2>
        {#each section.entries as r}
          <a class="report-line" href={link(r)}>
            <time>{time(r.at)}</time><span>{r.text || '내용 비공개'}</span><small>다시 보기 ↗</small>
          </a>
        {:else}<p>기록이 없습니다.</p>{/each}
      </section>
    {/each}
    <section>
      <h2>실패 · 중단</h2>
      {#each data.failures as r}
        {@const message = failureMessage(r.failure ?? (r.status === 'cancelled' ? 'cancelled' : 'unknown'))}
        <div class="report-line">
          <time>{time(r.at)}</time>
          <div class="failure-copy">
            <strong>{message.cause}</strong>
            <small>{message.next}</small>
            {#if password && r.detailId}
              <FailureDetail {password} id={r.detailId} session={r.session} />
            {/if}
          </div>
          <a href={link(r)}>다시 보기 ↗</a>
        </div>
      {:else}<p>기록이 없습니다.</p>{/each}
    </section>
    {#if data.artifacts?.length}
      <section>
        <h2>산출물</h2>
        {#each data.artifacts as group}
          <h3>{data.questions.find(q => q.session === group.session)?.text || group.session}</h3>
          {#each group.artifacts as file}
            <a class="report-line" href={link({session: group.session, at: file.created})}>
              <strong>{file.name}</strong><span>{file.member || file.type}</span><small>다시 보기 ↗</small>
            </a>
          {/each}
        {/each}
      </section>
    {/if}
    <section>
      <h2>조사한 LOT</h2>
      {#each data.lots as r}<a class="report-line" href={link(r)}
          ><time>{time(r.started)}</time><span>{r.lot}</span><small>다시 보기 ↗</small></a
        >{:else}<p>기록이 없습니다.</p>{/each}
    </section>
    <section>
      <h2>에이전트별 작업량</h2>
      {#each data.agents as r}<div class="report-line">
          <strong>{r.agent}</strong><span>{r.steps}단계 · 도구 {r.calls}회</span><span
            >{#each r.sessions as session, i}<a href={link({ session })}>조사 {i + 1} ↗</a>
            {/each}</span
          >
        </div>{:else}<p>기록이 없습니다.</p>{/each}
    </section>
    <section>
      <h2>오래 걸린 조사</h2>
      {#each data.longest as r}<a class="report-line" href={link(r)}
          ><time>{time(r.started)}</time><span
            >{r.lot || data.questions.find((q) => q.session === r.session)?.text || '조사 기록'}</span
          ><b>{duration(r.durationMs ?? r.ended - r.started)}</b></a
        >{:else}<p>기록이 없습니다.</p>{/each}
    </section>
  {:else}<p role="status">리포트를 불러오는 중…</p>{/if}
</div>

<style>
  .failure-copy { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .failure-copy > small { display: block; }
</style>
