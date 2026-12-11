<script lang="ts">
  let { count, names, banner = false }: { count: number; names: string[]; banner?: boolean } = $props()
</script>

{#if count}
  <div class="registry-warning" class:banner role="status">
    <strong>에이전트 {count}개가 실행 환경에 로드되지 않음 — 실행 환경 재시작 필요</strong>
    {#if names.length}<span>{names.join(', ')}</span>{/if}
  </div>
{/if}

<style>
  .registry-warning {
    color: var(--warning-ink);
    font-size: 12px;
    line-height: 1.45;
    overflow-wrap: anywhere;
  }
  .registry-warning span { display: block; margin-top: 3px; }
  .banner {
    margin-bottom: 12px;
    padding: 10px 12px;
    border: 1px solid var(--warning-ink);
    border-left-width: 4px;
    border-radius: 4px;
    background: var(--warning-paper);
    font-size: 14px;
  }
</style>
