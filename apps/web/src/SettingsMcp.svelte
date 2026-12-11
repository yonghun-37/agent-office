<script lang="ts">
  import CapabilityRow from './CapabilityRow.svelte'
  import ConfigSource from './ConfigSource.svelte'
  import { capabilityDisabled, capabilityPolicy, nativePermissionAction } from '@agent-office/opencode-adapter/permissions'
  import { projectAgentRows, mcpDraft, mcpEdits, mcpServerNames, mcpStatusLabel, ruleEffect, serverBlocked,
    type McpServer, type Runtime, type Tool } from './runtime-forms'
  import type { RuntimeApi, Source } from './runtime-api'

  let { source, runtime, writable, api }: {
    source?: Source
    runtime: Runtime
    writable: boolean
    api: RuntimeApi
  } = $props()
  let selected = $state<string>()
  let draft = $state(mcpDraft(''))
  let query = $state('')
  let addMenu = $state<HTMLDetailsElement>()
  let importOpen = $state(false)
  let input = $state('')
  let notice = $state('')
  let error = $state('')
  let busy = $state(false)
  const servers = $derived([...new Set([...mcpServerNames(runtime), ...Object.keys(source?.config.mcp?.servers ?? {})])].sort())
  const agents = $derived(projectAgentRows(runtime))
  const visible = $derived(servers.filter(id => [id, ...tools(id).map(tool => tool.tool)]
    .some(name => name.toLowerCase().includes(query.trim().toLowerCase()))))
  const status = (id: string) => runtime.mcp.find(server => server.name === id)?.status
  const stored = (id: string) => source?.config.mcp?.servers?.[id]
  const blocked = (id: string) => !!stored(id)?.disabled || serverBlocked(runtime, id)
  const tools = (id: string) => runtime.tools.filter(tool => tool.server === id).sort((a, b) => a.tool.localeCompare(b.tool))
  const enabledTool = (tool: Tool) => !capabilityDisabled(runtime.policies ?? [], capabilityPolicy('tool', tool.tool, tool.server))
  const used = (agent: Runtime['agents'][number], tool: Tool) => {
    const choice = ruleEffect(agent.permissions ?? [], nativePermissionAction(tool))
    return choice === 'allow' || choice === 'ask'
  }
  function edit(id: string) {
    selected = id
    draft = mcpDraft(id, stored(id))
    if (addMenu) addMenu.open = false
    importOpen = false
    notice = ''
    error = ''
  }
  async function run(action: () => Promise<void>) {
    if (busy) return
    busy = true
    notice = ''
    error = ''
    try { await action() } catch (e) {
      error = e instanceof Error ? e.message : 'MCP 서버를 저장할 수 없습니다.'
    } finally { busy = false }
  }
  async function save() {
    if (selected === undefined) return
    if (!selected && servers.includes(draft.id)) throw new Error('이미 사용 중인 서버 ID입니다.')
    const id = draft.id
    await api.save(mcpEdits(draft, stored(selected)))
    selected = id
    await api.refresh()
    notice = 'MCP 서버를 저장했습니다.'
  }
  async function check(id: string) {
    const { data } = await api.request<Runtime>('native/mcp-test', 'POST', { id, file: source?.path })
    await api.refresh()
    notice = '연결 확인 · ' + mcpStatusLabel(data.mcp.find(row => row.name === id)?.status)
  }
  async function checkDraft() {
    if (selected) return check(selected)
    mcpEdits(draft)
    const { data } = await api.request<{ count: number }>('native/mcp-test', 'POST', { id: draft.id, url: draft.url.trim() })
    notice = '연결 확인 · 도구 ' + data.count + '개'
  }
  async function remove(id: string) {
    if (!confirm(id + ' MCP 서버를 삭제할까요?')) return
    await api.save([{ path: ['mcp', 'servers', id], remove: true }])
    selected = undefined
    await api.refresh()
    notice = 'MCP 서버를 삭제했습니다.'
  }
  async function setServer(id: string, enabled: boolean) {
    if (enabled && stored(id)?.disabled) await api.save([{ path: ['mcp', 'servers', id, 'disabled'], remove: true }])
    await api.setCapabilities([{ kind: 'mcp', id, enabled }])
  }
  function readImport(value: string) {
    const data = JSON.parse(value) as McpServer & { id?: string }
    if (!data || typeof data.id !== 'string' || !['local', 'remote'].includes(data.type ?? ''))
      throw new Error('JSON에 id와 type을 입력하세요.')
    edit('')
    draft = mcpDraft(data.id, data)
  }
</script>

<div class="cap-toolbar">
  <input type="search" aria-label="MCP 서버 검색" bind:value={query} placeholder="서버 또는 도구 검색" />
  <div class="r-actions">
    <button disabled={busy} onclick={() => run(async () => { await api.refresh() })}>새로고침</button>
    <details class="cap-menu" bind:this={addMenu}>
      <summary class="cap-add" aria-disabled={!writable || !source}>+ 추가</summary>
      <div class="cap-menu-items">
        <button disabled={!writable || !source} onclick={() => edit('')}>서버 만들기</button>
        <button disabled={!writable || !source} onclick={() => { selected = undefined; importOpen = true; if (addMenu) addMenu.open = false }}>JSON 가져오기</button>
      </div>
    </details>
  </div>
</div>

{#if error}<p class="r-error" role="alert">{error}</p>{/if}
{#if notice}<p class="r-result" role="status">{notice}</p>{/if}
{#if importOpen}
  <form class="r-card" onsubmit={(e) => { e.preventDefault(); void run(async () => readImport(input)) }}>
    <h3>MCP 서버 JSON 가져오기</h3>
    <label>JSON 파일<input type="file" accept=".json,application/json" onchange={(e) => {
      const file = e.currentTarget.files?.[0]
      if (file) void run(async () => {
        if (file.size > 1048576) throw new Error('1MB 이하의 JSON 파일을 선택하세요.')
        input = await file.text()
      })
    }} /></label>
    <label>JSON 붙여넣기<textarea rows="4" bind:value={input} placeholder={'{"id":"catalog","type":"remote","url":"https://example.com/mcp"}'} required></textarea></label>
    <div class="r-actions"><button class="primary" disabled={busy}>검토하기</button><button type="button" onclick={() => importOpen = false}>닫기</button></div>
  </form>
{/if}
{#if selected !== undefined}
  <form class="r-card" aria-label="MCP 서버 편집" onsubmit={(e) => { e.preventDefault(); void run(save) }}>
    <h3>{selected || '새 MCP 서버'}</h3>
    <fieldset disabled={!writable || busy} class="r-grid">
      <label>서버 ID<input bind:value={draft.id} disabled={!!selected} placeholder="catalog" required /></label>
      <label>전송 방식<select bind:value={draft.type}><option value="remote">원격 · HTTP</option><option value="local">로컬 · 표준 입출력</option></select></label>
      {#if draft.type === 'remote'}
        <label class="r-wide">서버 URL<input bind:value={draft.url} placeholder="https://server.example/mcp" required /></label>
        <label class="r-wide">Bearer 토큰 환경 변수<input bind:value={draft.env} placeholder="선택 사항" /></label>
      {:else}
        <label class="r-wide">실행 명령과 인수<textarea rows="3" bind:value={draft.command} required></textarea></label>
        <label>작업 디렉터리<input bind:value={draft.cwd} placeholder="프로젝트 기준 경로" /></label>
        <label>환경 변수 참조<textarea rows="2" bind:value={draft.environment}></textarea></label>
      {/if}
    </fieldset>
    <div class="r-actions">
      <button class="primary" disabled={!writable || busy}>MCP 서버 저장</button>
      <button type="button" disabled={!writable || busy || (selected ? blocked(selected) : draft.type !== 'remote' || !!draft.env)} onclick={() => run(checkDraft)}>연결 확인</button>
      <button type="button" onclick={() => selected = undefined}>닫기</button>
    </div>
  </form>
{/if}

<section class="r-card" aria-label="MCP 서버 목록">
  {#each visible as id (id)}
    {@const rows = tools(id)}
    {@const server = runtime.mcp.find(server => server.name === id)}
    {@const state = server?.status}
    <CapabilityRow name={id}
      detail={rows.length ? '도구 ' + rows.length + '개' + (rows.some(row => row.source === 'live') ? '' : ' · 마지막 확인') :
        state === 'connected' ? '도구 목록 미확인' : undefined}
      status={blocked(id) ? '비활성' : mcpStatusLabel(state)} usage={blocked(id) ? 0 : agents.filter(agent => rows.some(tool => enabledTool(tool) && used(agent, tool))).length}
      enabled={!blocked(id)} disabled={!writable || !source || busy}
      toggle={on => run(() => setServer(id, on))}>
      {#snippet children()}
        {#if server?.type === 'local' || server?.type === 'remote'}<small>
          {server.type === 'local' ? '로컬 · 표준 입출력' : '원격 · HTTP'}
        </small>{/if}
        {#if server?.origin}<ConfigSource origin={server.origin} endpoint="/api/mcp" />{/if}
        {#each rows as tool (tool.tool)}
          <CapabilityRow name={tool.tool} detail={tool.description} enabled={enabledTool(tool)}
            disabled={!writable || !source || busy || blocked(id)}
            toggle={on => run(() => api.setCapabilities([{ kind: 'tool', id: tool.tool, server: id, enabled: on }]))} />
        {:else}
          <small>{state === 'connected' ? (runtime.registry ? '연결됐지만 공개된 도구가 없습니다.' : '연결은 확인됐습니다. 인벤토리에서 도구 목록을 받으면 여기에 표시됩니다.') : '서버가 연결되면 도구가 표시됩니다.'}</small>
        {/each}
      {/snippet}
      {#snippet menu()}
        <button disabled={!writable || busy || !stored(id)} onclick={() => edit(id)}>편집</button>
        <button disabled={!writable || busy || blocked(id)} onclick={() => run(() => check(id))}>연결 확인</button>
        <button disabled={!writable || busy || !stored(id)} onclick={() => run(() => remove(id))}>삭제</button>
      {/snippet}
    </CapabilityRow>
  {:else}<p>{query ? '검색 결과가 없습니다.' : 'MCP 서버를 추가해 에이전트에서 사용할 도구를 연결하세요.'}</p>{/each}
</section>
