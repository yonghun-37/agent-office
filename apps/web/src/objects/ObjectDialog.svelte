<script lang="ts">
  import { onMount } from 'svelte'
  import type { OfficeObjectAction } from '@agent-office/scene/office-objects'
  import type { Office } from '@agent-office/world/scene'
  import type { Session } from '../api'
  import EvidenceViewer from '../evidence/EvidenceViewer.svelte'
  import ReportViewer from '../artifacts/ReportViewer.svelte'
  import type { ReportReference } from '../artifacts/cards'
  import OutputPanel from './OutputPanel.svelte'

  let { mode, board, sessions, active, answer, office, password, revision, close, switchBoard, locate, showEvidence }: {
    mode: OfficeObjectAction
    board: boolean
    sessions: Session[]
    active: string
    answer?: { sessionID: string; messageID: string }
    office: Office
    password: string
    revision: unknown
    close: () => void
    switchBoard: (mode: 'dashboard' | 'evidence') => void
    locate: (id: string) => void
    showEvidence: (root: string, answer: { sessionID: string; messageID: string }) => void
  } = $props()
  const titles = { dashboard: '회의실 대시보드', library: '문서 라이브러리', evidence: '근거 보기', reports: '리포트 보드' }
  const memberName = (member: string) => office.avatars['agent/' + member.replace(/^agent\//, '')]?.displayName ?? member
  let selected = $state.raw<{ report: ReportReference; part?: string }>()
  $effect(() => {
    if (!office.display.shareText) selected = undefined
  })
  let dialog: HTMLDialogElement
  onMount(() => {
    dialog.showModal()
    return () => dialog.close()
  })
</script>

<dialog class="office-object-dialog" bind:this={dialog} aria-labelledby="office-object-title" onclose={close}>
  <header>
    <h2 id="office-object-title">{titles[mode]}</h2>
    <button aria-label="닫기" onclick={() => dialog.close()}>닫기</button>
  </header>
  {#if board}
    <nav aria-label="근거 보드">
      <button aria-pressed={mode === 'evidence'} onclick={() => switchBoard('evidence')}>근거 보기</button>
      <button aria-pressed={mode === 'dashboard'} onclick={() => switchBoard('dashboard')}>대시보드 열기</button>
    </nav>
  {/if}
  <div class="object-body">
    {#key office.display.shareText}
      {#if mode === 'evidence'}
        {#if active}
          <EvidenceViewer root={active} shared={office.display.shareText} {answer} {locate} {revision} {memberName} />
        {:else}<p>확인할 대화가 없습니다.</p>{/if}
      {:else}
        <OutputPanel {mode} {sessions} {active} shared={office.display.shareText} {revision} {password}
          viewReport={(report, part) => (selected = { report, part })} />
      {/if}
    {/key}
  </div>
</dialog>
{#if selected && office.display.shareText}
  <ReportViewer report={selected.report} part={selected.part}
    author={selected.report.member && memberName(selected.report.member)}
    close={() => (selected = undefined)} {showEvidence} />
{/if}

<style>
  dialog.office-object-dialog {
    padding: 0;
    width: min(720px, calc(100vw - 24px));
    max-width: calc(100vw - 24px);
    max-height: min(84dvh, 900px);
    box-shadow: 0 18px 60px #17242140;
  }
  dialog[open] { display: flex; flex-direction: column; }
  header { display: flex; align-items: center; justify-content: space-between; gap: 16px;
    flex: none; padding: 12px 18px; border-bottom: 1px solid var(--line); }
  h2 { margin: 0; font-size: 1.13rem; }
  nav { display: flex; flex: none; gap: 6px; padding: 12px 18px 0; }
  nav [aria-pressed=true] { border-color: var(--copper); color: var(--copper); }
  .object-body { padding: 16px 18px; overflow: auto; min-height: 0; overflow-wrap: anywhere; }
  button { min-height: 38px; }
  @media (pointer: coarse) { button { min-height: 44px; } }
</style>
