<script lang="ts">
  import { onMount, tick, untrack } from 'svelte'
  import { loadAvatarCatalog, type AvatarCatalog } from '@agent-office/scene/avatar'
  import type { Row } from './records'
  import ChatWork from './ChatWork.svelte'
  import ChatAnswer from './ChatAnswer.svelte'
  import './chat.css'
  let {
    rows,
    replay = false,
    observing = false,
    selected,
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
    question?: string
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
  let active = $derived(shown.find((r) => r.id === chosen && matches(r))?.id ?? shown.findLast(matches)?.id)
  function matches(r: Row) {
    return (
      !!selected &&
      (r.actor === selected || r.place === selected || r.calls?.some((c) => c.place === selected))
    )
  }
  function select(r: Row) {
    chosen = r.id
    pick(r)
  }
  const clock = new Intl.DateTimeFormat('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false })
  const minute = (r: Row) => Math.floor(r.time / 60000)
  const isAgent = (r: Row) =>
    (r.kind === 'reply' || r.kind === 'work' || r.kind === 'activity') && r.actor !== 'user'
  let catalog = $state.raw<AvatarCatalog>()
  onMount(() => {
    void loadAvatarCatalog()
      .then((value) => (catalog = value))
      .catch(() => {})
  })
  function dot(r: Row) {
    return r.color ?? catalog?.presets[r.preset ?? 'generic']?.colors.topAccent ?? 'var(--soft)'
  }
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
  $effect(() => {
    if (!selected) return
    untrack(() => {
      if (!active && rows.some(matches)) frozen = null
      void tick().then(() => list?.querySelector('.chosen')?.scrollIntoView({ block: 'nearest' }))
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
  <ol class="chat-thread" aria-label="대화 내역" bind:this={list} onscroll={scroll}>
    {#each shown as r, i (r.id)}
      {@const prev = shown[i - 1]}
      {@const showTime = !!r.time && (!prev || minute(prev) !== minute(r))}
      {@const showName = isAgent(r) && (!prev || showTime || !isAgent(prev) || prev.actor !== r.actor)}
      <li
        class="chat-entry"
        data-kind={r.kind}
        data-actor={r.actor}
        class:continuation={isAgent(r) && !showName}
      >
        {#if showTime}<time class="minute" datetime={new Date(r.time).toISOString()}
            >{clock.format(r.time)}</time
          >{/if}
        {#if showName}<span class="chat-author"><i style:background-color={dot(r)}></i>{r.who}</span>{/if}
        {#if r.kind === 'question'}
          <div class="chat-question" role="group" aria-label={'사용자 ' + questionLabel}>{r.what}</div>
        {:else if r.kind === 'reply'}
          <!-- Keyboard selection uses the native button. Clicking or copying Markdown also works. -->
          <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
          <div
            class="chat-reply row"
            class:chosen={active === r.id}
            onclick={(e) => {
              if (!(e.target as Element).closest('a, .more') && !window.getSelection()?.toString()) select(r)
            }}
          >
            <button
              class="select-reply"
              aria-label={r.who + ' 답변 선택'}
              onclick={(e) => {
                e.stopPropagation()
                select(r)
              }}
            ></button>
            <ChatAnswer text={r.what} />
          </div>
        {:else if r.kind === 'work'}
          <ChatWork row={r} chosen={active === r.id} {select} />
        {:else}
          <button class="event-chip row" class:chosen={active === r.id} onclick={() => select(r)}>
            {#if r.kind === 'error'}<b>!</b>{/if}{r.what}
          </button>
        {/if}
      </li>
    {/each}
  </ol>
  {#if !shown.length && !replay}<p class="chat-empty">
      {observing ? '아직 기록된 활동이 없습니다.' : '무엇을 조사할까요?'}
    </p>{/if}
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
