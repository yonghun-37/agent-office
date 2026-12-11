<script lang="ts">
  import { onMount } from 'svelte'
  import { apiUrl } from '../operations/routes'
  import { artifactResource, type ReportReference } from './cards'

  let { report, author, part, close, showEvidence }: {
    report: ReportReference
    author?: string
    part?: string
    close: () => void
    showEvidence?: (root: string, answer: { sessionID: string; messageID: string }) => void
  } = $props()
  let dialog: HTMLDialogElement
  let titleId = $props.id()
  const clock = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short' })
  let base = $derived(apiUrl(artifactResource(report)))
  const evidence = () => {
    dialog.close()
    showEvidence?.(report.root, { sessionID: report.sessionID, messageID: report.messageID })
  }
  onMount(() => {
    dialog.showModal()
    return () => dialog.close()
  })
</script>

<dialog class="report-viewer" bind:this={dialog} aria-labelledby={titleId} onclose={close}>
  <header>
    <div class="heading">
      <h2 id={titleId}>{report.name}</h2>
      <div class="details">
        {#if author || report.member}<span>{author || report.member}</span>{/if}
        {#if part}<span>{part}</span>{/if}
        <time datetime={new Date(report.created).toISOString()}>{clock.format(report.created)}</time>
      </div>
    </div>
    <button aria-label="리포트 닫기" onclick={() => dialog.close()}>닫기</button>
  </header>
  <div class="actions">
    <a href={base + '/view'} target="_blank" rel="noopener noreferrer">새 탭에서 열기</a>
    <a href={base + '/download'} download={report.name}>다운로드</a>
    {#if showEvidence}<button onclick={evidence}>근거 보기</button>{/if}
  </div>
  <iframe title={report.name} src={base + '/view'} sandbox="allow-scripts" referrerpolicy="no-referrer"></iframe>
</dialog>

<style>
  .report-viewer {
    box-sizing: border-box;
    width: min(1120px, calc(100% - 32px));
    height: calc(100dvh - 32px);
    max-width: none;
    max-height: none;
    margin: auto;
    padding: 0;
    overflow: hidden;
  }
  .report-viewer[open] { display: flex; flex-direction: column; }
  header, .actions { padding: 10px clamp(10px, 2.5vw, 20px); flex: none; }
  header { display: flex; align-items: start; justify-content: space-between; gap: 10px; }
  .heading { min-width: 0; }
  h2 { margin: 0; font-size: 1.08rem; overflow-wrap: anywhere; }
  .details { display: flex; flex-wrap: wrap; gap: 2px 14px; color: var(--soft); font-size: .8rem; margin-top: 4px; overflow-wrap: anywhere; }
  .actions { display: flex; gap: 6px; flex-wrap: wrap; padding-top: 0; border-bottom: 1px solid var(--line); }
  .actions a, button {
    display: inline-flex;
    align-items: center;
    min-height: 38px;
    padding: 4px 9px;
    border: 1px solid var(--line);
    border-radius: 5px;
    color: var(--ink);
    font-size: .8rem;
    text-decoration: none;
  }
  .actions a:hover, button:hover { background: var(--sel); }
  iframe { display: block; width: 100%; min-height: 0; flex: 1; border: 0; background: var(--paper); }
  @media (max-width: 600px) {
    .report-viewer { inset: 0; width: 100%; height: 100dvh; border: 0; border-radius: 0; }
    .actions a, button { min-height: 44px; }
  }
</style>
