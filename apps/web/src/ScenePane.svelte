<script lang="ts">
  import { untrack } from 'svelte'
  import type { Office } from '@agent-office/world/scene'
  import type { SceneStatus, SiteView } from '@agent-office/scene'
  import type { Display } from './api'
  let {
    office,
    scene,
    selected,
    dark,
    pick,
    warnings = [],
    at,
  }: {
    office: Office
    scene: Display
    at?: number
    warnings?: Parameters<SiteView['setWarnings']>[0]
    selected: string
    dark: boolean
    pick: (id: string) => void
  } = $props()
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
  $effect(() => view?.setWarnings(warnings))
  $effect(() => view?.select(selected))
  $effect(() => view?.setDark(dark))
  export function focus(id: string) {
    view?.focus(id)
  }
  let label = $derived(
    office.avatars[selected]?.displayName ??
      office.world.items[selected]?.label ??
      office.world.bays[selected]?.label ??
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
