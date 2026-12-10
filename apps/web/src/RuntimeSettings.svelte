<script lang="ts">
  import type { Office } from '@agent-office/world/scene'
  import { onMount } from 'svelte'
  import Connections from './SettingsConnections.svelte'
  import Mcp from './SettingsMcp.svelte'
  import Agents from './SettingsAgents.svelte'
  import Permissions from './SettingsPermissions.svelte'
  import { emptyRuntime, type Config, type Runtime } from './runtime-forms'
  import { runtimeRequest, type RuntimeApi, type Source } from './runtime-api'
  import './runtime.css'
  let {
    page,
    writable,
    office,
    saveOffice,
    password = '',
  }: {
    page: string
    writable: boolean
    office: Office
    saveOffice: (office: Office, expected?: string) => Promise<string>
    password?: string
  } = $props()
  let source = $state.raw<Source>(),
    runtime = $state.raw<Runtime>(emptyRuntime),
    files = $state<string[]>([]),
    error = $state(''),
    runtimeError = $state(''),
    inventoryReady = $state(false)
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
    void load()
    const update = () =>
      refresh().catch((e) => {
        runtimeError = e.message
      })
    void update()
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible' && page === 'mcp') void update()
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
  {#if source && (inventoryReady || runtimeError || !['agents', 'permissions'].includes(page))}
    {#if files.length > 1 && page !== 'agents'}<label class="source-select"
        >편집할 원본<select
          value={source.path}
          onchange={(e) => loadSource(e.currentTarget.value).catch((e) => (error = e.message))}
          >{#each files as file}<option>{file}</option>{/each}</select
        ></label
      >{/if}
    {#key source.path}
      {#if page === 'connections'}<Connections
          {source}
          {runtime}
          {writable}
          {api}
          reload={() => loadSource(source!.path)}
        />
      {:else if page === 'mcp'}<Mcp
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
      {:else}<Agents {source} {runtime} {writable} {api} {office} {saveOffice} />{/if}
    {/key}
  {:else if !error}<p class="r-hint">프로젝트 설정을 불러오는 중…</p>{/if}
</div>
