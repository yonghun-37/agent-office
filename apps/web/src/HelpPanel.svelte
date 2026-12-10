<script lang="ts">
  import { tick } from 'svelte'
  import Icon from './Icon.svelte'
  import { projectLink } from './operations/routes'
  import { guideScreen, searchGuide, tourTitles, type TourKind } from './help-guide'

  let { path, kind, go, restart }: {
    path: string; kind: TourKind; go: (path: string) => void; restart: () => void
  } = $props()
  let panel: HTMLDialogElement, search = $state<HTMLInputElement>()
  let visible = $state(false), query = $state(''), items = $derived(searchGuide(path, query)), screen = $derived(guideScreen(path))

  export async function open() {
    query = ''
    visible = true
    await tick()
    panel.showModal()
    search?.focus()
    panel.querySelector('.topics')?.scrollTo(0, 0)
  }
</script>

<dialog bind:this={panel} aria-labelledby="help-title" class="help-panel" onclose={() => (visible = false)}
  onclick={(e) => { if (e.target === panel) {
    const r = panel.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) panel.close()
  } }}>
  {#if visible}<div class="help-head">
    <h2 id="help-title">도움말</h2>
    <button class="icon quiet" aria-label="도움말 닫기" onclick={() => panel.close()}><Icon name="close" /></button>
  </div>
  <label class="help-search"><Icon name="search" size={18} />
    <input type="search" aria-label="도움말 검색" placeholder="기능 이름이나 사용법 검색" bind:this={search} bind:value={query} />
  </label>
  {#if query.trim()}<p class="count" role="status">{items.length ? '검색 결과 ' + items.length + '개' : '검색 결과가 없습니다.'}</p>{/if}
  <div class="topics">
    {#each items as topic, i (topic.title)}
      {@const current = topic.screens?.includes(screen)}
      {#if current && i === 0}<h3 class="section-label">현재 화면</h3>
      {:else if !current && (i === 0 || items[i - 1].screens?.includes(screen))}<h3 class="section-label">기능 안내</h3>{/if}
      <article class:current>
        <h3>{topic.title}</h3>
        {#if topic.description}<p>{topic.description}</p>{/if}
        {#if topic.link && (topic.link !== screen || !topic.description)}
          <a href={projectLink(topic.link)} onclick={(e) => {
            if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
            e.preventDefault(); panel.close(); go(topic.link!)
          }}>{topic.title} 열기 <span aria-hidden="true">↗</span></a>
        {/if}
      </article>
    {/each}
  </div>
  <footer><button onclick={() => { panel.close(); restart() }}>{tourTitles[kind]} 다시 시작</button></footer>{/if}
</dialog>

<style>
  .help-panel { position: fixed; inset: 0 0 0 auto; width: min(440px, 100vw); max-width: 100vw; height: 100dvh;
    max-height: 100dvh; margin: 0; border: 0; border-inline-start: 1px solid var(--line); border-radius: 0;
    padding: 0; box-shadow: -8px 0 28px #14232c24; }
  .help-panel[open] { display: flex; flex-direction: column; }
  .help-head { flex: none; display: flex; justify-content: space-between; align-items: center; padding: max(20px, env(safe-area-inset-top)) 20px 12px; }
  .help-search { display: flex; align-items: center; gap: 9px; margin: 0 20px 14px; padding: 0 12px;
    border: 1px solid var(--line); border-radius: 6px; background: var(--ground); color: var(--soft); }
  .help-search:focus-within { outline: 2px solid #357fad; }
  .help-search input { border: 0; outline: 0; min-width: 0; padding: 9px 0; background: transparent; color: var(--ink); }
  .count { margin: 0 20px 8px; font-size: 13px; color: var(--soft); }
  .topics { flex: 1; min-height: 0; overflow: auto; padding: 0 20px 12px; }
  .section-label { color: var(--soft); font-size: 13px; margin: 10px 0 0; }
  article { padding: 14px 0; border-bottom: 1px solid var(--line); }
  article.current { margin-top: 6px; padding: 12px 14px; border: 0; border-inline-start: 3px solid var(--blue);
    background: var(--ground); }
  article h3 { margin: 0 0 4px; font-size: 16px; }
  article p { color: var(--soft); line-height: 1.65; word-break: keep-all; overflow-wrap: anywhere; }
  article a { display: inline-block; margin-top: 6px; color: var(--ink); font-weight: 500; text-underline-offset: 3px; }
  footer { padding: 12px 20px max(12px, env(safe-area-inset-bottom)); border-top: 1px solid var(--line); }
  @media (max-width: 959px) {
    button, input { min-height: 44px; }
    .help-head .icon { width: 44px; }
    article a { display: inline-flex; align-items: center; gap: 4px; min-height: 44px; }
  }
</style>
