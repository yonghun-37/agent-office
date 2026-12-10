<script lang="ts">
  import { api } from '../api'
  import { apiUrl, projectLink, replayPath } from '../operations/routes'
  import { artifactPath } from '../artifacts/cards'

  interface Entry {
    id: string
    kind: 'tool' | 'delegation'
    name: string
    member: string
    created?: number
    place?: string
    status?: string
    lot?: string
    input?: string
    output?: string
    resources?: string[]
    resourceCount?: number
    file?: { name: string; path?: string; id?: string }
  }
  let { root, answer, shared, memberName, locate, revision }: {
    root: string; shared: boolean; answer?: { sessionID: string; messageID: string }
    revision?: unknown
    memberName?: (member: string) => string
    locate?: (id: string) => void
  } = $props()
  let rows = $state.raw<Entry[]>([]), loading = $state(true), error = $state(''), attempt = $state(0)
  $effect(() => {
    const id = root
    const query = answer ? '?' + new URLSearchParams({ session: answer.sessionID, message: answer.messageID }) : ''
    if (!answer) void revision
    void shared
    void attempt
    let current = true
    rows = []
    error = ''
    loading = !!id
    if (id) api<{ rows: Entry[] }>('evidence/' + encodeURIComponent(id) + query)
      .then(data => { if (current) rows = data.rows })
      .catch(e => { if (current) error = e.message })
      .finally(() => { if (current) loading = false })
    return () => { current = false }
  })
  const clock = new Intl.DateTimeFormat('ko-KR', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })
</script>

{#snippet excerpt(label: string, value: string)}
  {#if value.length > 160}
    <details><summary>{label} · 펼치기</summary><pre>{value}</pre></details>
  {:else}
    <div class="excerpt"><strong>{label}</strong><pre>{value}</pre></div>
  {/if}
{/snippet}

<section class="evidence" aria-label="답변 근거">
  {#if loading}<p role="status">근거를 불러오는 중…</p>
  {:else if error}<p role="alert">{error} <button onclick={() => attempt++}>다시 시도</button></p>
  {:else if !rows.length}<p>{answer ? '이 답변에 기록된 근거가 없습니다.' : '이 대화에 기록된 근거가 없습니다.'}</p>
  {:else}
    {#if !shared}<p>비공개 모드에서는 이름과 유형만 표시합니다.</p>{/if}
    <ol aria-label="사용된 근거">
      {#each rows as entry (entry.id)}
        <li>
          <header><strong>{entry.name}</strong><span>{memberName?.(entry.member) || entry.member || '에이전트'}</span></header>
          {#if shared}
            {#if entry.input}{@render excerpt('입력 인자', entry.input)}{/if}
            {#if entry.output}{@render excerpt('출력 발췌', entry.output)}{/if}
          {/if}
          {#if entry.file}<div class="reference"><b>읽은 파일</b>
            {#if shared && entry.file.id}<a href={apiUrl(artifactPath(root) + '/' + entry.file.id + '/open')}
              target="_blank" rel="noopener">{entry.file.path ?? entry.file.name}</a>
            {:else}{shared ? entry.file.path ?? entry.file.name : entry.file.name}{/if}
          </div>{/if}
          {#if entry.resourceCount}
            <div class="reference"><b>웹·MCP 리소스</b>
              {#if shared && entry.resources?.length}{#each entry.resources as uri}<code>{uri}</code>{/each}
              {:else}{entry.resourceCount}건{/if}
            </div>
          {/if}
          {#if shared && entry.created !== undefined}
            <footer>
              <a href={projectLink(replayPath(root, entry.lot, entry.created))}>타임라인 · {clock.format(entry.created)}</a>
              {#if locate && (entry.place || entry.member)}
                <button onclick={() => locate?.(entry.place || 'agent/' + entry.member)}>현장 위치</button>
              {/if}
            </footer>
          {/if}
        </li>
      {/each}
    </ol>
  {/if}
</section>

<style>
  .evidence { min-width: 0; overflow-wrap: anywhere; }
  ol { list-style: none; padding: 0; margin: 0; display: grid; gap: 10px; }
  li { min-width: 0; padding: 12px; border: 1px solid var(--line); border-radius: 8px; background: var(--ground); }
  header, footer, .reference { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
  header { justify-content: space-between; }
  header span, footer a, .reference b, .excerpt strong { font-size: 12px; color: var(--soft); }
  details, .reference, .excerpt, footer { margin-top: 6px; }
  summary { cursor: pointer; font-size: 13px; }
  pre { white-space: pre-wrap; overflow-wrap: anywhere; margin: 2px 0; font: 12px/1.5 ui-monospace, monospace; }
  footer a, footer button, summary, .reference a { align-content: center; min-height: 32px; }
  footer button { font-size: 12px; }
  @media (max-width: 959px) { footer a, footer button, summary, .reference a { min-height: 44px; } }
</style>
