<script lang="ts">
  import { untrack } from 'svelte'
  import { FieldError, mcpDraft, mcpEdits, type Runtime } from './runtime-forms'
  import type { RuntimeApi, Source } from './runtime-api'
  let {
    source,
    runtime,
    writable,
    adding,
    api,
    reload,
  }: {
    source: Source
    runtime: Runtime
    adding: boolean
    writable: boolean
    api: RuntimeApi
    reload: () => Promise<void>
  } = $props()
  let selected = $state(
    untrack(() => (adding ? '' : (Object.keys(source.config.mcp?.servers ?? {})[0] ?? ''))),
  )
  let draft = $state(untrack(() => mcpDraft(selected, source.config.mcp?.servers?.[selected])))
  let notice = $state(''),
    error = $state(''),
    bad = $state(''),
    busy = $state(false)
  const status = (id: string) =>
    (
      ({
        connected: '연결됨',
        disabled: '비활성',
        failed: '연결 실패',
        pending: '연결 중',
        needs_auth: '인증 필요',
      }) as Record<string, string>
    )[runtime.mcp.find((m) => m.name === id)?.status ?? ''] ?? '상태 미확인'
  let tools = $derived(runtime.tools.filter((t) => t.server === selected))
  function select(id: string) {
    selected = id
    draft = mcpDraft(id, source.config.mcp?.servers?.[id])
    notice = ''
    error = ''
    bad = ''
  }
  async function run(action: () => Promise<void>) {
    if (busy) return
    busy = true
    error = ''
    notice = ''
    bad = ''
    try {
      await action()
    } catch (e) {
      bad = e instanceof FieldError ? e.field : ''
      error = e instanceof Error ? e.message : '서버에 연결하지 못했습니다.'
    } finally {
      busy = false
    }
  }
  async function save() {
    if (!selected && Object.hasOwn(source.config.mcp?.servers ?? {}, draft.id))
      throw new FieldError('id', '이미 사용 중인 서버 ID입니다.')
    const id = draft.id
    await api.save(mcpEdits(draft, source.config.mcp?.servers?.[selected]))
    select(id)
    notice = 'MCP 서버를 저장했습니다.'
    void api.refresh().catch(() => {})
  }
  async function test() {
    if (mcpEdits(draft, source.config.mcp?.servers?.[selected]).length)
      throw new Error('변경한 설정을 먼저 저장하세요.')
    await api.request('native/mcp-test', 'POST', { id: selected, file: source.path })
    await api.refresh()
    notice = '연결 확인 · ' + status(selected)
  }
  async function remove() {
    if (!confirm(selected + ' MCP 서버를 삭제할까요?')) return
    await api.save([{ path: ['mcp', 'servers', selected], remove: true }])
    select(Object.keys(source.config.mcp?.servers ?? {})[0] ?? '')
    notice = 'MCP 서버를 삭제했습니다.'
    void api.refresh().catch(() => {})
  }
</script>

<div class="r-layout">
  <section class="r-list" aria-label="MCP 서버 목록">
    <header class="r-heading">
      <h1>MCP 서버</h1>
      <button aria-label="MCP 서버 추가" disabled={!writable || busy} onclick={() => select('')}>추가</button>
    </header>
    <p>프로젝트의 도구 서버와 연결 상태를 확인합니다.</p>
    {#each Object.entries(source.config.mcp?.servers ?? {}) as [id, m]}<button
        class="r-row"
        class:chosen={selected === id}
        disabled={busy}
        onclick={() => select(id)}
        ><span class="r-monogram server-icon">{m.type === 'local' ? '⌘' : '↗'}</span><span
          ><b>{id}</b><small>{m.type === 'local' ? '로컬' : '원격'} · {status(id)}</small></span
        ></button
      >{/each}
  </section>
  <section class="r-detail" aria-label="MCP 서버 편집">
    <header class="r-heading">
      <div>
        <h2>{selected || '새 MCP 서버'}</h2>
        <small class="r-mono">{source.path}</small>
      </div>
      <div class="r-actions">
        <button
          disabled={busy}
          onclick={() =>
            run(async () => {
              await reload()
              select(selected)
            })}>되돌리기</button
        >
        <button class="primary" disabled={!writable || busy} onclick={() => run(save)}>MCP 서버 저장</button>
      </div>
    </header>
    {#if error}<p class="r-error" role="alert">{error}</p>{/if}{#if notice}<p role="status" class="r-result">
        {notice}
      </p>{/if}
    <fieldset class="r-card" disabled={!writable || busy}>
      <div class="r-heading">
        <h3>연결 설정</h3>
        <label class="r-check"><input type="checkbox" bind:checked={draft.enabled} />서버 사용</label>
      </div>
      <div class="r-grid">
        <label
          >서버 ID<input
            disabled={!!selected}
            bind:value={draft.id}
            aria-invalid={bad === 'id'}
            placeholder="catalog"
          /></label
        >
        <label
          >전송 방식<select aria-label="전송 방식" bind:value={draft.type}
            ><option value="remote">원격 · HTTP</option><option value="local">로컬 · 표준 입출력</option
            ></select
          ></label
        >
        {#if draft.type === 'remote'}
          <label class="r-wide"
            >서버 URL<input
              bind:value={draft.url}
              aria-invalid={bad === 'url'}
              placeholder="https://server.example/mcp"
            /></label
          >
          <label class="r-wide"
            >Bearer 토큰 환경 변수<input
              bind:value={draft.env}
              aria-invalid={bad === 'env'}
              placeholder="선택 사항"
            /></label
          >
        {:else}
          <label class="r-wide"
            >실행 명령과 인수<textarea
              rows="4"
              bind:value={draft.command}
              aria-invalid={bad === 'command'}
              placeholder="첫 줄에 실행 파일, 다음 줄에 인수를 하나씩 입력하세요."
            ></textarea></label
          >
          <label class="r-wide"
            >작업 디렉터리<input bind:value={draft.cwd} placeholder="프로젝트 기준 경로" /></label
          >
          <label class="r-wide"
            >환경 변수 참조<textarea
              rows="2"
              aria-label="환경 변수 참조"
              bind:value={draft.environment}
              aria-invalid={bad === 'environment'}
              placeholder={'MCP_TOKEN={env:MCP_TOKEN}'}
            ></textarea></label
          >
        {/if}
      </div>
    </fieldset>
    <section class="r-card">
      <div class="r-heading">
        <h3>도구 목록</h3>
        <button disabled={!selected || busy || !writable} onclick={() => run(test)}>연결 확인</button>
      </div>
      <p>
        {selected
          ? status(selected) + ' · 도구 ' + tools.length + '개'
          : '서버를 저장한 뒤 연결을 확인하세요.'}
      </p>
      {#each tools as t}<div class="r-tool">
          <b class="r-mono">{t.tool}</b><small>{t.description}</small>
        </div>{/each}
    </section>
    {#if selected}<div>
        <button disabled={!writable || busy} onclick={() => run(remove)}>서버 삭제</button>
      </div>{/if}
  </section>
</div>
