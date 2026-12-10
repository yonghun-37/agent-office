<script lang="ts">
  import { onMount } from 'svelte'
  import { compileRule, toolKey, previewTool, type Tool, type Office } from '@agent-office/world/scene'
  import { api } from './api'
  import { memberName, nativeMembers } from './part-roster'
  import { ruleError, placeChoices, selectorError } from './office-settings'
  let { draft, writable }: { draft: Office; writable: boolean } = $props()
  let tools = $state.raw<Tool[]>([]),
    registry = $state(false),
    members = $state<string[]>([]),
    loadError = $state(''),
    query = $state(''),
    description = $state(''),
    agent = $state('')
  let activity = $state('terminal')
  const choices = $derived(placeChoices(draft))
  let unmapped = $derived(
    tools.filter(
      (t) => !draft.rules.some((r) => compileRule(r.match)(toolKey(t.server, t.tool), t.description)),
    ),
  )
  let example = $derived(tools.find((t) => toolKey(t.server, t.tool) === query))
  let full = $derived(query.split(':'))
  let tool = $derived(
    example ?? { server: full.length > 1 ? full[0] : null, tool: full.at(-1)!, description },
  )
  let sample = $derived(
    query.trim() ? previewTool(draft, tool, agent.replace(/^agent\//, '') || undefined) : null,
  )
  onMount(() => {
    nativeMembers().then(ids => (members = ids)).catch(e => (loadError = e.message))
    api<{ tools: Tool[]; registry: boolean }>('settings/runtime')
      .then((data) => {
        tools = data.tools
        registry = data.registry
        const first = tools.find((t) => t.server) ?? tools[0]
        if (first && !query) query = toolKey(first.server, first.tool)
      })
      .catch((e) => (loadError = e.message))
    if (!draft.activities[activity]) activity = Object.keys(draft.activities)[0]
  })
  function move(i: number, delta: number) {
    const rules = draft.rules.slice(),
      [r] = rules.splice(i, 1)
    rules.splice(i + delta, 0, r)
    draft.rules = rules
  }
</script>

<section class="form-card">
  <h2>이 도구가 실행되면</h2>
  <div class="field-grid">
    <label>도구<input list="known-tools" bind:value={query} placeholder="서버:도구" /></label>
    <label
      >호출 에이전트<select bind:value={agent}
        ><option value="">기본 담당자</option
        >{#each members as id}<option value={id}
            >{memberName(draft, id)}</option
          >{/each}</select
      ></label
    >
    {#if !example}<label>도구 설명<input bind:value={description} /></label>{/if}
  </div>
  <datalist id="known-tools"
    >{#each tools as t}<option value={toolKey(t.server, t.tool)}></option>{/each}</datalist
  >
  {#if sample}<output class="route-preview"
      ><b>{sample.actor ? memberName(draft, sample.actor) : '담당자 없음'}</b> → {draft.activities[sample.activity]
        .label} → <b>{draft.world.items[sample.place ?? '']?.label ?? '배정 가능한 장소 없음'}</b></output
    >{/if}
</section>
<section class="form-card">
  <div class="card-title">
    <h2>도구와 활동</h2>
    <button
      type="button"
      disabled={!writable}
      onclick={() => draft.rules.push({ match: '', activity: 'other' })}>규칙 추가</button
    >
  </div>
  <p>위에서 처음 일치하는 규칙을 적용합니다. 도구 이름, server:*, keyword:검색어를 사용할 수 있습니다.</p>
  {#each draft.rules as r, i}
    <div class="mapping-row">
      <label
        >규칙 {i + 1}<input
          required
          bind:value={r.match}
          disabled={!writable}
          aria-invalid={!!ruleError(r.match)}
        /></label
      >
      <label
        >활동<select bind:value={r.activity} disabled={!writable}
          >{#each Object.entries(draft.activities) as [id, a]}<option value={id}>{a.label}</option
            >{/each}</select
        ></label
      >
      <div class="inline-actions">
        <button
          type="button"
          aria-label={`규칙 ${i + 1} 위로`}
          disabled={!writable || i === 0}
          onclick={() => move(i, -1)}>↑</button
        ><button
          type="button"
          aria-label={`규칙 ${i + 1} 아래로`}
          disabled={!writable || i === draft.rules.length - 1}
          onclick={() => move(i, 1)}>↓</button
        ><button type="button" disabled={!writable} onclick={() => draft.rules.splice(i, 1)}>삭제</button>
      </div>
      {#if ruleError(r.match)}<small class="field-error">{ruleError(r.match)}</small>{/if}
    </div>
  {/each}
</section>
<section class="form-card">
  <h2>활동별 장소</h2>
  <label
    >편집할 활동<select aria-label="편집할 활동" bind:value={activity}
      >{#each Object.entries(draft.activities) as [id, a]}<option value={id}>{a.label}</option>{/each}</select
    ></label
  >
  {#if draft.activities[activity]}
    <div class="field-grid">
      <label
        >담당자<select
          aria-label="담당자"
          disabled={!writable}
          value={draft.activities[activity].owner ?? ''}
          onchange={(e) => {
            if (e.currentTarget.value) draft.activities[activity].owner = e.currentTarget.value
            else delete draft.activities[activity].owner
          }}
          ><option value="">도구를 호출한 에이전트</option
          >{#each members as id}<option value={id}>{memberName(draft, id)}</option
            >{/each}</select
        ></label
      >
      <label
        >구역<select disabled={!writable} bind:value={draft.activities[activity].zone}
          ><option value="office">사무실</option><option value="cleanroom">팹</option></select
        ></label
      >
    </div>
    <label
      >주 작업 장소<input
        list="place-choices"
        disabled={!writable}
        value={draft.activities[activity].main ?? ''}
        oninput={(e) => {
          if (e.currentTarget.value) draft.activities[activity].main = e.currentTarget.value
          else delete draft.activities[activity].main
        }}
        aria-invalid={!!draft.activities[activity].main &&
          !!selectorError(draft, draft.activities[activity].main!)}
        placeholder="후보 중 선택"
      /></label
    >
    {#if draft.activities[activity].main && selectorError(draft, draft.activities[activity].main!)}<small
        class="field-error">{selectorError(draft, draft.activities[activity].main!)}</small
      >{/if}
    {#each draft.activities[activity].places as place, i}
      <div class="mapping-row">
        <label
          >장소 {i + 1}<input
            list="place-choices"
            required
            disabled={!writable}
            aria-invalid={!!selectorError(draft, place)}
            bind:value={draft.activities[activity].places[i]}
          /></label
        >
        <button
          type="button"
          disabled={!writable}
          onclick={() => draft.activities[activity].places.splice(i, 1)}>제거</button
        >
        {#if selectorError(draft, place)}<small class="field-error">{selectorError(draft, place)}</small>{/if}
      </div>
    {/each}
    <button
      type="button"
      class="fit"
      disabled={!writable}
      onclick={() => draft.activities[activity].places.push('')}>장소 추가</button
    >
    <datalist id="place-choices"
      >{#each choices as id}<option value={id}>{draft.world.items[id]?.label ?? id}</option>{/each}</datalist
    >
  {/if}
</section>
<section class="form-card">
  <h2>연결되지 않은 도구 · {unmapped.length}</h2>
  {#if loadError}<p role="alert">{loadError}</p>{:else if !registry}<p>
      전체 도구 목록을 보려면 opencode의 Agent Office 플러그인을 연결하세요.
    </p>{:else if !unmapped.length}<p>모든 도구에 활동이 연결되어 있습니다.</p>{/if}
  {#each unmapped as t}<div class="card-title">
      <code>{toolKey(t.server, t.tool)}</code><button
        type="button"
        disabled={!writable}
        onclick={() => draft.rules.push({ match: toolKey(t.server, t.tool), activity: 'other' })}>연결</button
      >
    </div>{/each}
</section>
