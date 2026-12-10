<script lang="ts">
  import { untrack } from 'svelte'
  import type { Office } from '@agent-office/world/scene'
  import type { Bubble, LightMode, SceneStatus, SiteView } from '@agent-office/scene'
  import type { Display } from './api'
  let {
    office,
    scene,
    selected,
    dark,
    pick,
    bubbles = [],
    bubbleClick,
    warnings = [],
    at,
  }: {
    office: Office
    scene: Display
    selected: string
    dark: boolean
    pick: (id: string) => void
    bubbles?: Bubble[]
    bubbleClick?: (b: Bubble) => void
    warnings?: Parameters<SiteView['setWarnings']>[0]
    at?: number
  } = $props()
  let lightOverride = $state<LightMode | ''>('')
  const lightLabels = { auto: '자동', day: '낮', sunset: '노을', night: '밤', dawn: '새벽' }
  let host: HTMLDivElement
  let view = $state.raw<SiteView>(),
    failed = $state(false),
    status = $state<SceneStatus>({ office: 0, fab: 0, running: 0, phase: '' })
  $effect(() => {
    const layout = office,
      initial = untrack(() => scene),
      initialTime = untrack(() => at)
    let disposed = false,
      current: SiteView | undefined
    failed = false
    import('@agent-office/scene')
      .then(({ createScene }) => {
        if (disposed) return
        current = createScene(
          host,
          layout,
          pick,
          (s) => (status = s),
          () => (failed = true),
          bubbleClick,
        )
        current.setState(initial, initialTime)
        view = current
      })
      .catch(() => {
        if (!disposed) failed = true
      })
    return () => {
      disposed = true
      current?.dispose()
      view = undefined
    }
  })
  $effect(() => view?.setState(scene, at))
  $effect(() => view?.setBubbles(bubbles))
  $effect(() => view?.setWarnings(warnings))
  $effect(() => view?.select(selected))
  $effect(() => view?.setDark(dark))
  $effect(() => view?.setLighting(lightOverride || undefined))
  export function focus(id: string) {
    view?.focus(id)
  }
  let label = $derived(
    office.avatars[selected]?.displayName ??
      office.world.items[selected]?.label ??
      office.world.bays[selected]?.label ??
      (selected === 'entrance' ? '사원 출입구' : undefined) ??
      (selected.startsWith('oht-') ? 'OHT ' + selected.slice(4) + '호차' : undefined) ??
      selected.split('/').at(-1),
  )
  let phase = $derived(
    (
      {
        shower: '에어샤워 중',
        'exit-shower': '퇴실 에어샤워 중',
        'outer-entry': '입실 중',
        'inner-entry': '팹 입장',
        'inner-exit': '퇴실 중',
        'outer-exit': '사무실 복귀',
      } as Record<string, string>
    )[status.phase] ?? status.phase,
  )
</script>

<section class="site" aria-label="3D 현장">
  <div class="canvas" bind:this={host}></div>
  {#if failed}<p class="fallback" role="status">
      3D 현장을 표시할 수 없습니다. 조사 기록에서 대화를 이어가세요.
    </p>
  {:else}
    <select class="time-of-day" aria-label="현장 시간대" bind:value={lightOverride}>
      <option value="">현장 기본 · {lightLabels[office.display.lighting.mode]}</option>
      {#each Object.entries(lightLabels) as [key, name]}<option value={key}>{name}{key === 'auto' ? ' · 현지 시각' : ''}</option>{/each}
    </select>
    <div class="scene-controls">
      <button aria-label="확대" onclick={() => view?.zoom(1.3)}>+</button><button
        aria-label="축소"
        onclick={() => view?.zoom(1 / 1.3)}>−</button
      >
    </div>
    {#if selected}<div class="callout">
        <b>{label}</b>{#if phase}<small
            >{phase.includes('에어샤워') ? '' : (office.world.items[status.place ?? '']?.label ?? '')}
            {phase}</small
          >{/if}
      </div>{/if}
    <div class="scene-footer">
      <span>사무실 {status.office}명</span><span>팹 {status.fab}명 · 장비 {status.running}대 가동</span>
    </div>
  {/if}
</section>

<style>
  .time-of-day {
    position: absolute;
    top: 16px;
    right: 59px;
    max-width: 9rem;
    min-height: 36px;
    padding: 4px 8px;
    border: 1px solid var(--line);
    border-radius: 6px;
    background: var(--paper);
    color: var(--ink);
    font: inherit;
    font-size: 13px;
  }
</style>
