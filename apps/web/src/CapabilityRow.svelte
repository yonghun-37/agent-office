<script lang="ts">
  import type { Snippet } from 'svelte'
  import CapabilitySwitch from './CapabilitySwitch.svelte'
  let { name, detail, status, usage, enabled, disabled = false, toggle, menu, children }: {
    name: string
    detail?: string
    status?: string
    usage?: number
    enabled: boolean
    disabled?: boolean
    toggle: (on: boolean) => void
    menu?: Snippet
    children?: Snippet
  } = $props()
  let expanded = $state(false)
  const id = $props.id()
</script>

<div class="cap-row">
  <div class="cap-row-main">
    <div class="cap-row-title">
      {#if children}
        <button type="button" class="cap-expand" aria-expanded={expanded} aria-controls={id} onclick={() => expanded = !expanded}>
          <span aria-hidden="true">{expanded ? '⌄' : '›'}</span>{name}
        </button>
      {:else}<strong>{name}</strong>{/if}
      {#if detail}<small title={detail}>{detail}</small>{/if}
    </div>
    <div class="cap-row-meta">
      {#if status}<span class="cap-badge">{status}</span>{/if}
      {#if usage !== undefined}<small class="cap-usage">에이전트 {usage}개 사용</small>{/if}
    </div>
    <div class="cap-row-controls">
      <CapabilitySwitch label={name + ' 사용'} checked={enabled} {disabled} onchange={toggle} />
      {#if menu}
        <details class="cap-menu">
          <summary aria-label={name + ' 작업'}>⋯</summary>
          <div class="cap-menu-items" onclick={(event) => {
            if (event.target instanceof HTMLButtonElement) event.currentTarget.parentElement?.removeAttribute('open')
          }} role="presentation">{@render menu()}</div>
        </details>
      {/if}
    </div>
  </div>
  {#if children && expanded}<div {id} class="cap-row-children">{@render children()}</div>{/if}
</div>
