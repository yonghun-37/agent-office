<script lang="ts">
  import type { Snippet } from 'svelte'
  import { type Runtime, type Tool } from './runtime-forms'

  let { server, runtime, status, detail }: {
    server: string
    runtime: Runtime
    status?: string
    detail?: Snippet<[Tool]>
  } = $props()
  const live = $derived(runtime.tools.filter(t => t.source === 'live' && t.server === server))
  const history = $derived(runtime.tools.filter(t => t.source === 'history' && t.server === server))
</script>

{#snippet row(t: Tool)}
  <div class="r-tool">
    {#if detail}{@render detail(t)}{:else}<b>{t.tool}</b>{#if t.description}<small>{t.description}</small>{/if}{/if}
  </div>
{/snippet}
<section class="tool-group" aria-label="현재 등록된 도구">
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
  <section class="tool-group" aria-label="호출 기록에서만 확인된 도구">
    <h4>호출 기록에서만 확인된 도구 <small>{history.length}개</small></h4>
    {#each history as t (t.tool)}
      {@render row(t)}
    {/each}
  </section>
{/if}

<style>
  h4 { margin: 0 0 4px; font-size: 14px; }
  h4 small { margin-left: .4rem; font-weight: 400; }
  p { margin: 0; }
  .r-tool { overflow-wrap: anywhere; }
</style>
