<script lang="ts">
  import { untrack } from 'svelte'
  import { shortQueryDefaults, type Office, type Motions } from '@agent-office/world/scene'
  import { ruleError, placeChoices, selectorError } from './office-settings'
  let { draft, writable, selectedActivity }: { draft: Office; writable: boolean; selectedActivity?: string } = $props()
  let activity = $state(untrack(() => selectedActivity ?? (draft.activities.terminal ? 'terminal' : Object.keys(draft.activities)[0])))
  $effect(() => { if (selectedActivity) activity = selectedActivity })
  const queryFields = [
    ['calls', '팹으로 이동할 조회 횟수'], ['windowSeconds', '횟수를 세는 구간(초)'],
    ['longSeconds', '장시간 조회 기준(초)'], ['idleSeconds', '복귀까지 대기(초)'],
  ] as const
  const outcomes = ['success', 'error'] as const
  const choices = $derived(placeChoices(draft))

  function move(i: number, delta: number) {
    const rules = draft.rules.slice()
    const [rule] = rules.splice(i, 1)
    rules.splice(i + delta, 0, rule)
    draft.rules = rules
  }

  function setMotion(target: { motions?: Motions }, key: 'success' | 'error', value: string) {
    const motions = { ...target.motions }
    if (value.trim()) motions[key] = value
    else delete motions[key]
    if (Object.keys(motions).length) target.motions = motions
    else delete target.motions
  }
</script>

{#snippet motionFields(target: { motions?: Motions }, prefix: string)}
  {#each outcomes as key}
    {@const label = key === 'success' ? '성공 모션' : '오류 모션'}
    <label>{label}
      <input aria-label={prefix + ' ' + label} list="outcome-motions" value={target.motions?.[key] ?? ''}
        placeholder="기본 모션" disabled={!writable} oninput={(event) => setMotion(target, key, event.currentTarget.value)} />
    </label>
  {/each}
{/snippet}
<datalist id="outcome-motions">
  <option value="nod_yes">끄덕이기</option><option value="cheer">환호하기</option>
  <option value="error_shock">놀라기</option><option value="shake_no">고개 젓기</option>
  <option value="facepalm">이마 짚기</option>
</datalist>
<section class="form-card">
  <h2>자리에서 처리할 짧은 조회</h2>
  <p>짧은 조회는 자기 자리에서 처리합니다. 조회가 이어지거나 오래 걸리거나 설비·LOT·라인을 지정하면 팹으로 이동합니다.</p>
  {#each queryFields as [key, label]}
    <label>{label}<input type="number" min="1" max={key === 'calls' ? 100 : 3600} step="1" required
      disabled={!writable} value={draft.display.shortQueries?.[key] ?? shortQueryDefaults[key]}
      oninput={(event) => {
        if (event.currentTarget.validity.valid)
          draft.display.shortQueries = { ...draft.display.shortQueries, [key]: event.currentTarget.valueAsNumber }
      }} /></label>
  {/each}
</section>
<section class="form-card">
  <div class="card-title">
    <h2>규칙 순서</h2>
    <button
      type="button"
      disabled={!writable}
      onclick={() => draft.rules.push({ match: '', activity: 'other' })}>규칙 추가</button
    >
  </div>
  <p>위에서 처음 일치하는 규칙을 적용합니다. 도구 이름, server:*, keyword:검색어를 사용할 수 있습니다.</p>
  {#each draft.rules as r, i (r)}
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
      <details class="motion-overrides">
        <summary>결과 모션</summary>
        <div class="field-grid">
          {@render motionFields(r, '규칙 ' + (i + 1))}
        </div>
      </details>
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
        >구역<select disabled={!writable} bind:value={draft.activities[activity].zone}
          ><option value="office">사무실</option><option value="cleanroom">팹</option></select
        ></label
      >
    </div>
    <label
      >주 작업 장소<input
        id="activity-main-place"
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
    <div class="field-grid">
      {@render motionFields(draft.activities[activity], '활동')}
    </div>
    <datalist id="place-choices"
      >{#each choices as id}<option value={id}>{draft.world.items[id]?.label ?? id}</option>{/each}</datalist
    >
  {/if}
</section>

<style>
  #activity-main-place { scroll-margin-top: 100px; }
  .motion-overrides { flex: 1 0 100%; }
  summary { cursor: pointer; color: var(--soft); }
  details[open] .field-grid { margin-top: 8px; }
</style>
