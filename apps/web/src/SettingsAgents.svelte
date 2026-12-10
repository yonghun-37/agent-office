<script lang="ts">
  import { onMount } from 'svelte'
  import { previewTool, residentActorIds, type Office } from '@agent-office/world/scene'
  import AvatarForm from './AvatarForm.svelte'
  import { rulesForLevel, nativePermissionAction } from '@agent-office/opencode-adapter/permissions'
  import PermissionRules from './PermissionRules.svelte'
  import {
    FieldError,
    agentDraft,
    agentEdits,
    allows,
    expandPrompt,
    modelChoices,
    nativeModel,
    ruleEffect,
    officeAppearance,
    officeAssignment,
    type AgentMetadata,
    type Appearance,
    type Runtime,
  } from './runtime-forms'
  import type { RuntimeApi, Source } from './runtime-api'
  let {
    source,
    runtime,
    writable,
    api,
    office,
    saveOffice,
  }: {
    source: Source
    runtime: Runtime
    writable: boolean
    api: RuntimeApi
    office: Office
    saveOffice: (office: Office, expected?: string) => Promise<string>
  } = $props()
  interface AgentDoc {
    metadata: AgentMetadata
    prompt: string
    template?: string
    path: string | null
  }
  type Entry = { id: string; path?: string; officeActor?: string }
  const actorKey = (e: Entry) => e.officeActor ?? 'agent/' + e.id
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
  const decisionLabels = { allow: '허용', ask: '실행 전 확인', deny: '차단' }
  const colors = ['#155d91', '#2f8059', '#9c4829', '#8c731f', '#6a5ba8']
  // OpenCode 2.3 exposes visibility but no built-in marker. A project model override
  // (for example agents.title.model) does not by itself put a built-in on the floor.
  const builtIns = new Set(['build', 'plan', 'general', 'explore', 'compaction', 'title', 'summary'])
  let sources = $state.raw<{ files: string[]; configured: string[] }>({ files: [], configured: [] }),
    selected = $state<Entry>({ id: '' }),
    sourceMeta = $state.raw<AgentMetadata>({}),
    etag = $state('"missing"')
  let draft = $state(agentDraft('')),
    look = $state<Appearance>({ displayName: '', preset: 'generic', desk: '', gowning: 'random' }),
    confirmationToken = $state(''),
    originalLook = $state(''),
    originalPrompt = $state(''),
    originalTemplate = $state(''),
    appearancePending = $state(false),
    sourcePath = $state('')
  let busy = $state(false),
    notice = $state(''),
    error = $state(''),
    bad = $state(''),
    loading = $state(true),
    query = $state('')
  let entries = $derived.by((): Entry[] => {
    const rows = new Map<string, Entry>()
    for (const path of sources.files) {
      const id = path.replace(/^\.opencode\/agents?\//, '').replace(/\.md$/, '')
      if (!rows.has('agent/' + id)) rows.set('agent/' + id, { id, path })
    }
    for (const id of sources.configured) {
      if (!builtIns.has(id) && !rows.has('agent/' + id)) rows.set('agent/' + id, { id })
    }
    for (const key of [...Object.keys(office.avatars), ...residentActorIds(office)]) {
      if (!rows.has(key)) rows.set(key, { id: key.replace(/^agent\//, ''), officeActor: key })
    }
    return [...rows.values()]
  })
  let locked = $derived(!writable || !!(selected.id && !selected.path))
  let toolList = $derived(
    runtime.tools
      .filter((t) => t.server)
      .map((t) => {
        const p = previewTool(office, t, draft.id)
        return {
          id: nativePermissionAction(t),
          activity: office.activities[p.activity]?.label,
          place: (p.place && office.world.items[p.place]?.label) || '담당자 자리',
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
  let desks = $derived(
    Object.entries(office.world.items).filter(([, i]) => {
      const key = actorKey(selected)
      const part = office.parts.find((p) => p.memberIds.includes(key))
      return (
        i.capabilities.includes('seat') &&
        (!i.deskOwner || i.deskOwner === key) &&
        (office.parts.length < 2 || !part || i.room === part.areaId || i.deskOwner === key)
      )
    }),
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
    const { files, configured } =
      (await api.request<{ files: string[]; configured?: string[] }>('native/agents')).data
    // Older remote bridges synthesized a Markdown path for every runtime agent.
    sources = {
      files: !source.path && !configured ? [] : files,
      configured: configured ?? Object.keys(source.config.agents ?? {}),
    }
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
      } else if (e.id && !e.officeActor) {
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
      if (remember) rememberActor(e)
      showSection(e.officeActor ? 'appearance' : nextSection)
      originalLook = JSON.stringify(look)
      appearancePending = false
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
      const first =
        requested === 'appearance'
          ? entries.find((e) => actorKey(e) === Object.keys(office.avatars)[0])
          : undefined
      await select(remembered ?? first ?? entries[0] ?? { id: '' }, requested)
    } catch (e) {
      error = e instanceof Error ? e.message : '목록을 불러오지 못했습니다.'
    } finally {
      loading = false
    }
  }
  onMount(() => {
    void open()
  })
  async function save() {
    if (!writable || busy || loading) return
    busy = true
    error = ''
    notice = ''
    bad = ''
    let savedNative = false
    try {
      const creating = !selected.id
      if (
        creating &&
        (entries.some((e) => e.id === draft.id) || runtime.agents.some((a) => a.id === draft.id))
      )
        throw new FieldError('id', '이미 사용 중인 에이전트 ID입니다.')
      const id = draft.id
      const nativeChanged =
        !locked &&
        (creating || JSON.stringify(draft) !== JSON.stringify(agentDraft(id, sourceMeta, originalTemplate)))
      const edits = nativeChanged ? agentEdits(draft, sourceMeta) : []
      const target = selected.path ? selected : { id, path: '.opencode/agents/' + id + '.md' }
      let updatedOffice =
        creating || appearancePending || originalLook !== JSON.stringify(look)
          ? officeAssignment(office, creating ? 'agent/' + id : actorKey(selected), look)
          : undefined
      if (updatedOffice) {
        const key = creating ? 'agent/' + id : actorKey(selected)
        if (!updatedOffice.parts.some((p) => p.memberIds.includes(key))) {
          const room = updatedOffice.world.items[look.desk]?.room
          const part =
            updatedOffice.parts.find((p) => p.areaId === room) ??
            (updatedOffice.parts.length === 1 ? updatedOffice.parts[0] : undefined)
          if (part) {
            part.memberIds.push(key)
            if (!look.desk) {
              const { assignPartDesks } = await import('@agent-office/world/layout')
              updatedOffice = assignPartDesks(updatedOffice)
            }
          }
        }
      }
      const promptChanged =
        nativeChanged && (creating || originalPrompt !== compiled || draft.prompt !== originalTemplate)
      if (edits.length || promptChanged) {
        const r = await api.request<{ etag: string }>(
          agentPath(target),
          'PUT',
          {
            edits,
            confirmationToken,
            ...(promptChanged ? { prompt: compiled, template: draft.prompt } : {}),
          },
          etag,
        )
        selected = target
        etag = r.etag || r.data.etag
        savedNative = true
        const saved = await api.request<AgentDoc>(agentPath(target))
        sourceMeta = saved.data.metadata
        originalPrompt = saved.data.prompt
        originalTemplate = saved.data.template ?? saved.data.prompt
        sourcePath = saved.data.path ?? ''
        etag = saved.etag
        if (creating) {
          await list()
          rememberActor(target)
        }
      }
      if (updatedOffice) {
        appearancePending = true
        await saveOffice(updatedOffice)
        appearancePending = false
        originalLook = JSON.stringify(look)
      }
      notice = '에이전트를 저장했습니다.'
      void api.refresh().catch(() => {})
    } catch (e) {
      bad = e instanceof FieldError ? e.field : ''
      if (bad === 'id') showSection('basic')
      if (bad === 'temperature') showSection('model')
      if (bad === 'desk') showSection('appearance')
      if (bad === 'permissions') showSection('permissions')
      error =
        (savedNative ? '네이티브 파일 저장됨. ' : '') +
        (e instanceof Error ? e.message : '저장하지 못했습니다.')
    } finally {
      busy = false
    }
  }
  async function remove() {
    if (!selected.path || !confirm(draft.id + ' 에이전트 파일을 삭제할까요?')) return
    busy = true
    notice = ''
    error = ''
    try {
      const path = agentPath(selected)
      const key = actorKey(selected)
      const original = office
      let officeRevision: string | undefined
      if (
        office.avatars[key] ||
        office.parts.some((p) => p.memberIds.includes(key)) ||
        Object.values(office.world.items).some((i) => i.deskOwner === key)
      ) {
        const next: Office = structuredClone(office)
        delete next.avatars[key]
        for (const part of next.parts) {
          part.memberIds = part.memberIds.filter((id) => id !== key)
          if (part.leadAgent === key) delete part.leadAgent
        }
        for (const item of Object.values(next.world.items)) if (item.deskOwner === key) delete item.deskOwner
        officeRevision = await saveOffice(next)
      }
      try {
        await api.request(path, 'DELETE', undefined, etag)
      } catch (nativeError) {
        if (officeRevision) {
          try {
            await saveOffice(original, officeRevision)
          } catch {
            throw new Error(
              '에이전트 삭제와 현장 배정 복원에 실패했습니다. 최신 에이전트 파일과 자리를 확인하세요.',
            )
          }
        }
        throw nativeError
      }
      await list()
      await api.refresh()
      await select(entries.find((e) => actorKey(e) !== key) ?? { id: '' }, 'basic', true)
      notice = '에이전트를 삭제했습니다.'
    } catch (e) {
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
        aria-label="에이전트 추가"
        disabled={!writable || busy || loading}
        onclick={() => select({ id: '' }, 'basic', true)}>추가</button
      >
    </header>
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
            >{e.officeActor
              ? '현장 구성원'
              : a?.mode === 'primary'
                ? '주 에이전트'
                : a?.mode === 'subagent'
                  ? '하위 에이전트'
                  : e.path
                    ? '프로젝트 에이전트'
                    : '프로젝트 설정 에이전트'}
            {#if !e.officeActor}
              · {nativeModel(a?.model) || (e.path ? '기본 모델' : '실행 설정')}{/if}</small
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
            (selected.officeActor
              ? '.agent-office/office.json · ' + selected.officeActor
              : selected.id
                ? 'opencode · ' + selected.id
                : '.opencode/agents/' + (draft.id || '…') + '.md')}</small
        >
      </div>
      <div class="r-actions">
        <button disabled={busy || loading} onclick={() => select(selected)}>되돌리기</button><button
          class="primary"
          disabled={!writable || busy || loading || (locked && originalLook === JSON.stringify(look))}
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
          disabled={busy || loading || (selected.officeActor !== undefined && id !== 'appearance')}
          onclick={() => showSection(id)}>{label}</button
        >
      {/each}
    </div>
    {#if selected.id && !sourcePath && section !== 'appearance'}<p class="r-hint">
        프로젝트 Markdown 파일 밖에서 정의된 실행 설정은 읽기 전용입니다.
      </p>{/if}
    {#if section === 'basic'}
      <fieldset class="r-card r-grid" disabled={locked || busy || loading}>
        {#if !selected.id}<label class="r-wide"
            >에이전트 ID<input
              bind:value={draft.id}
              aria-invalid={bad === 'id'}
              placeholder="structure"
            /></label
          >{/if}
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
      <fieldset class="r-card" disabled={locked || busy || loading}>
        <div class="r-heading">
          <h3>MCP 도구</h3>
          <small>허용 {checked.length} / {toolList.length}</small>
        </div>
        {#if toolList.length}<div class="r-tool-grid">
            {#each toolList as t}
              {@const decision = ruleEffect(effectiveRules, t.id)}
              <div class="r-tool">
                <span class="r-mono">{t.id}</span>
                <small>{decision ? decisionLabels[decision] : '상속'} · {t.place}</small>
              </div>
            {/each}
          </div>
        {:else}<p>현재 발견된 MCP 도구가 없습니다.</p>{/if}
      </fieldset>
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
