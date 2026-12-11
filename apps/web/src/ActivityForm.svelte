<script lang="ts">
  import { onMount } from 'svelte'
  import {
    motionCardAvailable, motionPreviewActor, motionCards, motionMapping, serverMotionMapping, setMotionCard,
    suggestMotionCard, type MotionCardId, type Office,
  } from '@agent-office/world/scene'
  import { api } from './api'
  import { mcpStatusLabel, type Runtime, type Tool } from './runtime-forms'
  import { projectLink } from './operations/routes'
  import ActivityAdvanced from './ActivityAdvanced.svelte'
  import MotionIllustration from './MotionIllustration.svelte'

  let { draft, writable, onpreview }: {
    draft: Office
    writable: boolean
    onpreview: (card: MotionCardId) => void
  } = $props()

  type Inventory = Pick<Runtime, 'tools' | 'mcp' | 'registry'>
  type Mapping = ReturnType<typeof motionMapping>
  type ToolRow = { tool: Tool; key: string; mapping: Mapping; suggestion: MotionCardId | null }
  let inventory = $state.raw<Inventory | null>(null)
  let loadError = $state(''), loading = $state(false)
  let openServer = $state<string | null | undefined>(undefined)
  let inboxOpen = $state(false)
  let advancedOpen = $state(false)
  let notice = $state('')
  const labels = new Map(motionCards.map(card => [card.id, card.label]))

  const tools = $derived.by(() => {
    return (inventory?.tools ?? [])
      .map(tool => ({ tool, key: tool.server ? tool.server + ':' + tool.tool : tool.tool }))
      .sort((a, b) => a.key.localeCompare(b.key))
  })
  const rows = $derived(tools.map(({ tool, key }) => {
    const mapping = motionMapping(draft, tool)
    const suggestion = tool.server !== null && mapping.source === 'unassigned' ? suggestMotionCard(tool) : null
    return { tool, key, mapping, suggestion }
  }))
  const groups = $derived.by(() => {
    const toolsByServer = new Map<string | null, ToolRow[]>()
    for (const entry of inventory?.mcp ?? []) toolsByServer.set(entry.name, [])
    for (const row of rows) {
      const name = row.tool.server
      if (!toolsByServer.has(name)) toolsByServer.set(name, [])
      toolsByServer.get(name)!.push(row)
    }
    return [...toolsByServer].sort(([a], [b]) => a === null ? 1 : b === null ? -1 : a.localeCompare(b))
  })
  const inbox = $derived(rows.filter(row => row.tool.server !== null && row.mapping.source === 'unassigned'))
  const suggestions = $derived(inbox.filter(row => row.suggestion))
  const available = $derived(new Map(motionCards.map(card => [card.id, motionCardAvailable(draft, card.id, motionPreviewActor(draft, card.id))])))

  async function load() {
    if (loading) return
    loading = true
    loadError = ''
    try {
      inventory = await api<Inventory>('settings/runtime')
    } catch (error) {
      loadError = (error as Error).message
    } finally {
      loading = false
    }
  }
  onMount(() => { void load() })

  function label(mapping: Mapping) {
    if (mapping.source === 'legacy' && mapping.rule)
      return mapping.rule.label ?? draft.activities[mapping.rule.activity]?.label ?? mapping.rule.activity
    return mapping.card ? labels.get(mapping.card) : undefined
  }
  function assign(target: { server: string | null; tool?: string }, value: string) {
    setMotionCard(draft, target, (value || null) as MotionCardId | null)
    notice = ''
  }
  function toggleServer(server: string | null) {
    openServer = openServer === server ? undefined : server
    inboxOpen = false
    if (openServer !== undefined && !rows.some(row => row.tool.server === server)) void load()
  }
  function toggleInbox() {
    inboxOpen = !inboxOpen
    openServer = undefined
  }
  function applySuggestions() {
    const pending = suggestions
    for (const row of pending) if (row.suggestion) setMotionCard(draft, row.tool, row.suggestion)
    notice = pending.length + '개 도구에 추천 모션을 지정했습니다. 변경 저장을 누르면 적용됩니다.'
  }
</script>

{#snippet options(inherited?: MotionCardId | null)}
  {#each motionCards as card}
    {#if card.id !== inherited}<option value={card.id}>{card.label}</option>{/if}
  {/each}
{/snippet}

{#snippet toolRow(row: ToolRow, inInbox: boolean)}
  {@const { tool, mapping, suggestion } = row}
  {@const inherited = tool.server ? serverMotionMapping(draft, tool.server) : null}
  {@const selected = mapping.source === 'override' ? mapping.card ?? '' : ''}
  {@const legacySource = inherited?.rule && inherited.rule === mapping.rule ? '기존 서버 규칙 상속' : '기존 규칙'}
  <div class="tool-row">
    <div class="tool-name">
      <code>{inInbox || !tool.server ? row.key : row.key.slice(tool.server.length + 1)}</code>
      {#if tool.source === 'history'}<small>호출 기록에서만 확인됨</small>{/if}
      {#if mapping.source === 'server'}
        <small>서버 기본 상속 · {label(mapping)}</small>
      {:else if mapping.source === 'legacy'}
        <small>{legacySource} · {label(mapping)}</small>
      {:else if mapping.source === 'override'}
        <small>도구별 지정</small>
      {:else if suggestion}
        <button class="suggestion" type="button" disabled={!writable} onclick={() => assign(tool, suggestion)}
          aria-label={row.key + ' 추천 적용 · ' + labels.get(suggestion)}>
          <span>추천</span> {labels.get(suggestion)}
        </button>
      {:else}
        <small>미지정 · 자기 자리에서 작업</small>
      {/if}
    </div>
    <select aria-label={row.key + ' 모션'} disabled={!writable} value={selected}
      onchange={e => assign(tool, e.currentTarget.value)}>
      <option value="">
        {mapping.source === 'legacy' ? legacySource + ' · ' + label(mapping)
        : inherited && label(inherited) ? '서버 기본 · ' + label(inherited)
        : mapping.source === 'override' ? '개별 지정 해제' : '미지정'}
      </option>
      {@render options(inherited?.source === 'server' && selected !== inherited.card ? inherited.card : null)}
    </select>
  </div>
{/snippet}

<section class="form-card" aria-labelledby="server-tool-heading">
  <header>
    <div class="card-title">
      <h2 id="server-tool-heading">서버와 도구</h2>
      {#if inventory}<button type="button" disabled={loading} onclick={load}>{loading ? '불러오는 중…' : '목록 새로고침'}</button>{/if}
    </div>
    <p>서버의 기본 모션을 선택하세요. 서버를 펼치면 도구마다 다른 모션을 지정할 수 있습니다.</p>
  </header>
  {#if loadError}
    <p role="alert">{loadError}</p><button class="fit" type="button" onclick={load}>다시 불러오기</button>
  {:else if !inventory}
    <p role="status">도구 목록을 불러오는 중…</p>
  {:else}
    {#if groups.length}
      <div class="server-list">
        {#each groups as [server, tools] (server)}
          {@const name = server ?? 'OpenCode 내장'}
          {@const status = inventory.mcp.find(entry => entry.name === server)?.status}
          {@const mapping = server !== null ? serverMotionMapping(draft, server) : null}
          <div class="server-row">
            <button type="button" class="disclosure" aria-label={name + ' 도구 목록'}
              aria-expanded={openServer === server} onclick={() => toggleServer(server)}>
              <span class="chevron" class:expanded={openServer === server} aria-hidden="true"></span>
              <span><strong>{name}</strong><small>{server ? mcpStatusLabel(status) + ' · ' : ''}도구 {tools.length}개</small></span>
            </button>
            {#if mapping}
              <label class="server-select">서버 기본 모션
                <select aria-label={name + ' 서버 기본 모션'} disabled={!writable}
                  value={mapping.source === 'server' ? mapping.card ?? '' : ''}
                  onchange={e => assign({ server }, e.currentTarget.value)}>
                  <option value="">{mapping.source === 'legacy' ? '기존 규칙 · ' + label(mapping) : '미지정'}</option>
                  {@render options()}
                </select>
              </label>
            {/if}
          </div>
          {#if openServer === server}
            <div class="tool-list" role="group" aria-label={name + ' 도구'}>
              {#each tools as row (row.tool)}
                {@render toolRow(row, false)}
              {:else}
                {#if status === 'connected' && inventory.registry}<p>연결됐지만 공개된 도구가 없습니다.</p>
                {:else}<p>현재 확인된 도구가 없습니다.</p>{/if}
              {/each}
            </div>
          {/if}
        {/each}
      </div>
    {:else}
      <p>등록된 서버나 도구가 없습니다. <a href={projectLink('/settings/mcp')}>MCP 서버 설정</a></p>
    {/if}
    {#if !inventory.registry}
      <p>OpenCode의 현재 도구 목록을 확인할 수 없습니다.</p>
    {/if}
    <div class="inbox">
      <div class="inbox-head">
        <button class="disclosure" type="button" aria-expanded={inboxOpen} onclick={toggleInbox}>
          <span class="chevron" class:expanded={inboxOpen} aria-hidden="true"></span>
          <strong>미지정 MCP 도구</strong><span class="count">{inbox.length}</span>
        </button>
        <button type="button" disabled={!writable || !suggestions.length} onclick={applySuggestions}>추천 모두 적용</button>
      </div>
      {#if inboxOpen}
        <div class="tool-list" role="group" aria-label="미지정 MCP 도구">
          {#each inbox as row (row.tool)}
            {@render toolRow(row, true)}
          {:else}
            <p>미지정 MCP 도구가 없습니다.</p>
          {/each}
        </div>
      {/if}
    </div>
    {#if notice}<p role="status">{notice}</p>{/if}
  {/if}
</section>

<section class="form-card" aria-labelledby="motion-heading">
  <h2 id="motion-heading">모션 카드</h2>
  <div class="card-library">
    {#each motionCards as card}
      <article class="motion-card">
        <div class="card-face">
          <MotionIllustration card={card.id} />
          <div>
            <h3>{card.label}</h3>
            <p>{card.place}{card.id === 'desk' ? ' · 기본 모션' : ''}</p>
          </div>
        </div>
        {#if !available.get(card.id) && card.id !== 'desk'}
          <p class="missing">장소 없음 → 자기 자리에서 작업<br/><a href={projectLink('/settings/space')}>공간 꾸미기</a></p>
        {/if}
        <button class="preview" type="button" aria-label={card.label + ' 미리보기'} onclick={() => onpreview(card.id)}>
          <span aria-hidden="true">▷</span> 미리보기
        </button>
      </article>
    {/each}
  </div>
</section>
<details class="advanced" bind:open={advancedOpen}>
  <summary>고급</summary>
  {#if advancedOpen}<div class="form-stack"><ActivityAdvanced {draft} {writable}/></div>{/if}
</details>

<style>
  header p { margin-top: 4px; }
  .server-list { border-block: 1px solid var(--line); }
  .server-row, .tool-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(138px, .68fr); align-items: center; gap: 12px; }
  .server-row { padding: 9px 0; }
  .server-row ~ .server-row, .tool-row + .tool-row { border-top: 1px solid var(--line); }
  .server-select { color: var(--soft); font-size: 12px; }
  select { color: var(--ink); font-size: 14px; min-width: 0; }
  .disclosure { display: flex; gap: 10px; align-items: center; text-align: left; min-width: 0; border: 0; background: transparent; padding: 6px 8px; min-height: 44px; }
  .disclosure > span, .tool-name { min-width: 0; overflow-wrap: anywhere; }
  .chevron { display: inline-block; width: 8px; height: 8px; flex: none; border: solid currentColor; border-width: 0 1.5px 1.5px 0; transform: rotate(-45deg); }
  .chevron.expanded { transform: rotate(45deg); }
  .disclosure small, .tool-name small { display: block; color: var(--soft); font-size: 12px; }
  .tool-list { padding: 4px 12px; background: var(--ground); border-block: 1px solid var(--line); }
  .tool-list > p { padding: 8px 0; }
  .tool-row { padding-block: 8px; }
  .tool-name { display: grid; gap: 3px; align-content: center; }
  .tool-name code { color: var(--ink); font-size: 13px; }
  .suggestion { width: fit-content; color: var(--ink); background: var(--paper); padding: 2px 7px; min-height: 30px; font-size: 12px; }
  .suggestion span, .count { color: var(--soft); }
  .suggestion span { font-weight: 600; margin-right: 3px; }
  .inbox-head { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; }
  .count { font-variant-numeric: tabular-nums; }
  .card-library { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 225px), 1fr)); gap: 10px; }
  .motion-card { display: flex; flex-direction: column; align-items: stretch; gap: 8px; padding: 12px; border: 1px solid var(--line); border-radius: 6px; }
  .card-face { display: flex; gap: 8px; align-items: center; }
  .card-face :global(svg) { flex: none; width: 52px; }
  h3 { margin: 0 0 3px; font-size: 14px; line-height: 1.4; }
  .motion-card p { font-size: 12px; word-break: keep-all; }
  .preview { align-self: flex-start; margin-top: auto; }
  .preview span { margin-right: 3px; }
  .advanced { background: var(--paper); border: 1px solid var(--line); border-radius: 8px; min-width: 0; }
  .advanced summary { padding: 14px 20px; cursor: pointer; font-weight: 600; }
  .advanced .form-stack { padding: 0 12px 12px; }
  a { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
  @media (max-width: 560px) {
    .server-row, .tool-row { grid-template-columns: 1fr; gap: 3px; }
    .server-select { margin-inline-start: 24px; }
    .tool-row select, .server-row select, .preview, .suggestion, .inbox-head button { min-height: 44px; }
  }
</style>
