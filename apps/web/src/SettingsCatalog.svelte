<script lang="ts">
  import { onMount } from 'svelte'
  import type { ConfigOrigin } from '@agent-office/opencode-adapter/discovery'
  import type { RuntimeApi } from './runtime-api'
  import type { Runtime } from './runtime-forms'

  interface Item {
    id: string
    origin: ConfigOrigin
  }
  interface Catalog {
    readFrom: 'files' | 'server' | 'registry'
    smallModel?: Item
    defaultModel?: Item
    providers: (Item & { name: string; models: (Item & { name: string; disabled: boolean })[] })[]
    mcp: (Item & { type?: string; status?: string })[]
  }
  let {
    page,
    writable,
    api,
    runtime,
    edit,
  }: {
    page: string
    writable: boolean
    api: RuntimeApi
    runtime: Runtime
    edit: (add: boolean) => void
  } = $props()
  let catalog = $state.raw<Catalog>(),
    error = $state(''),
    busy = $state(false)
  async function refresh() {
    busy = true
    error = ''
    try {
      catalog = (await api.request<Catalog>('settings/catalog')).data
    } catch (e) {
      error = e instanceof Error ? e.message : '설정을 읽을 수 없습니다.'
    } finally {
      busy = false
    }
  }
  onMount(() => {
    void refresh()
  })
  const layers = {
    project: '프로젝트',
    'project-dir': '.opencode 디렉터리',
    global: '사용자 전역 설정',
    explicit: 'OPENCODE_CONFIG',
    'config-dir': 'OPENCODE_CONFIG_DIR',
    managed: '시스템 관리 설정',
    content: 'OPENCODE_CONFIG_CONTENT',
    runtime: 'opencode 서버',
  }
  const systems: Record<string, string> = {
    win32: 'Windows',
    darwin: 'macOS',
    linux: 'Linux',
    posix: '원격 POSIX',
    unknown: 'OS 미제공',
  }
  const statuses: Record<string, string> = {
    connected: '연결됨',
    disabled: '비활성',
    failed: '연결 실패',
    pending: '연결 중',
    needs_auth: '인증 필요',
  }
  let connections = $derived(page === 'connections')
  let liveStatus = $derived(new Map(runtime.mcp.map((server) => [server.name, server.status])))
  function status(id: string, fallback?: string) {
    const value = liveStatus.get(id) ?? fallback
    return value ? (statuses[value] ?? value) : '상태 미확인'
  }
</script>

{#snippet origin(item: Item, endpoint: string)}
  <small
    >읽어온 위치 · {systems[item.origin.os] ?? item.origin.os} · {layers[item.origin.layer]}
    <code>{item.origin.path ?? (item.origin.layer === 'content' ? 'OPENCODE_CONFIG_CONTENT' : endpoint)}</code
    ></small
  >
{/snippet}
<section class="r-detail r-full catalog">
  <header class="r-heading">
    <h1>{connections ? '연결 · 모델' : 'MCP 서버'}</h1>
    <div class="r-actions">
      <button disabled={busy} onclick={refresh}>다시 읽기</button>
      <button onclick={() => edit(false)}>{writable ? '프로젝트 설정 편집' : '프로젝트 설정 보기'}</button>
      {#if writable}
        <button
          class="primary"
          aria-label={connections ? '공급자 추가' : 'MCP 서버 추가'}
          onclick={() => edit(true)}>추가</button
        >
      {/if}
    </div>
  </header>
  {#if error}<p class="r-error" role="alert">{error}</p>{/if}
  {#if catalog}
    {#if catalog.readFrom === 'files'}<p class="r-hint">
        opencode 설정 API를 사용할 수 없어 로컬 설정 파일을 읽었습니다.
      </p>
    {:else if catalog.readFrom === 'registry'}<p class="r-hint">
        opencode가 제공한 실행 목록입니다. 서버에서 설정 원본을 제공하지 않습니다.
      </p>{/if}
    {#if connections}
      {#if catalog.defaultModel}<div class="r-card">
          <h3>기본 모델</h3>
          <b>{catalog.defaultModel.id}</b>{@render origin(catalog.defaultModel, '/api/config')}
        </div>{/if}
      {#if catalog.smallModel}<div class="r-card">
          <h3>소형 모델 · 대화 제목</h3>
          <b>{catalog.smallModel.id}</b>{@render origin(catalog.smallModel, '/api/config')}
        </div>{/if}
      {#each catalog.providers as provider (provider.id)}
        <details class="r-card">
          <summary>{provider.name} · {provider.id} · 모델 {provider.models.length}개</summary>
          {@render origin(provider, '/api/provider')}
          {#each provider.models as model (model.id)}
            <div class="r-tool">
              <b>{model.id}</b>
              {model.name !== model.id ? model.name : ''}
              {model.disabled ? '· 비활성' : ''}
              {@render origin(model, '/api/model')}
            </div>
          {/each}
        </details>
      {:else}<p>등록된 모델 공급자가 없습니다.</p>{/each}
    {:else}
      {#each catalog.mcp as server (server.id)}
        <section class="r-card">
          <h3>{server.id}</h3>
          <span
            >{server.type === 'local' ? '로컬 · ' : server.type === 'remote' ? '원격 · ' : ''}{status(
              server.id,
              server.status,
            )}</span
          >
          {@render origin(server, '/api/mcp')}
          {#each runtime.tools.filter((t) => t.server === server.id) as tool}
            <div class="r-tool"><b>{tool.tool}</b><small>{tool.description}</small></div>
          {/each}
        </section>
      {:else}<p>등록된 MCP 서버가 없습니다.</p>{/each}
    {/if}
  {:else if busy}<p>opencode 설정을 불러오는 중…</p>{/if}
</section>

<style>
  .catalog code {
    display: block;
    overflow-wrap: anywhere;
  }
</style>
