<script lang="ts">
  import { onMount } from 'svelte'
  import type { Office } from '@agent-office/world/scene'
  import { matchQuestion } from '@agent-office/world/routing'
  import { nextEntityId, memberName, nativeMembers } from './part-roster'
  let { draft, writable }: { draft: Office; writable: boolean } = $props()
  let selected = $state(''),
    sample = $state(''),
    native = $state<string[]>([]),
    rosterError = $state('')
  onMount(() => {
    nativeMembers()
      .then((ids) => (native = ids))
      .catch((e) => (rosterError = e.message))
  })
  let part = $derived(draft.parts.find((p) => p.id === selected) ?? draft.parts[0])
  let result = $derived.by(() => {
    if (!sample.trim()) return
    try {
      return matchQuestion(draft, sample)
    } catch {
      return
    }
  })
  function toggleMember(id: string, checked: boolean) {
    for (const p of draft.parts) {
      p.memberIds = p.memberIds.filter((m) => m !== id)
      if (p.leadAgent === id && (!checked || p.id !== part.id)) delete p.leadAgent
    }
    const target = checked ? part : draft.parts.find(p => p.id === draft.routing.defaultPartId)
    if (target) target.memberIds.push(id)
  }
  function move(index: number, offset: number) {
    const rules = [...draft.routing.rules]
    rules.splice(index + offset, 0, rules.splice(index, 1)[0])
    draft.routing.rules = rules
  }
</script>

{#if !part}
  <section class="form-card">
    <p>공간 꾸미기에서 사무 공간을 만든 뒤 담당 파트를 지정할 수 있습니다.</p>
  </section>
{:else}
  <section class="form-card">
    <h2>파트 구성</h2>
    <label
      >편집할 파트<select value={part.id} onchange={(e) => (selected = e.currentTarget.value)}>
        {#each draft.parts as p}<option value={p.id}>{p.name}</option>{/each}
      </select></label
    >
    <fieldset disabled={!writable}>
      <div class="field-grid">
        <label>파트 이름<input required maxlength="64" bind:value={part.name} /></label>
        <label>파트 색상<input type="color" bind:value={part.color} /></label>
      </div>
      <label>파트 설명<textarea maxlength="600" rows="2" bind:value={part.description}></textarea></label>
      <h3>구성원</h3>
      {#if draft.parts.length > 1}<p>선택한 구성원은 이 파트로 이동합니다. 선택을 해제하면 기본 파트로 돌아갑니다.</p>{/if}
      {#if rosterError}<p role="alert">{rosterError}</p>{/if}
      <div class="checks">
        {#each native as id}
          <label
            ><input
              type="checkbox"
              checked={part.memberIds.includes(id)}
              disabled={part.id === draft.routing.defaultPartId && part.memberIds.includes(id)}
              onchange={(e) => toggleMember(id, e.currentTarget.checked)}
            />
            {memberName(draft, id)}</label
          >
        {/each}
      </div>
      <label
        >파트 리드<select
          value={part.leadAgent ?? ''}
          onchange={(e) => {
            if (e.currentTarget.value) part.leadAgent = e.currentTarget.value
            else delete part.leadAgent
          }}
        >
          <option value="">기본 에이전트</option
          >{#each part.memberIds.filter((m) => native.includes(m)) as id}
            <option value={id}>{memberName(draft, id)}</option>{/each}
        </select></label
      >
      <h3>담당 팹 라인</h3>
      <p>여러 라인을 선택할 수 있습니다. 선택을 비우면 모든 라인을 방문합니다.</p>
      <div class="checks">
        {#each draft.lines as line}<label
            ><input type="checkbox" value={line.id} bind:group={part.lineIds} />{line.name}</label
          >{/each}
      </div>
    </fieldset>
  </section>
  <section class="form-card">
    <h2>질문 라우팅 규칙</h2>
    <p>새 대화의 첫 질문에 위에서부터 처음 일치하는 규칙을 적용합니다.</p>
    <fieldset disabled={!writable}>
      {#each draft.routing.rules as r, i (r.id)}
        <div class="routing-row">
          <label
            >조건 {i + 1}<select bind:value={r.kind}
              ><option value="keyword">키워드 · 제품명</option><option value="regex">정규식</option><option
                value="line">라인 이름</option
              ></select
            ></label
          >
          <label
            >패턴 {i + 1}<input
              required
              maxlength="160"
              list={r.kind === 'line' ? 'line-names' : undefined}
              bind:value={r.pattern}
              placeholder={r.kind === 'regex' ? 'HBM[0-9]' : 'HBM'}
            /></label
          >
          <label
            >대상 파트 {i + 1}<select bind:value={r.partId}
              >{#each draft.parts as p}<option value={p.id}>{p.name}</option>{/each}</select
            ></label
          >
          <div class="tools">
            <button
              type="button"
              aria-label={'규칙 ' + (i + 1) + ' 위로'}
              disabled={i === 0}
              onclick={() => move(i, -1)}>↑</button
            >
            <button
              type="button"
              aria-label={'규칙 ' + (i + 1) + ' 아래로'}
              disabled={i === draft.routing.rules.length - 1}
              onclick={() => move(i, 1)}>↓</button
            >
            <button
              type="button"
              aria-label={'규칙 ' + (i + 1) + ' 삭제'}
              onclick={() => draft.routing.rules.splice(i, 1)}>삭제</button
            >
          </div>
        </div>
      {/each}
      <datalist id="line-names"
        >{#each draft.lines as line}<option value={line.name}></option>{/each}</datalist
      >
      <button
        type="button"
        onclick={() =>
          draft.routing.rules.push({
            id: nextEntityId('rule-', new Set(draft.routing.rules.map((r) => r.id))),
            kind: 'keyword',
            pattern: '',
            partId: part.id,
          })}>규칙 추가</button
      >
      <div class="fallback">
        <label
          >기본 파트<select bind:value={draft.routing.defaultPartId}
            >{#each draft.parts as p}<option value={p.id}>{p.name}</option>{/each}</select
          ></label
        >
        <label class="check"><input type="checkbox" bind:checked={draft.routing.llmFallback} />LLM 분류</label
        >
      </div>
      <p>
        LLM 분류를 켜면 일치하는 규칙이 없을 때 기본 모델에 질문과 파트 설명을 보냅니다. 분류할 수 없으면 기본
        파트가 받습니다.
      </p>
    </fieldset>
  </section>
  <section class="form-card">
    <h2>라우팅 테스트</h2>
    <label>예시 질문<input bind:value={sample} placeholder="오늘 HBM OO 제품 불량 현황 요약해줘" /></label>
    {#if result}<output aria-live="polite"
        >{#if result.source === 'default' && draft.routing.llmFallback}일치하는 규칙 없음 · 전송 시 LLM 분류{:else}→
          {draft.parts.find((p) => p.id === result.partId)?.name} · {result.source === 'rule'
            ? '규칙: ' + result.pattern
            : '기본 파트'}{/if}</output
      >{/if}
  </section>
{/if}

<style>
  fieldset {
    border: 0;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.6rem;
    min-width: 0;
  }
  .checks,
  .tools,
  .fallback {
    display: flex;
    flex-wrap: wrap;
    gap: 0.55rem;
    align-items: center;
  }
  .checks label,
  .form-card .check {
    display: flex;
    align-items: center;
    flex-direction: row;
    gap: 0.3rem;
  }
  .checks label {
    padding: 0.3rem 0.5rem;
    border: 1px solid var(--line);
    border-radius: 5px;
  }
  .routing-row {
    display: grid;
    grid-template-columns: 1fr 1.2fr 1.2fr auto;
    gap: 0.45rem;
    align-items: end;
    border-bottom: 1px solid var(--line);
    padding-bottom: 0.6rem;
  }
  fieldset > button {
    justify-self: start;
  }
  .fallback {
    margin-top: 0.5rem;
  }
  .fallback label:first-child {
    flex: 1;
  }
  h3 {
    font-size: 0.92rem;
    margin: 0.4rem 0 0;
  }
  output {
    font-weight: 600;
    color: var(--blue);
  }
  @media (max-width: 1000px) {
    .routing-row {
      grid-template-columns: 1fr 1fr;
    }
  }
</style>
