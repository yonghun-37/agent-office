<script lang="ts">
  import { onMount } from 'svelte'
  import CapabilityRow from './CapabilityRow.svelte'
  import ChatAnswer from './ChatAnswer.svelte'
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
  let importMode = $state<'document' | 'folder' | 'registry' | ''>('')
  let importId = $state('')
  let importText = $state('')
  let preview = $state(false)
  let addMenu = $state<HTMLDetailsElement>()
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
    importMode = ''
    if (addMenu) addMenu.open = false
    preview = false
    editingId = ''
    etag = '"missing"'
    draft = { id: '', description: '', markdown: '' }
  }

  async function edit(id: string) {
    saving = true
    resetFeedback()
    importMode = ''
    preview = false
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

  async function remove(id = editingId) {
    if (!id || !writable || saving || !confirm(id + ' 스킬을 삭제할까요?')) return
    saving = true
    resetFeedback()
    try {
      const revision = id === editingId ? etag : (await api.request(resource(id))).etag
      await api.request(resource(id), 'DELETE', undefined, revision)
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
      importMode = ''
      notice = '스킬 저장소를 등록했습니다.'
      await reloadSource()
      await refresh()
    } catch (e) {
      failed(e, 'url')
    } finally {
      saving = false
    }
  }
  function importSkill(mode: typeof importMode) {
    resetFeedback()
    importMode = mode
    inputReset()
    if (addMenu) addMenu.open = false
    draft = undefined
    editingId = ''
  }
  function inputReset() {
    importId = ''
    url = ''
    importText = ''
  }
  async function readFiles(list: FileList | null) {
    const files = [...(list ?? [])]
    const markdown = (importMode === 'folder'
      ? files.filter(file => file.name === 'SKILL.md')
      : files.filter(file => /\.md$/i.test(file.name)))
    const file = markdown[0]
    if (!file || markdown.length !== 1 || file.size > 1048576) {
      error = '1MB 이하의 SKILL.md 한 개를 선택하세요.'
      return
    }
    const name = file.webkitRelativePath.split('/').at(-2) || file.name.replace(/\.md$/i, '')
    importId = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 64).replace(/-$/, '')
    importText = await file.text()
    url = ''
    error = ''
  }
  async function saveImport() {
    if (!writable || saving) return
    saving = true
    resetFeedback()
    try {
      const id = importId
      await api.request('native/skills/import', 'POST', { id, ...(url.trim() ? { url } : { content: importText }) })
      importMode = ''
      await refresh(rows => rows.some(row => row.id === id))
      notice = '스킬을 가져왔습니다.'
    } catch (e) { failed(e) } finally { saving = false }
  }
  async function toggle(id: string, enabled: boolean) {
    saving = true
    resetFeedback()
    try {
      await api.setCapabilities([{ kind: 'skill', id, enabled }])
      await refresh()
    } catch (e) { failed(e, 'url') } finally { saving = false }
  }
  onMount(() => { void refresh() })
</script>

<div class="cap-toolbar">
  <input type="search" aria-label="스킬 검색" bind:value={query} placeholder="이름 또는 설명 검색" />
  <div class="r-actions">
    <button disabled={loading || saving} onclick={() => refresh()}>새로고침</button>
    <details class="cap-menu" bind:this={addMenu}>
      <summary class="cap-add" aria-disabled={!writable}>+ 추가</summary>
      <div class="cap-menu-items">
        <button disabled={!writable || saving} onclick={create}>새 스킬</button>
        <button disabled={!writable || saving} onclick={() => importSkill('document')}>Markdown 가져오기</button>
        <button disabled={!writable || saving} onclick={() => importSkill('folder')}>폴더에서 가져오기</button>
        <button disabled={!writable || saving || !source} onclick={() => importSkill('registry')}>URL 저장소 연결</button>
      </div>
    </details>
  </div>
</div>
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
    <div class="r-grid">
      <label>스킬 ID<input bind:value={draft.id} placeholder="yield-guide" required maxlength="64"
        aria-invalid={invalid === 'id'} disabled={!!editingId || saving || !writable} /></label>
      <label>설명<input bind:value={draft.description} required maxlength="1024"
        placeholder="스킬을 사용하는 상황" aria-invalid={invalid === 'description'} disabled={saving || !writable} /></label>
    </div>
    <div class="r-actions" aria-label="본문 보기">
      <button type="button" aria-pressed={!preview} onclick={() => preview = false}>편집</button>
      <button type="button" aria-pressed={preview} onclick={() => preview = true}>미리보기</button>
    </div>
    {#if preview}
      <div class="skill-preview" aria-label="Markdown 미리보기"><ChatAnswer text={draft.markdown} full /></div>
    {:else}
      <label>Markdown 본문<textarea class="r-mono" rows="9" bind:value={draft.markdown}
        aria-invalid={invalid === 'markdown'} disabled={saving || !writable}></textarea></label>
    {/if}
    <div class="r-actions">
      <button class="primary" type="submit" disabled={saving || !writable}>스킬 저장</button>
      <button type="button" disabled={saving} onclick={() => { draft = undefined; editingId = ''; resetFeedback() }}>닫기</button>
    </div>
  </form>
{/if}
{#if importMode === 'registry'}
  <form class="r-card" onsubmit={(e) => { e.preventDefault(); void addUrl() }}>
    <h3>스킬 URL 저장소 연결</h3>
    <label>스킬 저장소 URL<input type="url" bind:value={url} required
      aria-invalid={invalid === 'url'} placeholder="https://skills.example.com/registry/" /></label>
    <small>저장소 주소 아래에 OpenCode가 읽을 index.json 파일이 필요합니다.</small>
    <div class="r-actions"><button class="primary" disabled={saving || !source}>URL 추가</button><button type="button" onclick={() => importSkill('')}>닫기</button></div>
  </form>
{:else if importMode}
  <form class="r-card" onsubmit={(e) => { e.preventDefault(); void saveImport() }}>
    <h3>{importMode === 'folder' ? '폴더에서 SKILL.md 가져오기' : 'Markdown 가져오기'}</h3>
    <label>스킬 ID<input bind:value={importId} required maxlength="64" aria-invalid={invalid === 'id'} /></label>
    {#if importMode === 'folder'}
      <label>스킬 폴더<input type="file" webkitdirectory onchange={(e) => void readFiles(e.currentTarget.files)} /></label>
      <small>선택한 폴더에서 SKILL.md를 등록합니다.</small>
    {:else}
      <div class="r-grid">
        <label>Markdown URL<input type="url" bind:value={url} placeholder="https://example.com/SKILL.md" aria-invalid={invalid === 'url'} /></label>
        <label>Markdown 파일<input type="file" accept=".md,text/markdown" onchange={(e) => void readFiles(e.currentTarget.files)} /></label>
      </div>
      <label>SKILL.md 붙여넣기<textarea rows="5" bind:value={importText} disabled={!!url.trim()}></textarea></label>
    {/if}
    <div class="r-actions">
      <button class="primary" disabled={saving || !(url.trim() || importText.trim())}>가져오기</button>
      <button type="button" onclick={() => importSkill('')}>닫기</button>
    </div>
  </form>
{/if}
<section class="r-card" aria-label="스킬 목록">
  {#each filtered as skill (skill.id)}
    <CapabilityRow name={skill.name} detail={skill.description || skill.id}
      status={skillSourceLabels[skill.source]} usage={skill.agents.filter(agent => agent.effect === 'allow' && !['build', 'plan', 'general', 'explore', 'compaction', 'title', 'summary'].includes(agent.id)).length}
      enabled={!skill.disabled} disabled={!writable || !source || saving}
      toggle={on => toggle(skill.id, on)}>
      {#snippet menu()}
        <button disabled={!writable || saving || !skill.editable} onclick={() => edit(skill.id)}>편집</button>
        <button disabled={!writable || saving || !skill.editable} onclick={() => remove(skill.id)}>삭제</button>
      {/snippet}
    </CapabilityRow>
  {:else}
    <p>{loading ? '스킬을 불러오는 중…' : query ? '검색 결과가 없습니다.' : '스킬을 만들거나 SKILL.md를 가져오세요.'}</p>
  {/each}
</section>

<style>
  .skill-preview { min-height: 180px; padding: 8px 14px; border: 1px solid var(--line); border-radius: 6px; overflow-wrap: anywhere; }
</style>
