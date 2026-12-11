<script lang="ts">
  import { onMount } from 'svelte'
  import { createInterpreter, motionPreviewActor, motionCards, setMotionCard, type MotionCardId, type Office } from '@agent-office/world/scene'
  import type { SiteView } from '@agent-office/scene'
  import { previewOfficeTheme } from './office-theme.svelte'
  import { memberName } from './part-roster'

  let { office, card, onclose }: { office: Office; card: MotionCardId; onclose: () => void } = $props()
  let dialog: HTMLDialogElement, host: HTMLDivElement
  let label = $derived(motionCards.find(c => c.id === card)!.label)
  let destination = $state(''), phase = $state(''), error = $state('')

  onMount(() => {
    dialog.showModal()
    let closed = false, view: SiteView | undefined
    // OfficeForm passes a private snapshot so previewing cannot dirty the form or emit a live tool call.
    const tool = { server: 'preview', tool: 'preview_card' }
    office.rules = []
    setMotionCard(office, tool, card)
    const scene = createInterpreter(office).apply({
      ...tool, id: 'preview', kind: 'tool.start', sessionID: 'preview', created: 0,
      agent: motionPreviewActor(office, card)?.replace(/^agent\//, '') ?? '미리보기',
    })
    const job = scene.assignments[0]
    if (!job?.place || !job.spot) {
      error = '미리보기에 사용할 자리가 없습니다. 공간 꾸미기에서 책상을 추가하세요.'
      return
    }
    destination = memberName(office, job.actor) + ' · ' + office.world.items[job.place].label
    const failed = () => { error = '3D 미리보기를 표시할 수 없습니다.' }
    Promise.all([import('@agent-office/scene'), previewOfficeTheme(office)]).then(([{ createScene }, layout]) => {
      if (closed) return
      view = createScene(host, layout, () => {}, status => (phase = status.phase), failed)
      view.setDark(document.documentElement.dataset.theme === 'dark')
      view.previewWork(scene)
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
