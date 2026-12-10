<script lang="ts">
  import { onMount } from 'svelte'
  import { previewTool, type Office } from '@agent-office/world/scene'
  import { gowns } from './office-settings'
  import PermissionRules from './PermissionRules.svelte'
  import {
    FieldError,
    agentDraft,
    agentEdits,
    allows,
    editRules,
    expandPrompt,
    modelChoices,
    nativeModel,
    nativeTool,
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
    onAppearance,
  }: {
    source: Source
    runtime: Runtime
    writable: boolean
    api: RuntimeApi
    office: Office
    saveOffice: (office: Office) => Promise<unknown>
    onAppearance?: (id: string) => void
  } = $props()
  interface AgentDoc {
    metadata: AgentMetadata
    prompt: string
    template?: string
    path: string | null
    text: string | null
  }
  type Entry = { id: string; path?: string }
  const colors = ['#155d91', '#2f8059', '#9c4829', '#8c731f', '#6a5ba8']
  let files = $state<string[]>([]),
    selected = $state<Entry>({ id: '' }),
    sourceMeta = $state.raw<AgentMetadata>({}),
    etag = $state('"missing"')
  let draft = $state(agentDraft('')),
    look = $state<Appearance>({ displayName: '', preset: 'generic', desk: '', gowning: 'random' }),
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
    query = $state(''),
    presets = $state<string[]>(['generic'])
  let entries = $derived.by(() => {
    const local: Entry[] = files.map((path) => ({
      path,
      id: path.replace(/^\.opencode\/agents?\//, '').replace(/\.md$/, ''),
    }))
    const ids = new Set(local.map((e) => e.id))
    return [...local, ...runtime.agents.filter((a) => !ids.has(a.id)).map((a) => ({ id: a.id }) as Entry)]
  })
  let locked = $derived(!writable || !!(selected.id && !selected.path))
  let toolList = $derived(
    runtime.tools
      .filter((t) => t.server)
      .map((t) => {
        const p = previewTool(office, t, draft.id)
        return {
          id: nativeTool(t),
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
    Object.entries(office.world.items).filter(
      ([, i]) => i.capabilities.includes('seat') && (!i.deskOwner || i.deskOwner === 'agent/' + draft.id),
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
    files = (await api.request<{ files: string[] }>('native/agents')).data.files
  }
  async function select(e: Entry) {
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
        meta = runtime.agents.find((a) => a.id === e.id) ?? source.config.agents?.[e.id] ?? {}
        prompt = (meta as AgentMetadata & { system?: string }).system ?? ''
      }
      selected = e
      sourceMeta = meta
      etag = version
      originalPrompt = prompt
      originalTemplate = template ?? prompt
      sourcePath = path
      draft = agentDraft(e.id, meta, originalTemplate, !e.id)
      look = officeAppearance(office, e.id)
      originalLook = JSON.stringify(look)
      appearancePending = false
    } catch (e) {
      error = e instanceof Error ? e.message : '원본을 불러오지 못했습니다.'
    } finally {
      busy = false
    }
  }
  async function open() {
    try {
      await list()
      await select(entries[0] ?? { id: '' })
    } catch (e) {
      error = e instanceof Error ? e.message : '목록을 불러오지 못했습니다.'
    } finally {
      loading = false
    }
  }
  onMount(() => {
    void open()
    void fetch('/assets/characters/avatar-catalog.json')
      .then((r) => (r.ok ? r.json() : null))
      .then((c) => {
        if (c?.presets) presets = Object.keys(c.presets)
      })
      .catch(() => {})
  })
  function toggle(id: string, on: boolean) {
    // New agents start with deny-all. Code Mode is the native MCP dispatcher.
    if (!selected.id && on && !allows(draft.permissions, 'execute'))
      draft.permissions = editRules(draft.permissions, 'execute', true)
    draft.permissions = editRules(draft.permissions, id, on)
  }
  async function save() {
    if (locked || busy) return
    busy = true
    error = ''
    notice = ''
    bad = ''
    let savedNative = false
    try {
      const creating = !selected.id
      if (creating && entries.some((e) => e.id === draft.id))
        throw new FieldError('id', '이미 사용 중인 에이전트 ID입니다.')
      const id = draft.id,
        edits = agentEdits(draft, sourceMeta)
      const target = selected.path ? selected : { id, path: '.opencode/agents/' + id + '.md' }
      const updatedOffice =
        creating || appearancePending || originalLook !== JSON.stringify(look)
          ? officeAssignment(office, id, look)
          : undefined
      const promptChanged = creating || originalPrompt !== compiled || draft.prompt !== originalTemplate
      if (edits.length || promptChanged) {
        const r = await api.request<{ etag: string }>(
          agentPath(target),
          'PUT',
          { edits, ...(promptChanged ? { prompt: compiled, template: draft.prompt } : {}) },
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
        if (creating) await list()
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
      const original = await api.request<AgentDoc>(path)
      const removed = await api.request<{ etag: string }>(path, 'DELETE', undefined, etag)
      const key = 'agent/' + draft.id
      if (office.avatars[key] || Object.values(office.world.items).some((i) => i.deskOwner === key)) {
        const next: Office = JSON.parse(JSON.stringify(office))
        delete next.avatars[key]
        for (const item of Object.values(next.world.items)) if (item.deskOwner === key) delete item.deskOwner
        try {
          await saveOffice(next)
        } catch (officeError) {
          // If the Office revision went stale, restore the native agent only while the filename is still vacant.
          if (original.data.text !== null) {
            try {
              await api.request(path, 'PUT', { text: original.data.text }, removed.etag || removed.data.etag)
            } catch {
              throw new Error(
                '현장 저장 중 원본이 다시 변경됐습니다. 에이전트 목록과 자리 배정을 확인하세요.',
              )
            }
          }
          throw officeError
        }
      }
      await list()
      await api.refresh()
      await select(entries[0] ?? { id: '' })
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
        onclick={() => select({ id: '' })}>추가</button
      >
    </header>
    <p>opencode 에이전트 파일을 그대로 편집합니다.</p>
    {#each entries as e, i}
      {@const a = runtime.agents.find((v) => v.id === e.id)}
      <button
        class="r-row"
        class:chosen={selected.id === e.id && selected.path === e.path}
        disabled={busy}
        onclick={() => select(e)}
      >
        <span
          class="r-avatar"
          style:background={office.avatars['agent/' + e.id]?.colors?.top || colors[i % colors.length]}
        ></span>
        <span
          ><b>{office.avatars['agent/' + e.id]?.displayName || e.id}</b><small
            >{a?.mode === 'primary'
              ? '주 에이전트'
              : a?.mode === 'subagent'
                ? '하위 에이전트'
                : e.path
                  ? '프로젝트 에이전트'
                  : '실행 중인 에이전트'} · {nativeModel(a?.model) ||
              (e.path ? '기본 모델' : '읽기 전용')}</small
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
            (selected.id ? 'opencode · 실행 설정' : '.opencode/agents/' + (draft.id || '…') + '.md')}</small
        >
      </div>
      <div class="r-actions">
        <button disabled={busy} onclick={() => select(selected)}>되돌리기</button><button
          class="primary"
          disabled={locked || busy || loading}
          onclick={save}>에이전트 저장</button
        >
      </div>
    </header>
    {#if error}<p class="r-error" role="alert">{error}</p>{/if}{#if notice}<p class="r-result" role="status">
        {notice}
      </p>{/if}
    {#if selected.id && !sourcePath}<p class="r-hint">
        이 에이전트는 프로젝트 Markdown 파일 밖에서 정의되어 읽기 전용입니다.
      </p>{/if}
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
          ><option value="">상속</option><option value="subagent">하위 에이전트 (리더가 위임)</option><option
            value="primary">주 에이전트</option
          ><option value="all">전체</option></select
        ></label
      >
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
    <fieldset class="r-card" disabled={locked || busy || loading}>
      <div class="r-heading">
        <h3>MCP 도구</h3>
        <small>허용 {checked.length} / {toolList.length}</small>
      </div>
      {#if toolList.length}<div class="r-tool-grid">
          {#each toolList as t}<label class="r-tool-check"
              ><input
                type="checkbox"
                checked={allows(effectiveRules, t.id)}
                onchange={(e) => toggle(t.id, e.currentTarget.checked)}
              /><span><span class="r-mono">{t.id}</span><small>현장에서: {t.place}</small></span></label
            >{/each}
        </div>
      {:else}<p>현재 발견된 MCP 도구가 없습니다.</p>{/if}
    </fieldset>
    <div class="r-grid">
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
        <small>opencode는 팀·도구·활동 이름을 채운 본문을 읽습니다. 변수는 다음 편집을 위해 보존합니다.</small
        >
      </fieldset>
      <fieldset class="r-card" disabled={locked || busy || loading}>
        <h3>현장 모습</h3>
        <label>표시 이름<input bind:value={look.displayName} placeholder={draft.id} /></label>
        <label
          >아바타 프리셋<select aria-label="아바타 프리셋" bind:value={look.preset}
            >{#each [...new Set([look.preset, ...presets])] as p}<option>{p}</option>{/each}</select
          ></label
        >
        <label
          >자리<select aria-label="자리" bind:value={look.desk} aria-invalid={bad === 'desk'}
            ><option value="">자동 배정</option>{#each desks as [id, item]}<option value={id}
                >{item.label}</option
              >{/each}</select
          ></label
        >
        <label
          >방진복 착용 동작<select aria-label="방진복 착용 동작" bind:value={look.gowning}
            >{#each Object.entries(gowns) as [k, v]}<option value={k}>{v}</option>{/each}</select
          ></label
        >
        {#if selected.id && onAppearance}<button
            class="r-link"
            onclick={() => onAppearance?.('agent/' + selected.id)}>외형 꾸미기 열기</button
          >{/if}
      </fieldset>
    </div>
    <details class="r-card">
      <summary>에이전트 권한</summary>
      <p>
        동작·대상에 마지막으로 일치하는 규칙을 적용합니다. 위임은 subagent 동작과 대상 에이전트 ID로
        지정합니다.
      </p>
      <PermissionRules bind:rules={draft.permissions} disabled={locked || busy || loading} />
    </details>
    <details class="r-card">
      <summary>유효 설정 미리보기</summary>
      <pre>{JSON.stringify(fullPreview, null, 2)}</pre>
    </details>
    {#if selected.path}<div>
        <button disabled={locked || busy} onclick={remove}>에이전트 삭제</button>
      </div>{/if}
  </section>
</div>
