<script lang="ts">
  import { tick, untrack } from 'svelte'
  import type { Row } from './records'
  let {
    rows,
    replay = false,
    observing = false,
    selected,
    question,
    questionLabel = '질문',
    draft = $bindable(),
    busy,
    usage,
    limit,
    canCompact,
    pick,
    send,
    compact,
    session,
    notice,
  }: {
    observing?: boolean
    replay?: boolean
    rows: Row[]
    selected: string
    questionLabel?: string
    question: string
    draft: string
    busy: boolean
    usage?: number
    limit?: number
    canCompact: boolean
    pick: (r: Row) => void
    send: () => void
    compact: () => void
    session: string
    notice: string
  } = $props()
  let list: HTMLOListElement
  let frozen = $state.raw<Row[] | null>(null),
    chosen = $state(''),
    lastSession = ''
  let shown = $derived(frozen ?? rows),
    pending = $derived(
      frozen ? rows.filter((r) => !frozen!.some((old) => old.id === r.id && old.what === r.what)).length : 0,
    )
  let active = $derived(
    shown.find((r) => r.id === chosen && (r.actor === selected || r.place === selected))?.id ??
      shown.findLast((r) => r.actor === selected || r.place === selected)?.id,
  )
  $effect(() => {
    if (lastSession !== session) {
      lastSession = session
      frozen = null
      chosen = ''
    }
  })
  $effect(() => {
    rows
    if (!untrack(() => frozen))
      void tick().then(() => {
        if (list && !frozen) list.scrollTop = list.scrollHeight
      })
  })
  function scroll() {
    if (replay) return
    if (list.scrollHeight - list.clientHeight - list.scrollTop > 32) {
      if (!frozen) frozen = rows
    } else frozen = null
  }
  export async function reveal(id: string) {
    frozen = null
    chosen = id
    await tick()
    list?.querySelector('.chosen')?.scrollIntoView({ block: 'nearest' })
  }
  function showNew() {
    frozen = null
    void tick().then(() => (list.scrollTop = list.scrollHeight))
  }
  const fmt = (n: number) => new Intl.NumberFormat('ko-KR', { notation: 'compact' }).format(n)
</script>

<aside class="record" aria-label="조사 기록">
  <div class="question">
    <small>{questionLabel}</small>
    <p>{question || (observing || replay ? '조사 기록' : '무엇을 조사할까요?')}</p>
  </div>
  <ol bind:this={list} onscroll={scroll}>
    {#each shown as r (r.id)}
      <li>
        <button
          class:chosen={active === r.id}
          class="row"
          onclick={() => {
            chosen = r.id
            pick(r)
          }}
          ><time
            >{r.time
              ? new Date(r.time).toLocaleTimeString('ko-KR', {
                  hour: '2-digit',
                  minute: '2-digit',
                  hour12: false,
                })
              : '—'}</time
          ><span
            ><b>{r.who}</b><span>{r.what}</span>{#if r.tool}<small>{r.tool}</small>{/if}</span
          ></button
        >
      </li>
    {/each}
  </ol>
  {#if pending}<button class="new-records" onclick={showNew}>새 기록 {pending}건</button>{/if}
  {#if observing && !replay}<small class="ops-message">이 현장은 관찰 전용입니다.</small
    >{:else if !replay}<div class="compose">
      {#if notice}<small role="status">{notice}</small>{/if}
      <div class="meter">
        <span>컨텍스트</span><span class="track"
          ><i style:width={(usage && limit ? Math.min(100, (100 * usage) / limit) : 0) + '%'}></i></span
        ><span>{usage === undefined ? '—' : fmt(usage)} / {limit ? fmt(limit) : '—'}</span><button
          class="text-button"
          disabled={!canCompact || busy}
          onclick={compact}>대화 요약</button
        >
      </div>
      <form
        onsubmit={(e) => {
          e.preventDefault()
          send()
        }}
      >
        <textarea
          rows="2"
          aria-label="후속 질문"
          placeholder={session ? '이 대화에 이어서 질문하기' : '조사할 내용을 입력하세요'}
          bind:value={draft}
          onkeydown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
              e.preventDefault()
              send()
            }
          }}
        ></textarea>
        <button class="primary" disabled={busy || !draft.trim()}>보내기</button>
      </form>
    </div>{/if}
</aside>
