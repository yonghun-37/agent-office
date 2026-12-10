<script lang="ts">
  import type { Row } from './records'
  let { row, chosen, select }: { row: Row; chosen: boolean; select: (r: Row) => void } = $props()
  let open = $state(false)
</script>

<button
  class="work-chip row"
  class:chosen
  aria-expanded={open}
  aria-label={[row.what, row.tool].filter(Boolean).join(' · ')}
  onclick={() => {
    open = !open
    select(row)
  }}
>
  <svg
    width="13"
    height="13"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    stroke-width="1.4"
    aria-hidden="true"><path d="m5.5 4-3 4 3 4m5-8 3 4-3 4M9 3l-2 10" /></svg
  >
  {row.what}<span class="chevron" aria-hidden="true"></span>
</button>
{#if open}
  <ul class="tool-list">
    {#each row.calls ?? [] as call (call.id)}
      <li>{call.tool}</li>
    {/each}
  </ul>
{/if}
