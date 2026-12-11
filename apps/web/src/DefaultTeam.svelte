<script lang="ts">
  import type { Office } from '@agent-office/world/scene'
  import type { RuntimeApi } from './runtime-api'

  let { office, request, authorize = action => action(), disabled = false, refresh }: {
    office: Office
    request: RuntimeApi['request']
    authorize?: (action: () => void) => void
    disabled?: boolean
    refresh: () => Promise<void>
  } = $props()
  type Preview = {
    etag: string
    files: { id: string; partId: string; partName: string; path: string; status: 'create' | 'skip' }[]
  }
  type Result = { created: string[]; skipped: string[] }
  let dialog: HTMLDialogElement
  let preview = $state.raw<Preview>(), result = $state.raw<Result>()
  let busy = $state(false), error = $state('')
  const available = $derived(office.parts.some(part => part.memberIds.length < 5))
  const teams = $derived(office.parts.map(part => part.name.replace(/ 파트$/, '') + ' 5명').join(' · '))

  async function open() {
    if (busy || disabled) return
    dialog.showModal()
    await loadPreview()
  }
  async function loadPreview() {
    preview = undefined
    result = undefined
    error = ''
    busy = true
    try {
      preview = (await request<Preview>('native/default-team')).data
    } catch (e) {
      error = e instanceof Error ? e.message : '생성할 파일을 불러오지 못했습니다.'
    } finally {
      busy = false
    }
  }
  async function createTeam() {
    if (busy || !preview || disabled) return
    busy = true
    error = ''
    try {
      result = (await request<Result>('native/default-team', 'POST', { confirmed: true }, preview.etag)).data
      preview = undefined
      await refresh()
    } catch (e) {
      preview = undefined
      error = e instanceof Error ? e.message : '기본 팀을 만들지 못했습니다.'
    } finally {
      busy = false
    }
  }
</script>

{#if available}
  <button class="default-team" {disabled} onclick={() => authorize(open)}>
    기본 팀 만들기 ({teams})
  </button>
{/if}
<dialog bind:this={dialog} aria-labelledby="default-team-title" oncancel={e => { if (busy) e.preventDefault() }}>
  <h2 id="default-team-title">기본 팀 만들기</h2>
  {#if error}<p role="alert">{error}</p>{/if}
  {#if result}
    <p role="status">생성 {result.created.length}개 · 건너뜀 {result.skipped.length}개</p>
    <ul>
      {#each result.created as path}<li><span>생성</span><code>{path}</code></li>{/each}
      {#each result.skipped as path}<li><span>건너뜀</span><code>{path}</code></li>{/each}
    </ul>
  {:else if preview}
    <p>각 파트에 필요한 에이전트 파일을 만들고 자리를 배정합니다. 이미 사용 중인 ID는 건너뜁니다.</p>
    <ul aria-label="기본 팀 파일">
      {#each preview.files as file (file.path)}
        <li><span>{file.status === 'skip' ? '건너뜀' : '생성 예정'}</span><code>{file.path}</code></li>
      {:else}<li>생성할 기본 팀 파일이 없습니다.</li>{/each}
    </ul>
  {:else if busy}<p role="status">파일 목록을 불러오는 중…</p>{/if}
  <div class="actions">
    <button disabled={busy} onclick={() => dialog.close()}>{result ? '닫기' : '취소'}</button>
    {#if preview?.files.length}
      <button class="primary" disabled={busy || disabled} onclick={createTeam}>{busy ? '생성 중…' : '확인하고 만들기'}</button>
    {:else if error && !result}<button disabled={busy} onclick={loadPreview}>목록 다시 읽기</button>{/if}
  </div>
</dialog>

<style>
  .default-team { color: var(--ink); font-weight: 600; }
  dialog { width: 34rem; max-width: min(94vw, 34rem); max-height: 85dvh; overflow: auto; }
  h2 { margin: 0; }
  ul { list-style: none; margin: 1rem 0; padding: 0; }
  li { display: flex; gap: .75rem; padding: .4rem 0; align-items: baseline; border-block-start: 1px solid var(--line); }
  li span { flex: none; color: var(--soft); }
  code { overflow-wrap: anywhere; }
</style>
