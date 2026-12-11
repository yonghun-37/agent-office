<script lang="ts">
  import { addPartMember, nextMemberPart, removePartMember } from '@agent-office/world/routing'
  import { onMount } from 'svelte'
  import { previewTool, type Office } from '@agent-office/world/scene'
  import { ApiError } from './api'
  import type { AgentSources } from './part-roster'
  import McpTools from './McpTools.svelte'
  import DefaultTeam from './DefaultTeam.svelte'
  import AvatarForm from './AvatarForm.svelte'
  import {
    editableToolActions,
    nativePermissionAction,
    rulesForLevel,
    setToolEffects,
    startsWithFullPermissions,
    type Rule,
  } from '@agent-office/opencode-adapter/permissions'
  import PermissionConfirmation from './PermissionConfirmation.svelte'
  import PermissionRules from './PermissionRules.svelte'
  import {
    FieldError,
    agentDraft,
    agentEdits,
    allows,
    expandPrompt,
    modelChoices,
    mcpServerNames,
    nativeModel,
    ruleEffect,
    officeAppearance,
    officeAssignment,
    type AgentMetadata,
    type Appearance,
    type Runtime,
    type Tool,
  } from './runtime-forms'
  import type { RuntimeApi, Source } from './runtime-api'
  let {
    source,
    runtime,
    writable,
    api,
    office,
    saveOffice,
    refreshOffice,
    officeEtag,
    officeConflict,
  }: {
    source: Source
    runtime: Runtime
    writable: boolean
    api: RuntimeApi
    office: Office
    refreshOffice: () => Promise<void>
    officeEtag: string
    officeConflict: () => void
    saveOffice: (office: Office, expected?: string) => Promise<string>
  } = $props()
  interface AgentDoc {
    metadata: AgentMetadata
    prompt: string
    template?: string
    path: string | null
  }
  type Entry = { id: string; path?: string }
  const actorKey = (e: Entry) => 'agent/' + e.id
  const sections = [
    ['basic', '기본 정보'],
    ['model', '모델'],
    ['tools', '도구'],
    ['permissions', '권한'],
    ['prompt', '프롬프트'],
    ['appearance', '외형'],
  ] as const
  type Section = (typeof sections)[number][0]
  let section = $state<Section>('basic')
  function showSection(next: Section) {
    section = next
    const url = new URL(location.href)
    url.hash = next === 'basic' ? '' : next
    history.replaceState(history.state, '', url)
  }
  const toolDecisions = [
    { effect: 'allow', label: '허용' },
    { effect: 'ask', label: '확인' },
    { effect: 'deny', label: '거부' },
  ] as const
  const colors = ['#155d91', '#2f8059', '#9c4829', '#8c731f', '#6a5ba8']
  let entries = $state.raw<Entry[]>([]),
    selected = $state<Entry>({ id: '' }),
    sourceMeta = $state.raw<AgentMetadata>({}),
    etag = $state('"missing"')
  let draft = $state(agentDraft('')),
    look = $state<Appearance>({ displayName: '', preset: 'generic', desk: '', gowning: 'random' }),
    confirmationToken = $state(''),
    originalLook = $state(''),
    originalPrompt = $state(''),
    originalTemplate = $state(''),
    partId = $state(''),
    originalPart = $state(''),
    sourcePath = $state('')
  let busy = $state(false),
    notice = $state(''),
    error = $state(''),
    bad = $state(''),
    loading = $state(true),
    query = $state('')
  let locked = $derived(!writable || !!(selected.id && !selected.path))
  let confirmation: ReturnType<typeof PermissionConfirmation>
  let fullPermissions = $derived(startsWithFullPermissions(draft.permissions))
  let toolEditsDisabled = $derived(locked || busy || loading || fullPermissions)
  let editableActions = $derived(editableToolActions(runtime.tools))
  const mcpServers = $derived(mcpServerNames(runtime))
  const toolDisclosures: Record<string, ReturnType<typeof McpTools> | undefined> = Object.create(null)
  let toolList = $derived(
    runtime.tools
      .filter((t) => t.server)
      .map((t) => {
        const p = previewTool(office, t, draft.id)
        return {
          id: nativePermissionAction(t),
          activity: office.activities[p.activity]?.label,
        }
      }),
  )
  let effectiveRules = $derived([...(source.config.permissions ?? []), ...draft.permissions])
  let checked = $derived(toolList.filter((t) => allows(effectiveRules, t.id)))
  let modelList = $derived(
    modelChoices(source.config, runtime.models).filter((id) =>
      id.toLowerCase().includes(query.toLowerCase()),
    ),
  )
  let selectedPart = $derived(office.parts.find(p => p.id === partId))
  let desks = $derived(
    Object.entries(office.world.items).filter(([, item]) =>
      ['workstation', 'desk'].includes(item.type) && item.capabilities.includes('seat') &&
      item.room === selectedPart?.areaId &&
      (!item.deskOwner || item.deskOwner === actorKey(selected)),
    ),
  )
  let compiled = $derived(
    expandPrompt(draft.prompt, {
      team: office.display.titles.teamName || '분석팀',
      tools: checked.map((t) => t.id).join(', '),
      activities: [...new Set(checked.map((t) => t.activity))].join(', '),
    }),
  )
  let fullPreview = $derived({
    ...sourceMeta,
    description: draft.description,
    mode: draft.mode || '상속',
    model: draft.model || nativeModel(source.config.model) || '상속',
    request: {
      ...sourceMeta.request,
      body: {
        ...sourceMeta.request?.body,
        ...(draft.temperature !== ''
          ? { temperature: Number(draft.temperature) }
          : { temperature: undefined }),
      },
    },
    permissions: effectiveRules,
    system: compiled,
    office: look,
  })
  const agentPath = (e: Entry) =>
    'native/agents/' +
    e.id.split('/').map(encodeURIComponent).join('/') +
    '?folder=' +
    (e.path?.startsWith('.opencode/agent/') ? 'agent' : 'agents')
  async function list() {
    const { files, ids } = (await api.request<AgentSources>('native/agents')).data
    const paths = new Map<string, string>()
    for (const path of files) {
      const id = path.replace(/^\.opencode\/agents?\//, '').replace(/\.md$/, '')
      if (!paths.has(id)) paths.set(id, path)
    }
    entries = ids.map(id => ({ id, path: paths.get(id) }))
  }
  async function select(e: Entry, nextSection: Section = section, remember = false) {
    busy = true
    error = ''
    notice = ''
    bad = ''
    query = ''
    try {
      let meta: AgentMetadata = {},
        prompt = '',
        template: string | undefined,
        path = '',
        version = '"missing"'
      if (e.path) {
        const r = await api.request<AgentDoc>(agentPath(e))
        meta = r.data.metadata ?? {}
        prompt = r.data.prompt ?? ''
        template = r.data.template
        path = r.data.path ?? ''
        version = r.etag
      } else if (e.id) {
        meta = { ...runtime.agents.find((a) => a.id === e.id), ...source.config.agents?.[e.id] }
        prompt = (meta as AgentMetadata & { system?: string }).system ?? ''
      }
      selected = e
      sourceMeta = meta
      etag = version
      originalPrompt = prompt
      originalTemplate = template ?? prompt
      sourcePath = path
      confirmationToken = ''
      draft = agentDraft(e.id, meta, originalTemplate, !e.id)
      if (!e.id) draft.permissions = rulesForLevel('read', runtime.tools)
      look = officeAppearance(office, actorKey(e))
      partId = office.parts.find(p => p.memberIds.includes(actorKey(e)))?.id ?? nextMemberPart(office)?.id ?? office.parts[0]?.id ?? ''
      originalPart = partId
      if (remember) rememberActor(e)
      showSection(nextSection)
      originalLook = JSON.stringify(look)
    } catch (e) {
      error = e instanceof Error ? e.message : '원본을 불러오지 못했습니다.'
    } finally {
      busy = false
    }
  }
  function rememberActor(e: Entry) {
    const url = new URL(location.href)
    if (e.id) url.searchParams.set('actor', actorKey(e))
    else url.searchParams.delete('actor')
    history.replaceState(history.state, '', url)
  }
  async function open() {
    try {
      await list()
      const requested = sections.find(([id]) => '#' + id === location.hash)?.[0] ?? 'basic'
      const savedActor = new URL(location.href).searchParams.get('actor')
      const remembered = entries.find((e) => actorKey(e) === savedActor)
      const customized = requested === 'appearance' ? entries.find(e => office.avatars[actorKey(e)]) : undefined
      await select(remembered ?? customized ?? entries[0] ?? { id: '' }, requested, !!savedActor && !remembered)
    } catch (e) {
      error = e instanceof Error ? e.message : '목록을 불러오지 못했습니다.'
    } finally {
      loading = false
    }
  }
  onMount(() => {
    void open()
  })
  async function refreshTools() {
    busy = true
    error = ''
    try {
      await api.refresh()
    } catch (e) {
      error = e instanceof Error ? e.message : '도구 목록을 불러오지 못했습니다.'
    } finally {
      busy = false
    }
  }
  function setAllToolsExpanded(expanded: boolean) {
    for (const server of mcpServers) toolDisclosures[server]?.setExpanded(expanded)
  }
  function toolDecision(tool: Tool) {
    return fullPermissions ? 'allow' : ruleEffect(effectiveRules, nativePermissionAction(tool))
  }
  function permissionSummary(tools: Tool[]) {
    const counts = { allow: 0, ask: 0, deny: 0, inherited: 0 }
    for (const tool of tools) counts[toolDecision(tool) ?? 'inherited']++
    const decisions = toolDecisions.map(({ effect, label }) => label + ' ' + counts[effect])
    if (counts.inherited) decisions.push('상속 ' + counts.inherited)
    return decisions.join(' · ')
  }
  async function refreshTeam() {
    await refreshOffice()
    await list()
    if (!selected.id && entries[0]) await select(entries[0], 'basic', true)
    await api.refresh()
  }
  function editTools(tools: readonly Tool[], effect: Rule['effect']) {
    if (toolEditsDisabled) return
    draft.permissions = setToolEffects(draft.permissions, tools, effect, runtime.tools)
    confirmationToken = ''
  }
  async function save() {
    if (!writable || busy || loading) return
    busy = true
    error = ''
    notice = ''
    bad = ''
    try {
      const id = draft.id
      const creating = !selected.id
      const renaming = !creating && id !== selected.id
      if ((creating || renaming) && entries.some(e => e.id === id))
        throw new FieldError('id', '이미 사용 중인 에이전트 ID입니다.')
      const target = creating ? { id, path: '.opencode/agents/' + id + '.md' } : selected
      const placementChanged = creating || partId !== originalPart || originalLook !== JSON.stringify(look)
      const key = actorKey(target)
      if (target.path) {
        const edits = agentEdits(draft, sourceMeta)
        const promptChanged = creating || draft.prompt !== originalTemplate ||
          (JSON.stringify(draft) !== JSON.stringify(agentDraft(id, sourceMeta, originalTemplate)) && originalPrompt !== compiled)
        if (edits.length || renaming || promptChanged || placementChanged) {
          const { desk, displayName, ...appearance } = look
          const avatar = displayName ? { ...appearance, displayName } : appearance
          await api.request(agentPath(target), 'PUT', {
            edits, confirmationToken,
            ...(promptChanged && { prompt: compiled, template: draft.prompt }),
            ...(renaming && { renameTo: id }),
            ...((placementChanged || renaming) && { officeEtag }),
            ...(placementChanged && { ...(partId && { partId }), deskId: desk, avatar }),
          }, etag)
        }
      } else if (placementChanged) {
        let next = officeAssignment(office, key, look)
        for (const p of next.parts) {
          if (p.id === partId) addPartMember(next, p, key)
          else removePartMember(next, p, key)
        }
        const { assignPartDesks } = await import('@agent-office/world/layout')
        next = assignPartDesks(next, 'reconcile')
        await saveOffice(next)
      }
      if (target.path && (placementChanged || renaming)) await refreshOffice()
      if (creating || renaming) await list()
      await select(entries.find(e => e.id === id) ?? target, section, true)
      if (!error) notice = '에이전트를 저장했습니다.'
      void api.refresh().catch(() => {})
    } catch (e) {
      if (e instanceof ApiError && e.status === 403 && e.field === 'confirmationToken') {
        confirmationToken = ''
        confirmation.open(sourcePath || '.opencode/agents/' + draft.id + '.md', etag, (token) => {
          confirmationToken = token
          void save()
        })
        return
      }
      bad = e instanceof FieldError ? e.field : ''
      if (e instanceof ApiError && e.field === 'office') officeConflict()
      if (bad === 'id') showSection('basic')
      if (bad === 'temperature') showSection('model')
      if (bad === 'desk' || bad === 'partId') showSection('appearance')
      if (bad === 'permissions') showSection('permissions')
      error = e instanceof Error ? e.message : '저장하지 못했습니다.'
    } finally {
      busy = false
    }
  }
  async function remove() {
    if (!selected.path || !confirm(selected.id + ' 에이전트 파일을 삭제할까요?')) return
    busy = true
    notice = ''
    error = ''
    try {
      await api.request(agentPath(selected), 'DELETE', { officeEtag }, etag)
      await refreshOffice()
      await list()
      await select(entries[0] ?? { id: '' }, 'basic', true)
      notice = '에이전트를 삭제했습니다.'
      void api.refresh().catch(() => {})
    } catch (e) {
      if (e instanceof ApiError && e.field === 'office') officeConflict()
      error = e instanceof Error ? e.message : '삭제하지 못했습니다.'
    } finally {
      busy = false
    }
  }
</script>

<div class="r-layout">
  <section class="r-list" aria-label="에이전트 목록">
    <header class="r-heading">
      <h1>에이전트</h1>
      <button
        disabled={!writable || busy || loading}
        onclick={() => select({ id: '' }, 'basic', true)}>새 에이전트</button
      >
    </header>
    <DefaultTeam {office} request={api.request} disabled={!writable || busy || loading} refresh={refreshTeam} />
    {#each entries as e, i (e.path ?? actorKey(e))}
      {@const a = runtime.agents.find((v) => v.id === e.id)}
      <button
        class="r-row"
        class:chosen={actorKey(selected) === actorKey(e) && selected.path === e.path}
        data-actor={actorKey(e)}
        disabled={busy || loading}
        onclick={() => select(e, section, true)}
      >
        <span
          class="r-avatar"
          style:background={office.avatars[actorKey(e)]?.colors?.top || colors[i % colors.length]}
        ></span>
        <span
          ><b>{office.avatars[actorKey(e)]?.displayName || e.id}</b><small>{actorKey(e)}</small><small
            >{a?.mode === 'primary'
              ? '주 에이전트'
              : a?.mode === 'subagent' ? '하위 에이전트' : e.path ? '프로젝트 에이전트' : '실행 설정 에이전트'}
            · {nativeModel(a?.model) || '기본 모델'}</small
          ></span
        >
      </button>
    {/each}
  </section>
  <section class="r-detail" aria-label="에이전트 편집">
    <header class="r-heading">
      <div>
        <h2>{selected.id ? look.displayName || selected.id : '새 에이전트'}</h2>
        <small class="r-mono"
          >{sourcePath ||
            (selected.id ? 'opencode · ' + selected.id : '.opencode/agents/' + (draft.id || '…') + '.md')}</small
        >
      </div>
      <div class="r-actions">
        <button disabled={busy || loading} onclick={() => select(selected)}>되돌리기</button><button
          class="primary"
          disabled={!writable || busy || loading || (locked && originalPart === partId && originalLook === JSON.stringify(look))}
          onclick={save}>에이전트 저장</button
        >
      </div>
    </header>
    {#if error}<p class="r-error" role="alert">{error}</p>{/if}{#if notice}<p
        class="r-result"
        role="status"
      >
        {notice}
      </p>{/if}
    <div class="r-sections" role="group" aria-label="에이전트 편집 항목">
      {#each sections as [id, label]}
        <button
          type="button"
          aria-pressed={section === id}
          disabled={busy || loading}
          onclick={() => showSection(id)}>{label}</button
        >
      {/each}
    </div>
    {#if selected.id && !sourcePath && section !== 'appearance'}<p class="r-hint">
        프로젝트 Markdown 파일 밖에서 정의된 실행 설정은 읽기 전용입니다.
      </p>{/if}
    {#if section === 'basic'}
      <fieldset class="r-card r-grid" disabled={locked || busy || loading}>
        <label class="r-wide"
            >에이전트 ID<input
              bind:value={draft.id}
              aria-invalid={bad === 'id'}
              placeholder="structure"
            /></label
          >
        <label>설명<input bind:value={draft.description} placeholder="담당 업무를 입력하세요." /></label>
        <label
          >역할<select aria-label="역할" bind:value={draft.mode}
            ><option value="">상속</option><option value="subagent">하위 에이전트 (리더가 위임)</option
            ><option value="primary">주 에이전트</option><option value="all">전체</option></select
          ></label
        >
      </fieldset>
    {:else if section === 'model'}
      <fieldset class="r-card r-grid" disabled={locked || busy || loading}>
        <label
          >모델<select aria-label="모델" bind:value={draft.model}
            ><option value=""
              >기본값 따름{source.config.model ? ' · ' + nativeModel(source.config.model) : ''}</option
            >{#each [...new Set([draft.model, ...modelList].filter(Boolean))] as m}<option>{m}</option
              >{/each}</select
          ></label
        >
        <label
          >온도<input
            inputmode="decimal"
            bind:value={draft.temperature}
            aria-invalid={bad === 'temperature'}
            placeholder="기본값 따름"
          /></label
        >
        <details class="r-wide">
          <summary>모델 검색과 요청 옵션</summary><label
            >모델 검색<input type="search" bind:value={query} placeholder="공급자 또는 모델 ID" /></label
          >
          <p>
            온도는 request.body.temperature에 저장됩니다. 실행 시 적용 여부는 opencode와 공급자에 따라
            달라집니다.
          </p>
        </details>
      </fieldset>
    {:else if section === 'tools'}
      <section class="r-card mcp-tool-card" aria-label="MCP 도구">
        <div class="r-heading">
          <h3>MCP 도구</h3>
          <div class="r-actions">
            <small>허용 {fullPermissions ? toolList.length : checked.length} / {toolList.length}</small>
            <button disabled={busy || loading} onclick={refreshTools}>도구 새로고침</button>
          </div>
        </div>
        {#if mcpServers.length}
          <div class="r-actions">
            <button type="button" onclick={() => setAllToolsExpanded(true)}>모두 펼치기</button>
            <button type="button" onclick={() => setAllToolsExpanded(false)}>모두 접기</button>
          </div>
        {/if}
        {#if fullPermissions}<small>전체 권한은 모든 도구를 허용합니다.</small>{/if}
        {#each mcpServers as server (server)}
          {@const status = runtime.mcp.find(entry => entry.name === server)?.status}
          {@const serverTools = runtime.tools.filter(tool => tool.server === server && editableActions.has(nativePermissionAction(tool)))}
          <section class="agent-server" aria-label={server}>
            <McpTools {runtime} {server} {status} view="agents" bind:this={toolDisclosures[server]}>
              {#snippet actions()}
                <button type="button" disabled={toolEditsDisabled || !serverTools.length} onclick={() => editTools(serverTools, 'allow')}>모두 허용</button>
                <button type="button" disabled={toolEditsDisabled || !serverTools.length} onclick={() => editTools(serverTools, 'deny')}>모두 거부</button>
              {/snippet}
              {#snippet summary(tools)}{permissionSummary(tools)}{/snippet}
              {#snippet detail(tool)}
                {@const id = nativePermissionAction(tool)}
                {@const decision = toolDecision(tool)}
                {@const p = previewTool(office, tool, draft.id)}
                <div class="tool-row">
                  <div class="tool-info">
                    <b class="r-mono">{id}</b>
                    {#if tool.description}<small>{tool.description}</small>{/if}
                    <small>{decision ? '' : '상속 · '}{(p.place && office.world.items[p.place]?.label) || '담당자 자리'}</small>
                  </div>
                  <div class="tool-decisions" role="group" aria-label={id + ' 권한'}>
                    {#each toolDecisions as choice (choice.effect)}
                      <button
                        type="button"
                        aria-pressed={decision === choice.effect}
                        disabled={toolEditsDisabled || !editableActions.has(id)}
                        onclick={() => editTools([tool], choice.effect)}
                      >{choice.label}</button>
                    {/each}
                  </div>
                </div>
              {/snippet}
            </McpTools>
          </section>
        {:else}<p>현재 발견된 MCP 서버가 없습니다.</p>{/each}
      </section>
    {:else if section === 'prompt'}
      <fieldset class="r-card" disabled={locked || busy || loading}>
        <label
          ><b>시스템 프롬프트</b><textarea
            rows="6"
            bind:value={draft.prompt}
            placeholder="역할과 작업 지침을 입력하세요."
          ></textarea></label
        >
        <div class="r-actions">
          {#each ['team', 'tools', 'activities'] as v}<button
              class="r-token"
              onclick={() => (draft.prompt += '{{' + v + '}}')}>{'{{' + v + '}}'}</button
            >{/each}
        </div>
        <small
          >opencode는 팀·도구·활동 이름을 채운 본문을 읽습니다. 변수는 다음 편집을 위해 보존합니다.</small
        >
      </fieldset>
    {:else if section === 'appearance'}
      {#key actorKey(selected)}
        <AvatarForm
          bind:av={look}
          actor={draft.id}
          writable={writable && !busy && !loading}
          {desks}
          parts={office.parts}
          {partId}
          changePart={(id) => { partId = id; look.desk = '' }}
          invalidDesk={bad === 'desk'}
        />
      {/key}
    {:else if section === 'permissions'}
      <section class="r-card">
        <h3>에이전트 권한</h3>
        <PermissionRules
          bind:rules={draft.permissions}
          bind:confirmationToken
          tools={runtime.tools}
          {api}
          target={sourcePath || '.opencode/agents/' + draft.id + '.md'}
          {etag}
          disabled={locked || busy || loading || !draft.id}
        />
      </section>
    {/if}
    <details class="r-card">
      <summary>유효 설정 미리보기</summary>
      <pre>{JSON.stringify(fullPreview, null, 2)}</pre>
    </details>
    {#if selected.path && section === 'basic'}<div>
        <button disabled={locked || busy} onclick={remove}>에이전트 삭제</button>
      </div>{/if}
  </section>
</div>
<PermissionConfirmation bind:this={confirmation} {api} title={fullPermissions ? '전체 권한 확인' : '도구 권한 확인'} />

<style>
  .agent-server {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
    border-top: 1px solid var(--line);
    padding-block-start: 12px;
    overflow-wrap: anywhere;
  }
  .tool-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; }
  .tool-info { flex: 1 1 15rem; min-width: 0; }
  .tool-decisions { display: inline-flex; }
  .tool-decisions button {
    border: 1px solid var(--line);
    border-radius: 0;
    background: var(--paper);
    padding: 4px 10px;
    font-size: 13px;
    white-space: nowrap;
  }
  .tool-decisions button:first-child { border-start-start-radius: 6px; border-end-start-radius: 6px; }
  .tool-decisions button:last-child { border-start-end-radius: 6px; border-end-end-radius: 6px; }
  .tool-decisions button + button { margin-inline-start: -1px; }
  .tool-decisions button[aria-pressed='true'] {
    position: relative;
    border-color: var(--blue);
    color: var(--blue);
    font-weight: 700;
  }
  .tool-decisions button:focus-visible { z-index: 1; }
</style>
