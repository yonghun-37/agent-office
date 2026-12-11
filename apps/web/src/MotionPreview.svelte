<script module lang="ts">
  import type { MotionCardId, Office, Tool } from '@agent-office/world/scene'

  export type MotionPreviewRequest = { card: MotionCardId } | {
    name: string; tool: Tool; actor?: string; query: boolean; rules?: Office['rules']
  }
</script>

<script lang="ts">
  import { onMount } from 'svelte'
  import { motionPreviewActor, motionCards, motionSample, setMotionCard, type MotionSampleStage } from '@agent-office/world/scene'
  import type { SiteView } from '@agent-office/scene'
  import { previewOfficeTheme } from './office-theme.svelte'
  import { memberName } from './part-roster'

  let { office, request, onclose }: { office: Office; request: MotionPreviewRequest; onclose: () => void } = $props()
  let dialog: HTMLDialogElement, host: HTMLDivElement
  const card = $derived('card' in request ? request.card : undefined)
  const label = $derived('card' in request ? motionCards.find(c => c.id === request.card)!.label : request.name)
  const query = $derived('card' in request ? request.card === 'query' : request.query)
  let destination = $state(''), phase = $state(''), error = $state('')

  let sample = $state<MotionSampleStage>('quick')
  let renderSample: (() => void) | undefined
  onMount(() => {
    dialog.showModal()
    let closed = false, view: SiteView | undefined
    // OfficeForm passes a private snapshot so previewing cannot dirty the form or emit a live tool call.
    const tool = 'tool' in request ? request.tool : { server: 'preview', tool: 'preview_card', description: '' }
    const actor = 'actor' in request ? request.actor : card ? motionPreviewActor(office, card) : undefined
    if (card) {
      office.rules = []
      setMotionCard(office, tool, card)
    } else if ('rules' in request && request.rules) office.rules = request.rules
    function preview() {
      if (!view) return
      const scene = motionSample(office, tool, actor, sample)
      const job = scene.assignments.at(-1)
      if (!job?.place || !job.spot) {
        error = '미리보기에 사용할 자리가 없습니다. 공간 꾸미기에서 책상을 추가하세요.'
        return
      }
      error = ''
      destination = memberName(office, job.actor) + ' · ' + office.world.items[job.place].label
      view.previewWork({ ...scene, assignments: [job] })
    }
    renderSample = preview
    const failed = () => { error = '3D 미리보기를 표시할 수 없습니다.' }
    Promise.all([import('@agent-office/scene'), previewOfficeTheme(office)]).then(([{ createScene }, layout]) => {
      if (closed) return
      view = createScene(host, layout, () => {}, status => (phase = status.phase), failed,
        undefined, false, import.meta.env.AGENT_OFFICE_TEST_RENDER === 'light')
      view.setDark(document.documentElement.dataset.theme === 'dark')
      preview()
    }).catch(failed)
    return () => {
      closed = true
      view?.dispose()
    }
  })
</script>

<dialog bind:this={dialog} onclose={onclose} aria-labelledby="motion-preview-title">
  <header>
    <div><h2 id="motion-preview-title">{label} 미리보기</h2><p>{destination}</p></div>
    <button type="button" onclick={() => dialog.close()}>닫기</button>
  </header>
  {#if query}
    <label>조회 단계 <select value={sample} onchange={(event) => { sample = event.currentTarget.value as typeof sample; renderSample?.() }}>
      <option value="quick">첫 조회</option><option value="terminal">연속 조회 · 팹 진입</option>
      <option value="machine">팹에서 후속 조회</option>
    </select></label>
  {/if}
  <div class="stage">
    <div class="canvas" bind:this={host}></div>
    {#if error}<p class="message" role="alert">{error}</p>
    {:else if phase}<span class="phase">{phase}</span>
    {:else}<p class="message" role="status">현장을 불러오는 중…</p>{/if}
  </div>
</dialog>

<style>
  dialog { width: min(760px, 94vw); max-width: 94vw; padding: 0; }
  header { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: 12px 18px; }
  header h2 { font-size: 1.05rem; margin: 0; }
  header p { margin: 3px 0 0; font-size: .85rem; color: var(--soft); }
  .stage { position: relative; height: min(52vh, 460px); background: var(--scene); overflow: hidden; }
  .message, .phase { position: absolute; margin: 0; background: var(--paper); border-radius: 4px; padding: 5px 10px; }
  .phase { bottom: 12px; left: 12px; }
  .message { top: 50%; left: 50%; transform: translate(-50%, -50%); }
</style>
