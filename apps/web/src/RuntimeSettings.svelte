<script lang="ts">
  import type { Office } from '@agent-office/world/scene'
  import { onMount } from 'svelte'
  import { capabilityDisabled, capabilityPolicy } from '@agent-office/opencode-adapter/permissions'
  import Connections from './SettingsConnections.svelte'
  import Catalog from './SettingsCatalog.svelte'
  import Registry from './SettingsRegistry.svelte'
  import Agents from './SettingsAgents.svelte'
  import Permissions from './SettingsPermissions.svelte'
  import { emptyRuntime, type Config, type Runtime } from './runtime-forms'
  import { runtimeRequest, type RuntimeApi, type Source } from './runtime-api'
  import './runtime.css'
  let {
    page, tab, navigate, createTeamLeader,
    writable,
    office,
    saveOffice,
    refreshOffice,
    officeEtag,
    officeConflict,
    password = '',
  }: {
    page: string
    tab: string
    navigate: (path: string) => void
    createTeamLeader: () => Promise<Office>
    writable: boolean
    office: Office
    saveOffice: (office: Office, expected?: string) => Promise<string>
    refreshOffice: () => Promise<void>
    officeEtag: string
    officeConflict: () => void
    password?: string
  } = $props()
  let source = $state.raw<Source>(),
    runtime = $state.raw<Runtime>(emptyRuntime),
    files = $state<string[]>([]),
    error = $state(''),
    runtimeError = $state(''),
    inventoryReady = $state(false)
  let editing = $state(false),
    adding = $state(false)
  const catalogPage = $derived(page === 'connections')
  function edit(add: boolean) {
    adding = add
    source = undefined
    editing = true
    void load()
  }
  const req = runtimeRequest(() => password)
  let runtimeRevision = 0
  async function loadSource(path = '') {
    const response = await req<{ config: Config | null; path: string }>(
      'native/config' + (path ? '?file=' + encodeURIComponent(path) : ''),
    )
    source = { config: response.data.config ?? {}, path: response.data.path, etag: response.etag }
  }
  async function refresh() {
    const revision = ++runtimeRevision
    const r = await req<Runtime>('settings/runtime')
    if (revision === runtimeRevision) {
      runtime = r.data
      inventoryReady = true
      runtimeError = ''
    }
    return r.data
  }
  const api: RuntimeApi = {
    request: req,
    refresh,
    async setCapabilities(changes) {
      if (!source || !writable) throw new Error('이 프로젝트는 읽기 전용입니다.')
      const path = source.path
      await req('native/capabilities?file=' + encodeURIComponent(path), 'PUT', { changes }, source.etag)
      await loadSource(path)
      const current = await refresh()
      if (changes.some(({ kind, id, server, enabled }) =>
        capabilityDisabled(current.policies ?? [], capabilityPolicy(kind, id, server)) === enabled))
        throw new Error('기존 OpenCode 정책이 이 항목의 사용 상태에 우선 적용됩니다.')
    },
    async save(edits, secret, confirmationToken) {
      if (!source || !writable) throw new Error('이 프로젝트는 읽기 전용입니다.')
      if (edits.length || secret) {
        const path = source.path
        await req(
          'native/config?file=' + encodeURIComponent(path),
          'PUT',
          { edits, ...(secret && { secret }), confirmationToken },
          source.etag,
        )
        await loadSource(path)
      }
    },
  }
  async function load() {
    error = ''
    try {
      await loadSource()
      files = (await req<{ files: string[] }>('native/configs')).data.files
    } catch (e) {
      error = e instanceof Error ? e.message : '설정 원본을 열 수 없습니다.'
    }
  }
  onMount(() => {
    if (!catalogPage) void load()
    const update = () =>
      refresh().catch((e) => {
        runtimeError = e.message
      })
    void update()
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible' && page === 'capabilities') void update()
    }, 10000)
    return () => clearInterval(timer)
  })
</script>

<div class="runtime-settings">
  {#if error}<p class="r-error" role="alert">
      {error} <button onclick={load}>원본 다시 불러오기</button>
    </p>{/if}
  {#if runtimeError}<p class="r-error" role="alert">
      실행 상태를 조회할 수 없습니다. <button
        onclick={() => refresh().catch((e) => (runtimeError = e.message))}>다시 확인</button
      >
    </p>{/if}
  {#if catalogPage && editing}
    <div class="source-select">
      <button
        onclick={() => {
          editing = false
          error = ''
        }}>적용된 설정 보기</button
      >
      {#if source?.path && files.length < 2}
        · 프로젝트 파일 <code>{source.path}</code>{/if}
    </div>
  {/if}
  {#if page === 'capabilities'}
    {#if files.length > 1}<label class="source-select">설정 원본
      <select value={source?.path} onchange={(event) => loadSource(event.currentTarget.value).catch((e) => (error = e.message))}>
        {#each files as file}<option>{file}</option>{/each}
      </select>
    </label>{/if}
    <Registry {tab} {navigate} {runtime} {api} {source} {writable} reloadSource={() => loadSource(source?.path)} />
  {:else if catalogPage && !editing}
    <Catalog {writable} {api} {edit} />
  {:else if source && (inventoryReady || runtimeError || !['agents', 'permissions'].includes(page))}
    {#if files.length > 1 && page !== 'agents'}<label class="source-select"
        >{writable ? '편집할 원본' : '설정 원본'}<select
          value={source.path}
          onchange={(e) => loadSource(e.currentTarget.value).catch((e) => (error = e.message))}
          >{#each files as file}<option>{file}</option>{/each}</select
        ></label
      >{/if}
    {#key source.path}
      {#if page === 'connections'}<Connections
          {adding}
          {source}
          {runtime}
          {writable}
          {api}
          reload={() => loadSource(source!.path)}
        />
      {:else if page === 'permissions'}<Permissions
          {runtime}
          {source}
          {writable}
          {api}
          reload={() => loadSource(source!.path)}
        />
      {:else}<Agents {createTeamLeader} {source} {runtime} {writable} {api} {office} {saveOffice} {refreshOffice} {officeEtag} {officeConflict} />{/if}
    {/key}
  {:else if !error}<p class="r-hint">프로젝트 설정을 불러오는 중…</p>{/if}
</div>
