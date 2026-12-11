<script lang="ts">
  import { onMount } from 'svelte'
  import type { Office } from '@agent-office/world/scene'
  import { addPartMember, removePartMember } from '@agent-office/world/routing'
  import { projectLink } from './operations/routes'
  import { memberName, nativeMembers } from './part-roster'

  let { draft, writable }: { draft: Office; writable: boolean } = $props()
  let selected = $state(new URL(location.href).searchParams.get('part') ?? '')
  let native = $state<string[]>([])
  let rosterError = $state('')
  let rosterLoading = $state(true)
  let members = $derived(native.filter(id => id !== draft.routing.leaderAgent))
  let part = $derived(draft.parts.find(p => p.id === selected) ?? draft.parts[0])

  onMount(() => {
    nativeMembers()
      .then(ids => (native = ids))
      .catch(e => (rosterError = e.message))
      .finally(() => (rosterLoading = false))
  })

  function toggleMember(id: string, checked: boolean) {
    const target = checked ? part : draft.parts.find(p => p.id === draft.routing.defaultPartId)
    for (const p of draft.parts) {
      if (p === target) addPartMember(draft, p, id)
      else removePartMember(draft, p, id)
    }
  }
</script>

{#if !part}
  <section class="form-card">
    <p><a href={projectLink('/settings/space')}>공간 꾸미기</a>에서 사무 공간을 만든 뒤 담당 파트를 지정할 수 있습니다.</p>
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
      <div class="part-fields">
        <label>파트 이름<input required maxlength="64" bind:value={part.name} /></label>
        <label>파트 색상<input type="color" bind:value={part.color} /></label>
      </div>
      <label>파트 설명<textarea maxlength="600" rows="2" bind:value={part.description}></textarea></label>
      <h3>구성원</h3>
      {#if draft.parts.length > 1}<p>선택한 구성원은 이 파트로 이동합니다. 선택을 해제하면 기본 파트로 돌아갑니다.</p>{/if}
      {#if rosterError}<p role="alert">{rosterError}</p>{/if}
      <div class="checks">
        {#each members as id (id)}
          <label
            ><input
              type="checkbox"
              checked={part.memberIds.includes(id)}
              disabled={part.id === draft.routing.defaultPartId && part.memberIds.includes(id)}
              onchange={(e) => toggleMember(id, e.currentTarget.checked)}
            />
            {memberName(draft, id)}</label
          >
        {:else}
          {#if rosterLoading}<p role="status">에이전트를 불러오는 중…</p>
          {:else if !rosterError}<p>파트에 배정할 프로젝트 에이전트가 없습니다.</p>{/if}
        {/each}
      </div>
      <label
        >파트장<select
          value={part.leadAgent ?? ''}
          onchange={(e) => {
            if (e.currentTarget.value) part.leadAgent = e.currentTarget.value
            else delete part.leadAgent
          }}
        >
          <option value="">지정 안 함</option
          >{#each part.memberIds.filter((m) => members.includes(m)) as id}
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
{/if}

<style>
  fieldset {
    border: 0;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.65rem;
    min-width: 0;
  }
  .part-fields {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(5.5rem, 9rem);
    gap: 0.8rem;
  }
  .checks {
    display: flex;
    flex-wrap: wrap;
    gap: 0.55rem;
    align-items: center;
  }
  .checks label {
    display: flex;
    align-items: center;
    padding: 0.3rem 0.5rem;
    border: 1px solid var(--line);
    border-radius: 5px;
    gap: 0.3rem;
  }
  .form-card textarea {
    height: auto;
    min-height: 4rem;
    resize: vertical;
  }
  h3 {
    font-size: 0.92rem;
    margin: 0.4rem 0 0;
  }
</style>
