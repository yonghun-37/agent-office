<script lang="ts">
  import { untrack, type Snippet } from 'svelte'
  import { mcpStatusLabel, type Runtime, type Tool } from './runtime-forms'

  let { server, runtime, view, status, actions, summary, detail, defaultExpanded }: {
    server: string
    runtime: Runtime
    view?: 'settings' | 'agents'
    status?: string
    actions?: Snippet
    summary?: Snippet<[Tool[]]>
    detail?: Snippet<[Tool]>
    defaultExpanded?: boolean
  } = $props()
  const listId = $props.id()
  const tools = $derived(runtime.tools.filter(t => t.server === server))
  const live = $derived(tools.filter(t => t.source === 'live'))
  const history = $derived(tools.filter(t => t.source === 'history'))
  const storageKey = $derived('agent-office:mcp-tools:' + view + ':' + server)
  let choice = $state<boolean | undefined>(untrack(() => {
    if (!view) return
    try {
      const saved = localStorage.getItem(storageKey)
      if (saved === 'expanded') return true
      if (saved === 'collapsed') return false
    } catch {
      // The disclosure still works when browser storage is unavailable.
    }
  }))
  const expanded = $derived(choice ?? defaultExpanded ?? tools.length <= 8)

  export function setExpanded(next: boolean) {
    choice = next
    try {
      localStorage.setItem(storageKey, next ? 'expanded' : 'collapsed')
    } catch {
      // Keep the in-memory choice.
    }
  }
</script>

{#snippet row(t: Tool)}
  <div class="r-tool">
    {#if detail}{@render detail(t)}{:else}<b>{t.tool}</b>{#if t.description}<small>{t.description}</small>{/if}{/if}
  </div>
{/snippet}
{#snippet groups()}
  <section aria-label="현재 등록된 도구">
    <h4>현재 등록된 도구 <small>{live.length}개</small></h4>
    {#each live as t (t.tool)}
      {@render row(t)}
    {:else}
      {#if status === 'connected' && runtime.registry}
        <p>연결됐지만 공개된 도구가 없습니다.</p>
      {:else if status === 'connected'}
        <p>현재 등록된 도구 목록을 확인할 수 없습니다.</p>
      {:else}
        <p>현재 확인된 도구가 없습니다.</p>
      {/if}
    {/each}
  </section>
  {#if history.length}
    <section aria-label="호출 기록에서만 확인된 도구">
      <h4>호출 기록에서만 확인된 도구 <small>{history.length}개</small></h4>
      {#each history as t (t.tool)}
        {@render row(t)}
      {/each}
    </section>
  {/if}
{/snippet}

{#if view}
  <header class="r-heading">
    <button class="disclosure" type="button" aria-expanded={expanded} aria-controls={listId} onclick={() => setExpanded(!expanded)}>
      <span class="chevron" aria-hidden="true"></span>
      <span class="disclosure-label">
        {#if view === 'agents'}<strong>{server}</strong>{/if}
        <small>{mcpStatusLabel(status)} · 도구 {tools.length}개</small>
        {#if !expanded && summary}<small>{@render summary(tools)}</small>{/if}
      </span>
    </button>
    {#if actions}
      <div class="r-actions">{@render actions()}</div>
    {/if}
  </header>
  <div class="tool-list" id={listId} hidden={!expanded}>
    {#if expanded}{@render groups()}{/if}
  </div>
{:else}
  {@render groups()}
{/if}

<style>
  .disclosure {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    max-width: 100%;
    padding-inline: 10px;
    text-align: start;
  }
  .disclosure-label { display: grid; min-width: 0; overflow-wrap: anywhere; }
  .chevron {
    width: 8px;
    height: 8px;
    flex: none;
    color: var(--soft);
    border: solid currentColor;
    border-width: 0 1.5px 1.5px 0;
    transform: rotate(-45deg);
  }
  .disclosure[aria-expanded='true'] .chevron { transform: rotate(45deg); }
  @media (prefers-reduced-motion: no-preference) {
    .chevron { transition: transform 150ms ease; }
  }
  h4 { margin: 0 0 4px; font-size: 14px; }
  h4 small { margin-left: .4rem; font-weight: 400; }
  .tool-list :global(section + section) { margin-block-start: 10px; }
  p { margin: 0; }
  .r-tool { overflow-wrap: anywhere; }
</style>
