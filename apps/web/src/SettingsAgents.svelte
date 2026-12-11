<script lang="ts">
  import { addPartMember, isTeamLeaderDesk, nextMemberPart, removePartMember } from '@agent-office/world/routing'
  import { onMount, tick } from 'svelte'
  import { previewTool, type Office } from '@agent-office/world/scene'
  import { ApiError } from './api'
  import type { AgentSources } from './part-roster'
  import CapabilityPicker from './CapabilityPicker.svelte'
  import { projectLink } from './operations/routes'
  import DefaultTeam from './DefaultTeam.svelte'
  import AvatarForm from './AvatarForm.svelte'
  import {
    detectLevel,
    editableToolActions,
    namedPermissionEffect,
    nativePermissionAction,
    rulesForLevel,
    setNamedRules,
    setToolEffects,
    toggleToolEffects,
    toolSwitchEffect,
    type Rule,
  } from '@agent-office/opencode-adapter/permissions'
  import PermissionConfirmation from './PermissionConfirmation.svelte'
  import PermissionRules from './PermissionRules.svelte'
  import {
    FieldError,
    agentDraft,
    agentEdits,
    allows,
    builtInTools,
    serverBlocked,
    toolBlocked,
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
    skillSourceLabels,
    type Skill,
    type Tool,
  } from './runtime-forms'
  import type { RuntimeApi, Source } from './runtime-api'
  let {
    source,
    createTeamLeader,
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
    createTeamLeader: () => Promise<Office>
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
  let showAppearance = $state(false)
  let showPermissions = $state(false)
  async function jumpTo(id: string) {
    if (id === 'appearance') showAppearance = true
    if (id === 'permissions') showPermissions = true
    await tick()
    document.getElementById(id)?.scrollIntoView({ block: 'nearest' })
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
  let fullPermissions = $derived(detectLevel(draft.permissions, runtime.tools) === 'full')
  let skills = $state.raw<Skill[]>([])
  let skillError = $state('')
  let loadingSkills = $state(true)
  let showTemplate = $state(false)
  const exactResource = (id: string) => !!id && !/[*?\\]/.test(id)
  const isLeader = $derived(office.routing.leaderAgent === actorKey(selected))
  const managedHead = $derived(!!office.routing.leaderAgent && office.parts.some(part => part.leadAgent === actorKey(selected)))
  const canDelegate = $derived(
    (draft.mode || runtime.agents.find(agent => agent.id === selected.id)?.mode || 'primary') !== 'subagent' ||
    !!selected.id && office.parts.some(part => part.leadAgent === selected.id || part.leadAgent === actorKey(selected)) ||
    draft.permissions.some(rule => rule.action === 'subagent'),
  )
  const workers = $derived(canDelegate && !isLeader ? entries.flatMap(entry => {
    const agent = runtime.agents.find(candidate => candidate.id === entry.id)
    if (entry.id === selected.id || entry.id === draft.id || agent?.mode === 'primary' || agent?.hidden) return []
    return [{ id: entry.id, name: office.avatars[actorKey(entry)]?.displayName || entry.id }]
  }) : [])
  let toolEditsDisabled = $derived(locked || busy || loading)
  let editableActions = $derived(editableToolActions(runtime.tools))
  const builtin = $derived(builtInTools(runtime).flatMap(group => group.tools
    .filter(tool => !['skill', 'subagent', 'task'].includes(tool.tool) && !toolBlocked(runtime, tool))
    .map(tool => ({ ...tool, group: group.label }))))
  const mcp = $derived(runtime.tools.filter(tool => tool.server &&
    !toolBlocked(runtime, tool) && editableActions.has(nativePermissionAction(tool))))
  const mcpServers = $derived(mcpServerNames(runtime).filter(server => !serverBlocked(runtime, server)).map(id => {
    const tools = mcp.filter(tool => tool.server === id)
    const attached = tools.filter(tool => enabled(toolDecision(tool))).length
    return { id, label: id, tools, selected: !!tools.length && attached === tools.length,
      mixed: attached > 0 && attached < tools.length, disabled: !tools.length,
      detail: tools.length ? '도구 ' + tools.length + '개 · ' + tools.map(tool => tool.tool).join(', ') : '도구 목록 대기 중' }
  }))
  const availableSkills = $derived(skills.filter(skill => !skill.disabled))
  const skillOptions = $derived(availableSkills.map(skill => ({
    id: skill.id, label: skill.name, detail: skill.description || skillSourceLabels[skill.source],
    selected: namedDecision('skill', skill.id) === 'allow', disabled: !exactResource(skill.id),
  })))
  const workerOptions = $derived((isLeader
    ? office.parts.flatMap(part => part.leadAgent ? [{
      id: part.leadAgent, label: office.avatars[part.leadAgent]?.displayName || part.leadAgent.slice(6),
      detail: part.name + ' · 파트장', selected: true,
    }] : [])
    : workers.map(worker => ({ id: worker.id, label: worker.name, detail: worker.id,
      selected: namedDecision('subagent', worker.id) === 'allow', disabled: !exactResource(worker.id) }))))
  const selectedMcp = $derived(mcpServers.filter(server => server.selected || server.mixed).length)
  const selectedTools = $derived(new Set([...mcp, ...builtin].filter(tool => enabled(toolDecision(tool))).map(nativePermissionAction)).size)
  const selectedSkills = $derived(skillOptions.filter(skill => skill.selected).length)
  const selectedWorkers = $derived(workerOptions.filter(worker => worker.selected).length)
  let toolList = $derived(
    runtime.tools
      .filter((t) => t.server && !toolBlocked(runtime, t))
      .map((t) => {
        const p = previewTool(office, t, draft.id)
        return {
          id: nativePermissionAction(t),
          activity: office.activities[p.activity]?.label,
        }
      }),
  )
  const inheritedRules = $derived(
    runtime.agents.find(agent => agent.id === selected.id)?.permissions ?? source.config.permissions ?? [],
  )
  const effectiveRules = $derived([...inheritedRules, ...draft.permissions])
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
      (isLeader ? isTeamLeaderDesk(office, item) : item.room === selectedPart?.areaId) &&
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
  async function select(e: Entry, remember = false) {
    busy = true
    error = ''
    notice = ''
    bad = ''
    query = ''
    if (e.id !== selected.id) showPermissions = false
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
      if (!e.id) draft.permissions = setToolEffects(
        rulesForLevel('read'), runtime.tools, 'deny', runtime.tools,
      )
      look = officeAppearance(office, actorKey(e))
      partId = office.routing.leaderAgent === actorKey(e)
        ? ''
        : office.parts.find(p => p.memberIds.includes(actorKey(e)))?.id ?? nextMemberPart(office)?.id ?? office.parts[0]?.id ?? ''
      originalPart = partId
      if (remember) rememberActor(e)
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
      const requested = location.hash.slice(1)
      const savedActor = new URL(location.href).searchParams.get('actor')
      const remembered = entries.find((e) => actorKey(e) === savedActor)
      const customized = requested === 'appearance' ? entries.find(e => office.avatars[actorKey(e)]) : undefined
      await select(remembered ?? customized ?? entries[0] ?? { id: '' }, !!savedActor && !remembered)
      if (new URL(location.href).searchParams.get('template') === 'team-leader' && !office.routing.leaderAgent)
        showTemplate = true
      if (requested) await jumpTo(requested)
    } catch (e) {
      error = e instanceof Error ? e.message : '목록을 불러오지 못했습니다.'
    } finally {
      loading = false
    }
  }
  onMount(() => {
    void open()
    void loadSkills()
  })
  async function loadSkills() {
    loadingSkills = true
    skillError = ''
    try {
      skills = (await api.request<Skill[]>('settings/skills')).data
    } catch (e) {
      skillError = e instanceof Error ? e.message : '스킬 목록을 불러오지 못했습니다.'
    } finally {
      loadingSkills = false
    }
  }
  const enabled = (effect?: Rule['effect']) => effect === 'allow' || effect === 'ask'
  function namedDecision(action: 'skill' | 'subagent', id: string) {
    return namedPermissionEffect(effectiveRules, action, id)
  }
  function editNamed(action: 'skill' | 'subagent', ids: string[], checked: boolean) {
    draft.permissions = setNamedRules(draft.permissions, action, ids, checked ? 'allow' : 'deny')
    confirmationToken = ''
  }
  function toolDecision(tool: Tool) {
    return ruleEffect(effectiveRules, nativePermissionAction(tool)) ?? 'ask'
  }
  function toggleTools(tools: readonly Tool[], on: boolean) {
    if (toolEditsDisabled) return
    draft.permissions = toggleToolEffects(draft.permissions, tools, on, runtime.tools)
    confirmationToken = ''
  }
  async function createLeader() {
    if (!writable || busy) return
    error = ''
    busy = true
    try {
      const saved = await createTeamLeader()
      await list()
      const entry = entries.find(row => actorKey(row) === saved.routing.leaderAgent)
      if (entry) await select(entry, true)
      showTemplate = false
      const url = new URL(location.href)
      url.searchParams.delete('template')
      history.replaceState(history.state, '', url)
      notice = '팀 리더를 만들었습니다.'
      await api.refresh()
    } catch (e) {
      error = e instanceof Error ? e.message : '팀 리더를 만들 수 없습니다.'
    } finally { busy = false }
  }
  async function refreshTeam() {
    await refreshOffice()
    await list()
    if (!selected.id && entries[0]) await select(entries[0], true)
    await api.refresh()
  }
  function editTools(tools: readonly Tool[], effect: Rule['effect']) {
    if (toolEditsDisabled) return
    draft.permissions = setToolEffects(draft.permissions, tools, effect, runtime.tools, true)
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
      await select(entries.find(e => e.id === id) ?? target, true)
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
      error = e instanceof Error ? e.message : '저장하지 못했습니다.'
      if (bad === 'id') void jumpTo('basic')
      if (bad === 'temperature') void jumpTo('model')
      if (bad === 'desk' || bad === 'partId') void jumpTo('appearance')
      if (bad === 'permissions') void jumpTo('permissions')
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
      await select(entries[0] ?? { id: '' }, true)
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

<div class="r-layout agent-builder">
  <section class="r-list" aria-label="에이전트 목록">
    <header class="r-heading">
      <h1>에이전트</h1>
      <button disabled={!writable || busy || loading} aria-expanded={showTemplate}
        onclick={() => showTemplate = !showTemplate}>새 에이전트</button>
    </header>
    {#if showTemplate}
      <div class="agent-templates" aria-label="에이전트 템플릿">
        <button disabled={busy || loading} onclick={() => { showTemplate = false; void select({ id: '' }, true) }}>빈 에이전트</button>
        <button disabled={busy || loading || !writable || !!office.routing.leaderAgent} onclick={createLeader}>팀 리더</button>
      </div>
    {/if}
    <DefaultTeam {office} request={api.request} disabled={!writable || busy || loading} refresh={refreshTeam} />
    {#each entries as e, i (e.path ?? actorKey(e))}
      {@const a = runtime.agents.find((v) => v.id === e.id)}
      <button
        class="r-row"
        class:chosen={actorKey(selected) === actorKey(e) && selected.path === e.path}
        data-actor={actorKey(e)}
        disabled={busy || loading}
        onclick={() => select(e, true)}
      >
        <span
          class="r-avatar"
          style:background={office.avatars[actorKey(e)]?.colors?.top || colors[i % colors.length]}
        ></span>
        <span
          ><b>{office.avatars[actorKey(e)]?.displayName || e.id}</b><small>{actorKey(e)}</small><small
            >{actorKey(e) === office.routing.leaderAgent ? '팀 리더' : a?.mode === 'primary'
              ? '주 에이전트'
              : a?.mode === 'subagent' ? '하위 에이전트' : e.path ? '프로젝트 에이전트' : '실행 설정 에이전트'}
            · {nativeModel(a?.model) || '기본 모델'}</small
          ></span
        >
      </button>
    {/each}
  </section>
  <section class="r-detail builder-details" aria-label="에이전트 편집">
    <header class="r-heading">
      <div class="agent-identity">
        <span class="r-avatar" aria-hidden="true" style:background={look.colors?.top || colors[0]}></span>
        <div>
          <h2>{selected.id ? look.displayName || selected.id : '새 에이전트'}</h2>
          <small class="r-mono"
            >{sourcePath ||
              (selected.id ? 'opencode · ' + selected.id : '.opencode/agents/' + (draft.id || '…') + '.md')}</small
          >
        </div>
      </div>
    </header>
    {#if error}<p class="r-error" role="alert">{error}</p>{/if}{#if notice}<p
        class="r-result"
        role="status"
      >
        {notice}
      </p>{/if}
    {#if selected.id && !sourcePath}<p class="r-hint">
      프로젝트 Markdown 파일 밖에서 정의된 실행 설정은 읽기 전용입니다.
    </p>{/if}
    <div class="builder-columns">
      <div class="builder-column">
        <fieldset class="r-card r-grid" id="basic" disabled={busy || loading}>
          <h3 class="r-wide">기본 정보</h3>
          <label>표시 이름<input disabled={!writable} bind:value={look.displayName} placeholder={draft.id} /></label>
          {#if isLeader}
            <label>소속<input readonly value="팀 전체" /></label>
          {:else}
            <label>소속 파트<select disabled={!writable} value={partId} onchange={(e) => {
              partId = e.currentTarget.value
              look.desk = ''
            }}>
              {#each office.parts as part}<option value={part.id}>{part.name}</option>{/each}
            </select></label>
          {/if}
          <label class="r-wide"
              >에이전트 ID<input
                bind:value={draft.id}
                disabled={locked}
                aria-invalid={bad === 'id'}
                placeholder="structure"
              /></label
            >
          <label class="r-wide">설명<textarea rows="2" bind:value={draft.description} disabled={locked} placeholder="담당 업무를 입력하세요."></textarea></label>
          <label
            >역할<select aria-label="역할" bind:value={draft.mode} disabled={locked || isLeader || managedHead}
              ><option value="">상속</option><option value="subagent">하위 에이전트 (리더가 위임)</option
              ><option value="primary">주 에이전트</option><option value="all">전체</option></select
            ></label
          >
        </fieldset>
        <fieldset class="r-card r-grid" id="model" disabled={locked || busy || loading}>
          <h3 class="r-wide">기본 모델</h3>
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
        <fieldset class="r-card" id="prompt" disabled={locked || busy || loading}>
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
          {#if isLeader}<small>프롬프트의 파트 목록과 배분 지침은 조직 · 파트 설정에 맞춰 자동으로 갱신됩니다.</small>{/if}
        </fieldset>
        <details class="r-card appearance" id="appearance" bind:open={showAppearance}>
          <summary>외형 · 자리</summary>
          {#if showAppearance}
            {#key actorKey(selected)}
              <AvatarForm bind:av={look} actor={draft.id} writable={writable && !busy && !loading}
                {desks} invalidDesk={bad === 'desk'} />
            {/key}
          {/if}
        </details>
        <details class="r-card">
          <summary>유효 설정 미리보기</summary>
          <pre>{JSON.stringify(fullPreview, null, 2)}</pre>
        </details>
        {#if selected.path}<div>
          <button disabled={locked || busy} onclick={remove}>에이전트 삭제</button>
        </div>{/if}
      </div>
      <div class="builder-column">
        <section class="r-card" aria-label="기능 할당" id="tools">
          {#key actorKey(selected)}
            <CapabilityPicker label="MCP" options={mcpServers} disabled={toolEditsDisabled}
              manage={projectLink('/settings/capabilities?tab=mcp')}
              toggle={(id, on) => toggleTools(mcpServers.find(server => server.id === id)?.tools
                .filter(tool => enabled(toolDecision(tool)) !== on) ?? [], on)}
              clear={() => toggleTools(mcp.filter(tool => enabled(toolDecision(tool))), false)} />
            <CapabilityPicker label="도구" options={builtin.map(tool => ({ id: tool.tool, label: tool.tool,
                detail: [tool.group, toolSwitchEffect(tool) === 'ask' ? '확인 필요' : '', tool.description].filter(Boolean).join(' · '),
                selected: enabled(toolDecision(tool)) }))}
              disabled={toolEditsDisabled} manage={projectLink('/settings/capabilities?tab=tools')}
              toggle={(id, on) => toggleTools(builtin.filter(tool => tool.tool === id), on)}
              clear={() => toggleTools(builtin.filter(tool => enabled(toolDecision(tool))), false)} />
            {#if skillError}<p class="r-error" role="alert">{skillError} <button onclick={loadSkills}>다시 확인</button></p>{/if}
            <CapabilityPicker label="스킬" options={skillOptions} disabled={toolEditsDisabled}
              empty={loadingSkills ? '스킬 목록을 불러오는 중…' : '사용 가능한 스킬이 없습니다.'}
              manage={projectLink('/settings/capabilities?tab=skills')}
              toggle={(id, on) => editNamed('skill', [id], on)}
              clear={() => editNamed('skill', skillOptions.filter(option => option.selected).map(option => option.id), false)} />
            <CapabilityPicker label="위임 대상" options={workerOptions}
              disabled={toolEditsDisabled || isLeader || !canDelegate}
              manage={projectLink('/settings/organization')}
              toggle={(id, on) => editNamed('subagent', [id], on)}
              clear={() => editNamed('subagent', workerOptions.filter(option => option.selected).map(option => option.id), false)} />
          {/key}
        </section>
        <details class="r-card" id="permissions" bind:open={showPermissions}>
          <summary>고급 권한</summary>
          {#if showPermissions}
            <PermissionRules bind:rules={draft.permissions} bind:confirmationToken tools={runtime.tools} {api}
              target={sourcePath || '.opencode/agents/' + draft.id + '.md'} {etag}
              disabled={locked || busy || loading || !draft.id} preserveAssignments />
            {#each mcp as tool (JSON.stringify([tool.server, tool.tool]))}
              {@const id = nativePermissionAction(tool)}
              {@const decision = toolDecision(tool)}
              <div class="tool-row">
                <div class="tool-info"><b class="r-mono">{id}</b>{#if tool.description}<small>{tool.description}</small>{/if}</div>
                <div class="tool-decisions" role="group" aria-label={id + ' 권한'}>
                  {#each toolDecisions as choice (choice.effect)}
                    <button type="button" aria-pressed={decision === choice.effect}
                      disabled={toolEditsDisabled} onclick={() => editTools([tool], choice.effect)}>{choice.label}</button>
                  {/each}
                </div>
              </div>
            {/each}
          {/if}
        </details>
      </div>
    </div>
    <footer class="builder-summary">
      <output aria-label="에이전트 권한 요약" title="허용 또는 확인으로 설정된 기본 도구와 MCP 도구를 합산합니다.">
        MCP {selectedMcp} · 도구 {selectedTools} · 스킬 {selectedSkills} · 위임 {selectedWorkers}
      </output>
      <div class="r-actions">
        <button disabled={busy || loading} onclick={() => select(selected)}>되돌리기</button>
        <button class="primary"
          disabled={!writable || busy || loading || (locked && originalPart === partId && originalLook === JSON.stringify(look))}
          onclick={save}>에이전트 저장</button>
      </div>
    </footer>
  </section>
</div>

<PermissionConfirmation bind:this={confirmation} {api} title={fullPermissions ? '전체 권한 확인' : '도구 권한 확인'} />

<style>
  .agent-builder { grid-template-columns: minmax(190px, min(20%, 250px)) minmax(0, 1fr); }
  @media (min-width: 851px) {
    .agent-builder > .r-list {
      position: sticky;
      top: 0;
      align-self: start;
      max-height: 100dvh;
      overflow: auto;
    }
  }
  .builder-details { max-width: none; }
  .agent-identity { display: flex; align-items: center; gap: 12px; overflow-wrap: anywhere; }
  .builder-columns { display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr); gap: 18px; }
  .builder-column { display: flex; min-width: 0; flex-direction: column; gap: 16px; }
  .builder-column .r-card { padding: 15px 16px; gap: 9px; }
  .builder-summary {
    position: sticky;
    bottom: 0;
    z-index: 2;
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px 16px;
    padding: 10px 14px;
    border: 1px solid var(--line);
    border-radius: 8px;
    background: var(--paper);
  }
  .builder-summary output { font-size: 13px; font-weight: 600; }
  .agent-templates { display: grid; gap: 5px; padding: 8px; border: 1px solid var(--line); border-radius: 7px; }
  .agent-templates button { text-align: start; }
  .appearance :global(.avatar-grid) { grid-template-columns: minmax(0, 1fr); }
  .appearance :global(.avatar-panel) { position: static; }
  @media (max-width: 1200px) {
    .builder-columns { grid-template-columns: minmax(0, 1fr); }
  }
  .tool-row { padding-top: 8px; border-top: 1px solid var(--line); display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; }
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
