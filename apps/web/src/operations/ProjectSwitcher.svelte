<script module lang="ts">
  import type { Project } from './routes'
  export const projectStates = { starting: '시작 중', running: '실행 중', stopped: '중지됨', error: '오류' } as const
  export type ListedProject = Project & { managed?: boolean; status?: keyof typeof projectStates; logs?: string[] }
</script>

<script lang="ts">
  import { api } from '../api'
  import { projectId, projectLink } from './routes'
  let { projects, route, fallback }: { projects: ListedProject[]; route: string; fallback: string } = $props()
  let expanded = $state(false),
    box: HTMLDivElement
  let choices = $state.raw<ListedProject[]>()
  $effect(() => {
    choices = undefined
    if (!expanded) return
    let current = true
    api<{ projects: ListedProject[] }>('projects')
      .then((data) => { if (current) choices = data.projects })
      .catch(() => {}) // The last loaded project list remains available offline.
    return () => { current = false }
  })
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
      {#each choices ?? projects as p (p.id)}<a
          href={projectLink(route.startsWith('/replay/') || route.startsWith('/c/') ? '/' : route, p.id)}
          aria-label={p.name}
          aria-describedby={p.status ? 'switch-status-' + p.id : undefined}
          aria-current={projectId() === p.id ? 'true' : undefined}
          onclick={() => (expanded = false)}
        >
          <span>{p.name}
            {#if p.status}<small id={'switch-status-' + p.id}>{projectStates[p.status]}</small>{/if}
          </span>{#if projectId() === p.id}<span aria-hidden="true">✓</span>{/if}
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
  .choices a small {
    display: block;
    color: var(--soft);
  }
</style>
