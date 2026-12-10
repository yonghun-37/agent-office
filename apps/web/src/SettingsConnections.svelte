<script lang="ts">
  import { untrack } from 'svelte'
  import {
    FieldError,
    fieldEdit,
    modelChoices,
    nativeModel,
    providerDraft,
    providerEdits,
    type Runtime,
  } from './runtime-forms'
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
  let selected = $state(untrack(() => (adding ? '' : (Object.keys(source.config.providers ?? {})[0] ?? ''))))
  let draft = $state(untrack(() => providerDraft(selected, source.config.providers?.[selected])))
  let model = $state(untrack(() => nativeModel(source.config.model))),
    small = $state(untrack(() => nativeModel(source.config.agents?.title?.model)))
  let choices = $derived(modelChoices(source.config, runtime.models)),
    filter = $state(''),
    custom = $state('')
  let error = $state(''),
    bad = $state(''),
    notice = $state(''),
    busy = $state(false),
    probe = $state(''),
    tab = $state<'provider' | 'defaults'>('provider')
  function select(id: string) {
    selected = id
    draft = providerDraft(id, source.config.providers?.[id])
    tab = 'provider'
    filter = ''
    error = ''
    notice = ''
    probe = ''
    custom = ''
    bad = ''
  }
  async function run(action: () => Promise<void> | void) {
    if (busy) return
    busy = true
    error = ''
    bad = ''
    notice = ''
    try {
      await action()
    } catch (e) {
      bad = e instanceof FieldError ? e.field : ''
      error = e instanceof Error ? e.message : '연결 정보를 확인하세요.'
    } finally {
      busy = false
    }
  }
  function edits() {
    if (!selected && Object.hasOwn(source.config.providers ?? {}, draft.id))
      throw new FieldError('id', '이미 사용 중인 공급자 ID입니다.')
    return providerEdits(draft, source.config.providers?.[selected])
  }
  function addModels(ids: string[]) {
    for (const id of ids)
      if (id && !draft.models.some((m) => m.id === id)) draft.models.push({ id, name: id, enabled: true })
  }
  async function testConnection() {
    edits()
    const { data } = await api.request<{ models: string[] }>('native/provider-test', 'POST', {
      id: draft.id,
      file: source.path,
      baseURL: draft.url,
      env: !draft.secret && !draft.clearKey ? draft.env || undefined : undefined,
      apiKey: draft.secret || undefined,
    })
    addModels(data.models)
    probe = '연결됨 · 모델 ' + data.models.length + '개'
  }
  async function save() {
    const id = draft.id
    await api.save(edits(), draft.secret ? { provider: id, value: draft.secret } : undefined)
    select(id)
    notice = '연결을 저장했습니다.'
  }
  async function saveDefaults() {
    const title = source.config.agents?.title
    await api.save([
      ...(model === nativeModel(source.config.model)
        ? []
        : fieldEdit(['model'], source.config.model, model || undefined)),
      ...(small === nativeModel(title?.model)
        ? []
        : fieldEdit(['agents', 'title', 'model'], title?.model, small || undefined)),
    ])
    notice = '기본 모델을 저장했습니다.'
  }
  async function remove() {
    const uses = runtime.agents
      .filter((a) => nativeModel(a.model).startsWith(selected + '/'))
      .map((a) => a.id)
    if (
      !confirm(
        selected + ' 연결을 삭제할까요?' + (uses.length ? '\n사용하는 에이전트: ' + uses.join(', ') : ''),
      )
    )
      return
    await api.save([{ path: ['providers', selected], remove: true }])
    select(Object.keys(source.config.providers ?? {})[0] ?? '')
    notice = '연결을 삭제했습니다.'
  }
  function defaults() {
    tab = 'defaults'
    model = nativeModel(source.config.model)
    small = nativeModel(source.config.agents?.title?.model)
    notice = ''
    error = ''
  }
</script>

<div class="r-layout">
  <section class="r-list" aria-label="공급자 목록">
    <header class="r-heading">
      <h1>연결 · 모델</h1>
      <button aria-label="공급자 추가" disabled={!writable || busy} onclick={() => select('')}>추가</button>
    </header>
    <p>프로젝트에서 사용하는 모델 공급자를 관리합니다.</p>
    {#each Object.entries(source.config.providers ?? {}) as [id, p]}
      <button
        class:chosen={selected === id && tab === 'provider'}
        class="r-row"
        disabled={busy}
        onclick={() => select(id)}
      >
        <span class="r-monogram">{(p.name || id).slice(0, 1).toUpperCase()}</span><span
          ><b>{p.name || id}</b><small>{id} · 모델 {Object.keys(p.models ?? {}).length}개</small></span
        >
      </button>
    {/each}
    <button class="r-row" class:chosen={tab === 'defaults'} disabled={busy} onclick={defaults}
      ><span class="r-monogram model-icon">M</span><span
        ><b>기본 모델 설정</b><small>{nativeModel(source.config.model) || 'opencode 기본값'}</small></span
      ></button
    >
  </section>
  <section class="r-detail" aria-label={tab === 'defaults' ? '기본 모델 설정' : '연결 편집'}>
    <header class="r-heading">
      <div>
        <h2>{tab === 'defaults' ? '기본 모델 설정' : selected ? draft.name || selected : '새 공급자'}</h2>
        <small class="r-mono">{source.path}</small>
      </div>
      <div class="r-actions">
        <button
          disabled={busy}
          onclick={() =>
            run(async () => {
              await reload()
              if (tab === 'defaults') defaults()
              else select(selected)
            })}>되돌리기</button
        >
        <button
          class="primary"
          disabled={!writable || busy}
          onclick={() => run(tab === 'defaults' ? saveDefaults : save)}
          >{tab === 'defaults' ? '기본 모델 저장' : '연결 저장'}</button
        >
      </div>
    </header>
    {#if error}<p class="r-error" role="alert">{error}</p>{/if}{#if notice}<p class="r-result" role="status">
        {notice}
      </p>{/if}
    {#if tab === 'defaults'}
      <fieldset class="r-card" disabled={!writable || busy}>
        <h3>프로젝트 모델</h3>
        <label
          >기본 모델<select aria-label="기본 모델" bind:value={model}
            ><option value="">opencode 기본값</option
            >{#each [...new Set([model, ...choices].filter(Boolean))] as id}<option>{id}</option
              >{/each}</select
          ></label
        >
        <label
          >소형 모델 · 대화 제목<select aria-label="소형 모델 · 대화 제목" bind:value={small}
            ><option value="">기본값 따름</option
            >{#each [...new Set([small, ...choices].filter(Boolean))] as id}<option>{id}</option
              >{/each}</select
          ></label
        >
        <p>opencode 2.3.2는 대화 제목을 만드는 title 에이전트에 소형 모델을 지정할 수 있습니다.</p>
      </fieldset>
    {:else}
      <fieldset class="r-card" disabled={!writable || busy}>
        <h3>OpenAI 호환 연결</h3>
        <div class="r-grid">
          <label
            >공급자 ID<input
              bind:value={draft.id}
              disabled={!!selected}
              aria-invalid={bad === 'id'}
              placeholder="plant"
            /></label
          >
          <label>표시 이름<input bind:value={draft.name} placeholder="현장 모델 서버" /></label>
          <label class="r-wide"
            >기본 URL<input
              bind:value={draft.url}
              aria-invalid={bad === 'url'}
              placeholder="https://server.example/v1"
            /></label
          >
          <label
            >API 키 환경 변수<input
              bind:value={draft.env}
              aria-invalid={bad === 'env'}
              disabled={!!draft.secret || draft.clearKey}
              placeholder="MODEL_API_KEY"
            /></label
          >
          <label
            >새 API 키<input
              type="password"
              disabled={draft.clearKey}
              bind:value={draft.secret}
              autocomplete="new-password"
              placeholder={source.config.providers?.[selected]?.settings?.apiKey ? '키 설정됨' : '선택 사항'}
            /></label
          >
          {#if source.config.providers?.[selected]?.settings?.apiKey}<label class="r-check r-wide"
              ><input
                type="checkbox"
                bind:checked={draft.clearKey}
                onchange={() => {
                  if (draft.clearKey) {
                    draft.secret = ''
                    draft.env = ''
                  }
                }}
              />저장된 키 연결 해제</label
            >{/if}
        </div>
        <div class="r-actions">
          <button disabled={draft.clearKey} onclick={() => run(testConnection)}>연결 확인</button><span
            role="status">{probe}</span
          >
        </div>
      </fieldset>
      <fieldset class="r-card" disabled={!writable || busy}>
        <div class="r-heading">
          <h3>모델</h3>
          <small>사용 {draft.models.filter((m) => m.enabled).length} / {draft.models.length}</small>
        </div>
        {#if draft.models.length}<label
            >모델 검색<input type="search" bind:value={filter} placeholder="모델 ID 또는 이름" /></label
          >{/if}
        {#each draft.models as m}{#if (m.id + ' ' + m.name).toLowerCase().includes(filter.toLowerCase())}
            <div class="r-model">
              <label class="r-check"
                ><input type="checkbox" bind:checked={m.enabled} /><span>{m.id}</span></label
              ><input aria-label={m.id + ' 표시 이름'} bind:value={m.name} />
            </div>
          {/if}{/each}
        <div class="r-actions">
          <input
            aria-label="직접 등록할 모델 ID"
            bind:value={custom}
            placeholder="모델 ID 직접 등록"
          /><button
            disabled={!custom.trim()}
            onclick={() => {
              addModels([custom.trim()])
              custom = ''
            }}>모델 추가</button
          >
        </div>
      </fieldset>
      {#if selected}<div>
          <button disabled={!writable || busy} onclick={() => run(remove)}>공급자 삭제</button>
        </div>{/if}
    {/if}
  </section>
</div>
