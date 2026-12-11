<script lang="ts" module>
  export interface Option {
    id: string
    label: string
    detail?: string
    selected: boolean
    mixed?: boolean
    disabled?: boolean
  }
</script>
<script lang="ts">
  import { tick } from 'svelte'
  import CapabilitySwitch from './CapabilitySwitch.svelte'
  let { label, options, manage, disabled = false, toggle, clear, empty = '사용 가능한 항목이 없습니다.' }: {
    label: string
    options: Option[]
    manage: string
    disabled?: boolean
    toggle: (id: string, on: boolean) => void
    clear: () => void
    empty?: string
  } = $props()
  const id = $props.id()
  let open = $state(false)
  let query = $state('')
  let search = $state<HTMLInputElement>()
  let trigger = $state<HTMLButtonElement>()
  let panel = $state<HTMLDivElement>()
  const visible = $derived(options.filter(item =>
    [item.id, item.label, item.detail ?? ''].some(text => text.toLowerCase().includes(query.trim().toLowerCase())),
  ))
  const selected = $derived(options.filter(item => item.selected || item.mixed))
  async function disclosure() {
    open = !open
    if (open) {
      query = ''
      await tick()
      search?.focus()
    }
  }
</script>

<svelte:window onkeydown={(event) => {
  if (open && event.key === 'Escape' && event.target instanceof Node && panel?.contains(event.target)) {
    open = false
    trigger?.focus()
  }
}} />

<section class="capability-picker" aria-label={label}>
  <header class="r-heading">
    <h3>{label}</h3>
    <div class="r-actions">
      <a href={manage}>관리</a>
      <button type="button" aria-label={label + ' 추가'} aria-expanded={open} aria-controls={id}
        bind:this={trigger} disabled={disabled} onclick={disclosure}>+ 추가</button>
    </div>
  </header>
  <div class="cap-chips" aria-label={label + ' 할당'}>
    {#each selected as item (item.id)}
      <span title={item.detail}>{item.label}</span>
    {:else}<small>할당 없음</small>{/each}
  </div>
  <div class="cap-pick-list" {id} hidden={!open} role="group" aria-label={label + ' 선택'} bind:this={panel}>
    {#if open}
      <div class="cap-search">
        <input type="search" aria-label={label + ' 검색'} placeholder={label + ' 검색'} bind:this={search} bind:value={query} />
        <button type="button" onclick={clear} disabled={disabled || !selected.some(item => !item.disabled)}>모두 해제</button>
      </div>
      <div class="cap-pick-options">
        {#each visible as item (item.id)}
          <div class="cap-pick-option">
            <div><b>{item.label}</b>{#if item.detail}<small>{item.detail}</small>{/if}</div>
            <CapabilitySwitch label={item.label} checked={item.selected} mixed={item.mixed}
              disabled={disabled || item.disabled} onchange={(on) => toggle(item.id, on)} />
          </div>
        {:else}<p>{query ? '검색 결과가 없습니다.' : empty}</p>{/each}
      </div>
    {/if}
  </div>
</section>

<style>
  .capability-picker { padding: 13px 0; border-bottom: 1px solid var(--line); }
  .capability-picker:first-of-type { padding-top: 0; }
  .capability-picker:last-child { border-bottom: 0; padding-bottom: 0; }
  .capability-picker header a { font-size: 13px; padding: 4px; }
  .cap-chips { margin-top: 9px; }
  .cap-pick-list { margin-top: 12px; }
  .cap-search { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; align-items: center; }
  .cap-pick-options { max-height: 280px; overflow: auto; margin-top: 6px; }
  .cap-pick-option { display: flex; justify-content: space-between; gap: 8px; align-items: center; padding: 7px 4px; border-top: 1px solid var(--line); overflow-wrap: anywhere; }
  .cap-pick-option div { display: grid; min-width: 0; font-size: 14px; }
</style>
