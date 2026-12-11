<script lang="ts">
  import type { Office } from '@agent-office/world/scene'
  import { routeQuestion, routingMode } from '@agent-office/world/routing'
  import { memberName, nextEntityId } from './part-roster'
  import { projectLink } from './operations/routes'

  let { draft, writable, busy, createLeader }: {
    draft: Office
    writable: boolean
    busy: boolean
    createLeader: () => Promise<void>
  } = $props()
  const modes = [
    { value: 'leader', label: '팀 리더 배분', detail: '팀 리더가 질문을 검토하고 담당 파트장에게 위임합니다.' },
    { value: 'rules-first', label: '규칙 우선 후 팀 리더', detail: '규칙이 일치하면 해당 파트장이 바로 받고, 그 외에는 팀 리더가 배분합니다.' },
    { value: 'rules-only', label: '규칙만', detail: '일치하는 규칙을 적용하고, 일치하는 규칙이 없으면 기본 파트가 받습니다.' },
  ] as const
  let sample = $state('')
  let leader = $derived(draft.routing.leaderAgent)
  let mode = $derived(routingMode(draft))
  let result = $derived(sample.trim() && draft.parts.length ? routeQuestion(draft, sample) : undefined)

  function move(index: number, offset: number) {
    const rules = [...draft.routing.rules]
    rules.splice(index + offset, 0, rules.splice(index, 1)[0])
    draft.routing.rules = rules
  }
</script>

<section class="form-card">
  <h2>배분 설정</h2>
  <div class="leader-setting">
    <div>
      <strong>팀 리더</strong>
      {#if leader}
        <span>{memberName(draft, leader)} <code>{leader}</code></span>
      {:else}
        <p>팀 리더를 만들면 파트장에게 업무를 위임할 수 있습니다.</p>
      {/if}
    </div>
    {#if leader}
      <a href={projectLink('/settings/agents?actor=' + encodeURIComponent(leader))}>팀 리더 편집</a>
    {:else}
      <button type="button" disabled={!writable || busy} onclick={createLeader}>팀 리더 만들기</button>
    {/if}
  </div>
  <label>배분 방식
    <select value={mode} disabled={!writable || busy || !leader} onchange={(e) => {
      const choice = modes.find(option => option.value === e.currentTarget.value)
      if (choice) draft.routing.mode = choice.value
    }} aria-describedby="routing-mode-help">
      {#each modes as option (option.value)}
        <option value={option.value} disabled={!leader && option.value !== 'rules-only'}>{option.label}</option>
      {/each}
    </select>
  </label>
  <p id="routing-mode-help">{modes.find(option => option.value === mode)?.detail}</p>
  {#if leader && draft.parts.length && !draft.parts.some(part => part.leadAgent)}
    <p><a href={projectLink('/settings/organization')}>조직 · 파트</a>에서 위임받을 파트장을 지정하세요.</p>
  {/if}
</section>

{#if draft.parts.length}
  <section class="form-card">
    <h2>질문 라우팅 규칙</h2>
    <p>규칙을 사용하는 배분 방식에서는 새 대화의 첫 질문과 위에서부터 처음 일치하는 규칙을 적용합니다.</p>
    <fieldset disabled={!writable || busy}>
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
            partId: draft.routing.defaultPartId,
          })}>규칙 추가</button
      >
      <label>기본 파트
        <select bind:value={draft.routing.defaultPartId}>
          {#each draft.parts as part (part.id)}<option value={part.id}>{part.name}</option>{/each}
        </select>
      </label>
      <p>규칙만 모드에서 일치하는 규칙이 없을 때 사용합니다.</p>
    </fieldset>
  </section>
  <section class="form-card">
    <h2>라우팅 테스트</h2>
    <label>예시 질문<input bind:value={sample} placeholder="오늘 HBM OO 제품 불량 현황 요약해줘" /></label>
    <output aria-live="polite">
      {#if sample.trim()}
        {#if result}
          → {draft.parts.find(p => p.id === result.partId)?.name} · {result.source === 'rule' ? '규칙: ' + result.pattern : '기본 파트'}
        {:else}
          → 팀 리더 · 전송 시 담당 파트에 배분
        {/if}
      {/if}
    </output>
  </section>
{:else}
  <section class="form-card">
    <p><a href={projectLink('/settings/space')}>공간 꾸미기</a>에서 사무 공간을 만든 뒤 라우팅을 설정할 수 있습니다.</p>
  </section>
{/if}

<style>
  .leader-setting {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 0.75rem;
    padding-bottom: 0.85rem;
    border-bottom: 1px solid var(--line);
  }
  .leader-setting > div {
    display: grid;
    gap: 0.2rem;
  }
  .leader-setting code {
    margin-inline-start: 0.3rem;
  }
  fieldset {
    border: 0;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.6rem;
    min-width: 0;
  }
  .tools {
    display: flex;
    flex-wrap: wrap;
    gap: 0.55rem;
    align-items: center;
  }
  .routing-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr) minmax(0, 1.2fr) auto;
    gap: 0.45rem;
    align-items: end;
    border-bottom: 1px solid var(--line);
    padding-bottom: 0.6rem;
  }
  fieldset > button {
    justify-self: start;
  }
  output {
    font-weight: 600;
    color: var(--blue);
  }
  output:empty {
    display: none;
  }
  @media (max-width: 1000px) {
    .routing-row {
      grid-template-columns: 1fr 1fr;
    }
  }
</style>
