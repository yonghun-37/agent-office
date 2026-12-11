<script lang="ts">
  import { request } from '../api'
  import { apiUrl } from '../operations/routes'
  import { artifactResource, fileSize, fileStyle, isHtmlArtifact, type Card } from './cards'
  let { files, password = '', shared = true, compact = false, memberName, viewReport }: {
    files: Card[]
    password?: string
    shared?: boolean
    compact?: boolean
    memberName?: (member: string) => string
    viewReport: (file: Card) => void
  } = $props()
  const icons: Record<string, string> = {
    code: 'm8 8-4 4 4 4m8-8 4 4-4 4m-3-12-2 16',
    image: 'M3 4h18v16H3z M3 17l5-5 3 3 4-5 6 7 M7 8h.1',
    table: 'M3 4h18v16H3z M3 9h18 M3 14h18 M10 9v11',
    slides: 'M3 4h18v13H3z M12 17v4m-4 0 4-3 4 3',
    document: 'M5 3h9l5 5v13H5z M14 3v6h5 M8 13h8 M8 17h6',
  }
  let pending = $state('')
  let feedback = $state.raw<{ id: string; message: string }>()
  async function run(file: Card, action: 'pc' | 'reveal') {
    if (pending) return
    pending = file.id
    feedback = undefined
    try {
      await request(artifactResource(file) + '/' + action, 'POST', {}, password)
    } catch (e) {
      feedback = { id: file.id, message: e instanceof Error ? e.message : '프로그램을 열지 못했습니다.' }
    } finally {
      pending = ''
    }
  }
</script>


{#snippet heading(file: Card)}
  {@const style = fileStyle(file)}
  <div class="artifact-heading">
    <span class="artifact-icon" data-icon={style.icon}>
      <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"
        stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={icons[style.icon]} /></svg>
    </span>
    <div class="artifact-title">
      <strong>{file.name}</strong>
      <small>
        {style.label}{#if shared && file.size !== undefined} · {fileSize(file.size)}{/if}{#if shared && file.member}
          · {memberName?.(file.member) || file.member}
        {/if}
      </small>
    </div>
  </div>
{/snippet}

{#snippet actions(file: Card)}
  <div class="artifact-actions">
    {#if isHtmlArtifact(file.name)}
      <button class="artifact-open" onclick={() => viewReport(file)}>보기</button>
    {:else}
      <a class="artifact-open" href={apiUrl(artifactResource(file) + '/open')} target="_blank" rel="noopener">열기</a>
    {/if}
    <a href={apiUrl(artifactResource(file) + '/download')} download={file.name}>다운로드</a>
  </div>
  {#if password && (file.local || file.reveal)}
    <div class="artifact-actions device">
      {#if file.local}<button disabled={!!pending} onclick={() => run(file, 'pc')}>PC에서 열기</button>{/if}
      {#if file.reveal}<button disabled={!!pending} onclick={() => run(file, 'reveal')}>폴더에서 보기</button>{/if}
    </div>
  {/if}
  {#if feedback?.id === file.id}<small role="alert">{feedback.message}</small>{/if}
{/snippet}

<div class="artifact-cards" class:compact role="group" aria-label={compact ? '대화 산출물 목록' : '답변 산출물'}>
  {#each files as file (file.id)}
    <article class="artifact-card" aria-label={file.name}>
      {#if compact && shared && file.available}
        <details>
          <summary>{@render heading(file)}</summary>
          <div class="inventory-actions">{@render actions(file)}</div>
        </details>
      {:else}
        {@render heading(file)}
        {#if shared && file.available}
          {#if file.preview}<div class="artifact-preview"><pre>{file.preview}</pre></div>{/if}
          {@render actions(file)}
        {/if}
      {/if}
    </article>
  {/each}
</div>

<style>
  .artifact-cards {
    width: 100%;
    min-width: 0;
    display: flex;
    align-items: stretch;
    gap: 8px;
    overflow-x: auto;
    padding: 3px 2px 7px;
    scroll-snap-type: x proximity;
    overscroll-behavior-x: contain;
  }
  .artifact-card {
    flex: 0 0 min(232px, 88%);
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px;
    border: 1px solid var(--line);
    border-radius: 9px;
    background: var(--paper);
    scroll-snap-align: start;
    overflow-wrap: anywhere;
  }
  .compact { display: grid; padding: 0; overflow: visible; }
  .artifact-heading { display: flex; align-items: center; gap: 9px; min-width: 0; }
  .artifact-icon {
    flex: none;
    display: grid;
    place-items: center;
    width: 36px;
    height: 39px;
    border-radius: 5px;
    color: var(--soft);
    background: var(--ground);
  }
  .artifact-icon[data-icon='code'] { color: var(--ink); background: var(--sel); }
  .artifact-title { min-width: 0; }
  .artifact-title strong { display: block; font-size: 13px; }
  .artifact-card small { color: var(--soft); font-size: 11px; }
  .compact .artifact-card { padding: 6px 8px; }
  .compact summary { display: flex; align-items: center; justify-content: space-between; gap: 8px; cursor: pointer; }
  .compact summary::after { content: '⌄'; padding: 0 6px; color: var(--soft); }
  .compact details[open] summary::after { transform: rotate(180deg); }
  .compact summary::-webkit-details-marker { display: none; }
  .compact summary:focus-visible { outline: 2px solid var(--blue); }
  .inventory-actions { display: grid; gap: 4px; margin-top: 6px; }
  .artifact-preview {
    padding: 6px 8px;
    background: var(--ground);
    color: var(--soft);
    border-radius: 4px;
  }
  .artifact-preview pre {
    margin: 0;
    font: 11px/1.5 ui-monospace, monospace;
    white-space: pre-wrap;
    overflow: hidden;
    max-height: 4.5em;
  }
  .artifact-actions { display: flex; flex-wrap: wrap; gap: 4px 6px; margin-top: auto; }
  .artifact-actions :is(a, button) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 32px;
    padding: 3px 9px;
    font-size: 12px;
    font-weight: 500;
    text-decoration: none;
    color: var(--ink);
    border: 1px solid var(--line);
    border-radius: 5px;
  }
  .artifact-actions .artifact-open { background: var(--blue); border-color: var(--blue); color: #fff; }
  .device { border-top: 1px solid var(--line); padding-top: 4px; margin: 0; }
  .device button { border: 0; background: transparent; padding-inline: 3px; color: var(--soft); }
  .device button:hover { text-decoration: underline; }
  @media (max-width: 959px) {
    .artifact-actions :is(a, button), .compact summary { min-height: 44px; }
  }
</style>
