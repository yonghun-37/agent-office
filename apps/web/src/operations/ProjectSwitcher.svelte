<script lang="ts">
  import { projectId, projectLink, type Project } from './routes'
  let { projects, route, fallback }: { projects: Project[]; route: string; fallback: string } = $props()
  let expanded = $state(false),
    box: HTMLDivElement
  function outside(event: PointerEvent) {
    if (!box.contains(event.target as Node)) expanded = false
  }
</script>

<svelte:window
  onpointerdown={outside}
  onkeydown={(e) => {
    if (e.key === 'Escape' && expanded) {
      expanded = false
      box.querySelector('button')?.focus()
    }
  }}
/>
<div class="switcher" bind:this={box}>
  <small>프로젝트</small>
  <button aria-label="프로젝트 전환" aria-expanded={expanded} onclick={() => (expanded = !expanded)}>
    <b>{projects.find((p) => p.id === projectId())?.name || fallback || '프로젝트'}</b><span
      aria-hidden="true">⌄</span
    >
  </button>
  {#if expanded}<div class="choices" aria-label="프로젝트 목록">
      {#each projects as p}<a
          href={projectLink(route.startsWith('/replay') ? '/' : route, p.id)}
          aria-current={projectId() === p.id ? 'true' : undefined}
          onclick={() => (expanded = false)}
        >
          <span>{p.name}</span>{#if projectId() === p.id}<span aria-hidden="true">✓</span>{/if}
        </a>{/each}
    </div>{/if}
</div>

<style>
  .switcher {
    position: relative;
  }
  .switcher button,
  .choices a {
    display: flex;
    justify-content: space-between;
    width: 100%;
    gap: 8px;
    align-items: center;
  }
  .switcher button {
    padding: 6px 9px;
    background: var(--paper);
  }
  .switcher b {
    overflow-wrap: anywhere;
  }
  .choices {
    position: absolute;
    bottom: calc(100% - 14px);
    left: 0;
    right: 0;
    background: var(--paper);
    border: 1px solid var(--line);
    border-radius: 5px;
    box-shadow: 0 5px 15px #15293424;
    z-index: 5;
    max-height: 36vh;
    overflow: auto;
    padding: 4px;
  }
  .choices a {
    font-size: 13px;
    text-decoration: none;
    color: var(--ink);
    padding: 8px;
    border-radius: 3px;
  }
  .choices a[aria-current] {
    background: var(--sel);
  }
</style>
