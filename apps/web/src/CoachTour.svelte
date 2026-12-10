<script lang="ts">
  import { onMount, tick } from 'svelte'
  import { tourSteps, tourTitles, type TourKind, type TourStep } from './help-guide'

  let { kind, prepare, finish }: {
    kind: TourKind
    prepare: (step: TourStep) => void
    finish: (reason: 'done' | 'skip' | 'outside') => void
  } = $props()
  let index = $state(-1), firstIndex = $state(-1), moving = false, disposed = false
  let anchor: HTMLElement | undefined, card = $state<HTMLElement>(), heading = $state<HTMLHeadingElement>()
  let rect = $state({ x: 0, y: 0, w: 0, h: 0 }), pos = $state({ x: 0, y: 0 })
  let step = $derived(tourSteps[kind][index])
  let resize: ResizeObserver

  function place() {
    if (!anchor || !card) return
    const r = anchor.getBoundingClientRect()
    const gap = 12, w = card.offsetWidth, h = card.offsetHeight
    const fit = (v: number, max: number) => Math.max(8, Math.min(v, max - 8))
    let x = r.left, y = r.bottom + gap
    if (innerWidth - r.right >= w + 2 * gap) {
      x = r.right + gap
      y = r.top
    } else if (r.left >= w + 2 * gap) {
      x = r.left - gap - w
      y = r.top
    } else if (innerHeight - r.bottom < h + 2 * gap) {
      y = r.top >= h + 2 * gap ? r.top - h - gap : innerHeight - h - gap
    }
    pos = { x: fit(x, innerWidth - w), y: fit(y, innerHeight - h) }
    rect = { x: r.left, y: r.top, w: r.width, h: r.height }
  }

  async function advance(direction: 1 | -1, initial = false) {
    if (moving || disposed) return
    moving = true
    const steps = tourSteps[kind]
    for (let i = index + direction; i >= 0 && i < steps.length; i += direction) {
      prepare(steps[i])
      await tick()
      if (disposed) return
      const target = [...document.querySelectorAll<HTMLElement>(steps[i].anchor)]
        .find(el => el.offsetWidth && el.offsetHeight && getComputedStyle(el).visibility !== 'hidden')
      if (!target) continue
      resize.disconnect()
      anchor = target
      target.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
      if (initial) firstIndex = i
      index = i
      await tick()
      if (disposed) return
      place()
      resize.observe(target)
      if (card) resize.observe(card)
      if (!initial || document.activeElement === document.body || document.activeElement?.closest('.help-button')) {
        heading?.focus({ preventScroll: true })
      }
      moving = false
      return
    }
    moving = false
    if (direction > 0) finish('done')
    else if (step) prepare(step)
  }

  function key(event: KeyboardEvent) {
    if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey) return
    const target = event.target instanceof Element ? event.target : undefined
    if (target?.closest('dialog[open]')) return
    if (event.key === 'Escape') finish('skip')
    else if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
    else if (event.key === 'ArrowRight') void advance(1)
    else if (event.key === 'ArrowLeft' && index > firstIndex) void advance(-1)
    else return
    event.preventDefault()
  }

  onMount(() => {
    resize = new ResizeObserver(() => {
      if (anchor && (!anchor.isConnected || !anchor.offsetWidth || !anchor.offsetHeight)) void advance(1)
      else place()
    })
    const outside = (event: MouseEvent) => {
      if (card && !event.composedPath().includes(card)) finish('outside')
    }
    document.addEventListener('click', outside, true)
    document.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    window.addEventListener('keydown', key)
    void advance(1, true)
    return () => {
      disposed = true
      resize.disconnect()
      document.removeEventListener('click', outside, true)
      document.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
      window.removeEventListener('keydown', key)
    }
  })
</script>

{#if step}
  <div class="highlight" aria-hidden="true" style:left={rect.x + 'px'} style:top={rect.y + 'px'}
    style:width={rect.w + 'px'} style:height={rect.h + 'px'}></div>
  <section class="coach" aria-label={tourTitles[kind]} bind:this={card}
    style:left={pos.x + 'px'} style:top={pos.y + 'px'}>
    <div class="progress" id="tour-progress"><strong>{tourTitles[kind]}</strong><span>{index + 1} / {tourSteps[kind].length}</span></div>
    {#key index}<h3 tabindex="-1" bind:this={heading} aria-describedby="tour-progress tour-description">{step.title}</h3>{/key}
    <p id="tour-description">{step.description}</p>
    <div class="controls">
      <button class="quiet" onclick={() => finish('skip')}>건너뛰기</button>
      <button disabled={index <= firstIndex} onclick={() => advance(-1)}>이전</button>
      <button class="primary" onclick={() => advance(1)}>{index === tourSteps[kind].length - 1 ? '마치기' : '다음'}</button>
    </div>
    <button class="forget" onclick={() => finish('done')}>다시 보지 않기</button>
  </section>
{/if}

<style>
  .highlight, .coach { position: fixed; }
  .highlight { z-index: 19; pointer-events: none; outline: 3px solid #2478ad; outline-offset: -2px; border-radius: 6px; }
  .coach { z-index: 20; width: min(330px, calc(100vw - 16px)); max-height: calc(100dvh - 16px); overflow: auto;
    background: var(--paper); color: var(--ink); padding: 17px 18px 10px; border: 1px solid var(--line);
    border-top: 3px solid #2478ad; border-radius: 8px; box-shadow: 0 8px 28px #14232c33; }
  .progress, .controls { display: flex; align-items: center; gap: 8px; }
  .progress { justify-content: space-between; color: var(--soft); font-size: 12px; }
  h3 { margin: 10px 0 4px; font-size: 18px; }
  h3:focus-visible { outline: 2px solid #357fad; outline-offset: 2px; border-radius: 2px; }
  p { color: var(--soft); line-height: 1.65; word-break: keep-all; overflow-wrap: anywhere; }
  .controls { margin-top: 14px; }
  .controls .quiet { margin-right: auto; padding-inline: 4px; }
  .forget { display: block; margin-top: 6px; border: 0; color: var(--soft); background: transparent;
    padding: 0 4px; text-decoration: underline; text-underline-offset: 3px; font-size: 12px; }
  @media (max-width: 959px) { button { min-height: 44px; } }
</style>
