<script lang="ts">
  import { onMount } from 'svelte'
  import { ApiError } from './api'
  import { FieldError, skillSourceLabels, type Skill } from './runtime-forms'
  import type { RuntimeApi, Source } from './runtime-api'

  let { api, source, writable, reloadSource }: {
    api: RuntimeApi
    source?: Source
    writable: boolean
    reloadSource: () => Promise<void>
  } = $props()

  interface SkillDraft {
    id: string
    description: string
    markdown: string
  }
  let skills = $state.raw<Skill[]>([])
  let query = $state('')
  let draft = $state<SkillDraft>()
  let editingId = $state('')
  let etag = $state('"missing"')
  let saving = $state(false)
  let loading = $state(true)
  let error = $state('')
  let listError = $state('')
  let notice = $state('')
  let invalid = $state('')
  let conflict = $state<'skill' | 'url' | ''>('')
  let url = $state('')
  let revision = 0
  const filtered = $derived(skills.filter(skill =>
    [skill.id, skill.name, skill.description].some(value => value.toLowerCase().includes(query.trim().toLowerCase())),
  ))
  const resource = (id: string) => 'native/skills/' + encodeURIComponent(id)

  async function refresh(observed?: (rows: Skill[]) => boolean) {
    const request = ++revision
    loading = true
    listError = ''
    try {
      for (let attempt = 0; attempt < 6; attempt++) {
        const rows = (await api.request<Skill[]>('settings/skills')).data
        if (revision !== request) return
        skills = rows
        if (!observed || observed(rows) || attempt === 5) break
        // OpenCode applies watched filesystem writes after its debounce.
        await new Promise(resolve => setTimeout(resolve, 200))
      }
    } catch (e) {
      if (revision === request)
        listError = e instanceof Error ? e.message : '스킬 목록을 불러오지 못했습니다.'
    } finally {
      if (revision === request) loading = false
    }
  }

  function resetFeedback() {
    notice = ''
    error = ''
    invalid = ''
    conflict = ''
  }

  function create() {
    resetFeedback()
    editingId = ''
    etag = '"missing"'
    draft = { id: '', description: '', markdown: '' }
  }

  async function edit(id: string) {
    saving = true
    resetFeedback()
    try {
      const response = await api.request<SkillDraft & { exists: boolean }>(resource(id))
      if (!response.data.exists) throw new Error('스킬 파일이 삭제되었습니다.')
      const { description, markdown } = response.data
      draft = { id, description, markdown }
      editingId = id
      etag = response.etag
    } catch (e) {
      error = e instanceof Error ? e.message : '스킬을 열 수 없습니다.'
    } finally {
      saving = false
    }
  }

  function failed(e: unknown, target: 'skill' | 'url' = 'skill') {
    invalid = e instanceof FieldError ? e.field : ''
    conflict = e instanceof ApiError && e.status === 412 ? target : ''
    error = e instanceof Error ? e.message : '변경을 저장하지 못했습니다.'
  }

  async function save() {
    if (!draft || !writable || saving) return
    saving = true
    resetFeedback()
    try {
      if (draft.id === 'venv')
        throw new FieldError('id', 'OpenCode가 검색할 수 있도록 venv 이외의 ID를 사용하세요.')
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(draft.id) || draft.id.length > 64)
        throw new FieldError('id', '스킬 ID는 영문 소문자, 숫자, 하이픈으로 1~64자를 입력하세요.')
      const saved = await api.request(resource(draft.id), 'PUT', {
        description: draft.description,
        markdown: draft.markdown,
      }, etag)
      etag = saved.etag
      editingId = draft.id
      const id = editingId
      const description = draft.description.trim()
      await refresh(rows => rows.some(skill => skill.id === id && skill.editable && skill.description === description))
      notice = '스킬을 저장했습니다.'
    } catch (e) {
      failed(e)
    } finally {
      saving = false
    }
  }

  async function remove() {
    if (!editingId || !writable || saving || !confirm(editingId + ' 스킬을 삭제할까요?')) return
    saving = true
    resetFeedback()
    try {
      const id = editingId
      await api.request(resource(id), 'DELETE', undefined, etag)
      draft = undefined
      editingId = ''
      await refresh(rows => !rows.some(skill => skill.id === id && skill.editable))
      notice = '스킬을 삭제했습니다.'
    } catch (e) {
      failed(e)
    } finally {
      saving = false
    }
  }

  async function addUrl() {
    if (!source || !writable || saving) return
    saving = true
    resetFeedback()
    try {
      await api.request('native/skills?file=' + encodeURIComponent(source.path), 'POST', { url }, source.etag)
      url = ''
      notice = '스킬 저장소를 등록했습니다.'
      await reloadSource()
      await refresh()
    } catch (e) {
      failed(e, 'url')
    } finally {
      saving = false
    }
  }
  onMount(() => { void refresh() })
</script>

<section class="r-detail r-full" aria-label="스킬 관리">
  <header class="r-heading">
    <h1>스킬</h1>
    <div class="r-actions">
      <button disabled={loading || saving} onclick={() => refresh()}>목록 새로고침</button>
      <button class="primary" disabled={!writable || saving} onclick={create}>새 스킬</button>
    </div>
  </header>
  {#if listError}<p class="r-error" role="alert">{listError}</p>{/if}
  {#if error}<p class="r-error" role="alert">
    {error}
    {#if conflict === 'skill' && draft}<button disabled={saving} onclick={() => edit(draft!.id)}>초안 버리고 원본 다시 불러오기</button>{/if}
    {#if conflict === 'url'}<button disabled={saving} onclick={() => {
      void reloadSource().then(resetFeedback).catch(e => failed(e, 'url'))
    }}>설정 원본 다시 불러오기</button>{/if}
  </p>{/if}
  {#if notice}<p class="r-result" role="status">{notice}</p>{/if}
  {#if draft}
    <form class="r-card" onsubmit={(e) => { e.preventDefault(); void save() }}>
      <h2>{editingId || '새 프로젝트 스킬'}</h2>
      <label>스킬 ID<input bind:value={draft.id} placeholder="yield-guide" required maxlength="64"
        aria-invalid={invalid === 'id'} disabled={!!editingId || saving || !writable} /></label>
      <label>설명<textarea rows="2" bind:value={draft.description} required maxlength="1024"
        placeholder="에이전트가 이 스킬을 언제 사용해야 하는지 설명하세요."
        aria-invalid={invalid === 'description'} disabled={saving || !writable}></textarea></label>
      <label>Markdown 본문<textarea class="r-mono" rows="12" bind:value={draft.markdown}
        aria-invalid={invalid === 'markdown'} disabled={saving || !writable}></textarea></label>
      <div class="r-heading">
        <div class="r-actions">
          <button class="primary" type="submit" disabled={saving || !writable}>스킬 저장</button>
          <button type="button" disabled={saving} onclick={() => { draft = undefined; editingId = ''; resetFeedback() }}>닫기</button>
        </div>
        {#if editingId}<button type="button" disabled={saving || !writable} onclick={remove}>스킬 삭제</button>{/if}
      </div>
    </form>
  {/if}
  <section class="r-card" aria-label="발견된 스킬">
    <h2>발견된 스킬</h2>
    <label>스킬 검색<input type="search" bind:value={query} placeholder="이름 또는 설명" /></label>
    {#each filtered as skill (skill.id)}
      <div class="skill-entry">
        <div class="r-heading">
          <strong>{skill.name}</strong>
          <div class="r-actions">
            <small>{skillSourceLabels[skill.source]}</small>
            {#if writable && skill.editable}
              <button aria-label={skill.name + ' 편집'} disabled={saving} onclick={() => edit(skill.id)}>편집</button>
            {/if}
          </div>
        </div>
        {#if skill.id !== skill.name}<code>{skill.id}</code>{/if}
        {#if skill.description}<p>{skill.description}</p>{/if}
        {#if skill.agents.length}
          <details>
            <summary>사용 가능한 에이전트 {skill.agents.length}명</summary>
            <ul>
              {#each skill.agents as agent (agent.id)}
                <li>{agent.id}{agent.effect === 'ask' ? ' (확인 필요)' : ''}</li>
              {/each}
            </ul>
          </details>
        {:else}<small>사용 가능한 에이전트가 없습니다.</small>{/if}
      </div>
    {:else}
      <p>{loading ? '스킬을 불러오는 중…' : query ? '검색 결과가 없습니다.' : '프로젝트 스킬을 만들거나 URL 저장소를 등록하세요.'}</p>
    {/each}
  </section>
  {#if writable}
    <form class="r-card" onsubmit={(e) => { e.preventDefault(); void addUrl() }}>
      <h2>스킬 URL 등록</h2>
      <label>스킬 저장소 URL<input type="url" bind:value={url} required
        aria-invalid={invalid === 'url'} placeholder="https://skills.example.com/registry/" /></label>
      <small>저장소 주소 아래에 OpenCode가 읽을 index.json 파일이 필요합니다.</small>
      <div class="r-actions"><button disabled={saving || !source}>URL 추가</button></div>
    </form>
  {/if}
</section>

<style>
  .skill-entry {
    display: grid;
    gap: 4px;
    overflow-wrap: anywhere;
    border-top: 1px solid var(--line);
    padding-block: 10px 0;
  }
  .skill-entry p, .skill-entry ul { margin: 0; }
  .skill-entry ul { padding-inline-start: 20px; }
</style>
