<script lang="ts">
  import { api, ApiError } from '../api'
  import { projectId, projectLink, type Project } from './routes'
  import { projectStates, type ListedProject } from './ProjectSwitcher.svelte'

  type Folder = { path: string; parent: string | null; recent: string[]; configured: boolean;
    directories: { name: string; path: string; configured: boolean; git: boolean }[] }

  let { password, changed }: { password: string; changed: () => void } = $props()
  let projects = $state.raw<ListedProject[]>([])
  let project = $state(''), name = $state(''), starter = $state(false)
  let checked = $state.raw<Folder>(), folder = $state.raw<Folder>(), browsing = $state(false)
  let url = $state(''), attachPath = $state(''), attachName = $state(''), username = $state(''), credential = $state('')
  let busy = $state(''), confirm = $state(''), message = $state('')
  let pathError = $state(''), folderError = $state(''), attachError = $state(''), listError = $state('')
  let revision = 0
  const basename = (path: string) => path.split(/[/\\]/).filter(Boolean).at(-1) || path
  const inspect = (path: string | undefined, pass: string) =>
    api<Folder>('project-folders', 'POST', { path }, pass)

  function explain(e: unknown, action: 'folder' | 'attach' | 'list') {
    if (e instanceof ApiError) {
      if (e.status === 403) return action === 'folder'
        ? 'Agent Office를 실행한 컴퓨터에서 폴더를 열 수 있습니다.'
        : '이 프로젝트를 변경할 권한이 없습니다.'
      if (e.status === 404) return '프로젝트를 찾을 수 없습니다.'
      if (action !== 'list' && e.status === 409) return '이미 등록한 프로젝트이거나 다른 연결과 충돌합니다.'
      if (action === 'attach' && e.status === 502) return 'opencode에 연결할 수 없습니다. 서버 주소와 비밀번호를 확인하세요.'
      if (/[가-힣]/.test(e.message)) return e.message
    }
    return '요청을 처리하지 못했습니다. 브리지 연결을 확인하고 다시 시도하세요.'
  }

  // Keep process badges current while the settings page is open.
  $effect(() => {
    const pass = password
    let active = true
    let timer: ReturnType<typeof setTimeout>
    const refresh = async () => {
      const current = ++revision
      try {
        const data = await api<{ projects: ListedProject[] }>('projects', 'GET', undefined, pass)
        if (active && revision === current) {
          projects = data.projects
          listError = ''
        }
      } catch (e) {
        if (active && revision === current) listError = explain(e, 'list')
      } finally {
        if (active) timer = setTimeout(refresh, 5000)
      }
    }
    projects = []
    void refresh()
    return () => { active = false; clearTimeout(timer) }
  })

  // Manual paths go through the same directory checks as picker selections.
  $effect(() => {
    const path = project.trim(), pass = password
    let active = true
    checked = undefined
    starter = false
    pathError = ''
    folderError = ''
    if (!path || !pass) return
    const timer = setTimeout(async () => {
      try {
        const found = await inspect(path, pass)
        if (active) checked = found
      } catch (e) {
        if (active) pathError = explain(e, 'folder')
      }
    }, 250)
    return () => { active = false; clearTimeout(timer) }
  })

  async function browse(path?: string) {
    busy = 'browse'
    folderError = ''
    try {
      folder = await inspect(path, password)
      browsing = true
    } catch (e) {
      folderError = explain(e, 'folder')
    } finally { busy = '' }
  }
  async function openFolder() {
    if (!checked || busy) return
    busy = 'open'
    folderError = ''
    try {
      const added = await api<Project>('project-open', 'POST', {
        project: checked.path, name: name.trim() || undefined, starter: !checked.configured && starter,
      }, password)
      location.assign(projectLink('/', added.id))
    } catch (e) {
      folderError = explain(e, 'folder')
    } finally { busy = '' }
  }
  async function attach() {
    busy = 'attach'
    attachError = ''
    message = ''
    try {
      const added = await api<ListedProject>('projects', 'POST', {
        name: attachName.trim() || undefined,
        url, project: attachPath.trim() || undefined,
        username: username.trim() || undefined, password: credential || undefined,
      }, password)
      revision++
      projects = [...projects.filter(p => p.id !== added.id), added]
      url = attachName = attachPath = username = credential = ''
      changed()
      message = '프로젝트를 추가했습니다.'
    } catch (e) {
      attachError = explain(e, 'attach')
    } finally { busy = '' }
  }
  async function remove(id: string) {
    busy = 'remove'
    listError = message = ''
    try {
      await api('projects/' + encodeURIComponent(id), 'DELETE', undefined, password)
      if (id === projectId()) {
        location.assign(projectLink('/settings/projects', 'default'))
        return
      }
      revision++
      projects = projects.filter(p => p.id !== id)
      confirm = ''
      changed()
      message = '프로젝트를 목록에서 제거했습니다.'
    } catch (e) {
      listError = explain(e, 'list')
    } finally { busy = '' }
  }
</script>

<section class="office-form">
  <h1>프로젝트</h1>
  <form class="form-card" onsubmit={(e) => { e.preventDefault(); void openFolder() }}>
    <h2>폴더 열기</h2>
    <p>Agent Office를 실행한 컴퓨터에서 폴더를 선택하세요. 이 폴더에서 opencode를 시작합니다.</p>
    <fieldset disabled={!password || !!busy}>
      <div class="path-row">
        <label>폴더 경로<input bind:value={project} required autocomplete="off" spellcheck="false"
          placeholder="폴더의 절대 경로" aria-invalid={!!pathError} aria-describedby={pathError ? 'folder-error' : undefined} /></label>
        <button type="button" aria-expanded={browsing} onclick={() => browsing ? browsing = false : browse()}>
          {busy === 'browse' ? '불러오는 중…' : browsing ? '탐색 닫기' : '찾아보기'}
        </button>
      </div>
      {#if pathError}<span role="alert" id="folder-error" class="field-error">{pathError}</span>{/if}
      {#if browsing && folder && password}
        <section class="picker" aria-label="폴더 탐색">
          <div class="actions">
            <button type="button" onclick={() => browse()}>홈 폴더</button>
            {#if folder.parent}<button type="button" onclick={() => browse(folder?.parent ?? undefined)}>상위 폴더</button>{/if}
            {#if folder.recent.length}
              <label>최근 프로젝트
                <select value="" onchange={(e) => { if (e.currentTarget.value) void browse(e.currentTarget.value) }}>
                  <option value="">폴더 선택</option>
                  {#each folder.recent as recent}<option value={recent}>{recent}</option>{/each}
                </select>
              </label>
            {/if}
          </div>
          <strong class="curr-path">{folder.path}</strong>
          <div class="entries">
            {#each folder.directories as dir (dir.path)}
              <button type="button" onclick={() => browse(dir.path)}>
                <span>{dir.name}</span>
                <small>{[dir.configured && 'opencode 구성', dir.git && 'Git'].filter(Boolean).join(' · ')}</small>
              </button>
            {:else}<p>하위 폴더가 없습니다.</p>{/each}
          </div>
          <button type="button" class="fit" onclick={() => { if (folder) project = folder.path; browsing = false }}>이 폴더 선택</button>
        </section>
      {/if}
      <label>프로젝트 이름<input bind:value={name} maxlength="120" placeholder={basename(project.trim()) || '폴더 이름 사용'} /></label>
      {#if checked && !checked.configured}
        <div>
          <label class="starter"><input type="checkbox" bind:checked={starter} />기본 구성 만들기</label>
          <p>폴더에 opencode 구성 파일과 C.PKG 5명 · S.PKG 5명의 에이전트 파일을 추가합니다.</p>
        </div>
      {/if}
      {#if folderError}
        <span class="field-error" role="alert">{folderError}
          {#if folderError.includes('opencode를 찾을 수 없습니다')}
            <a href="https://www.npmjs.com/package/@opencode/cli/v/2.3.2" target="_blank" rel="noreferrer">opencode 설치 안내</a>
          {/if}
        </span>
      {/if}
      <button class="primary fit" disabled={!checked || browsing}>{busy === 'open' ? '프로젝트 여는 중…' : '폴더 열기'}</button>
    </fieldset>
  </form>
  <details class="form-card advanced">
    <summary>이미 실행 중인 opencode에 연결</summary>
    <form onsubmit={(e) => { e.preventDefault(); void attach() }}>
      <fieldset disabled={!password || !!busy}>
        <label>opencode URL<input type="url" bind:value={url} required placeholder="http://127.0.0.1:9000" /></label>
        <label>서버 비밀번호<input type="password" bind:value={credential} autocomplete="new-password" placeholder="비밀번호를 사용하는 경우" /></label>
        <label>로컬 프로젝트 경로<input bind:value={attachPath} placeholder="원격 서버를 관찰하려면 비워 두세요" /></label>
        <label>연결 이름<input bind:value={attachName} maxlength="120" placeholder="폴더 또는 서버 이름 사용" /></label>
        <details>
          <summary>고급</summary>
          <label>서버 사용자 이름<input bind:value={username} autocomplete="off" placeholder="opencode" /></label>
        </details>
        {#if attachError}<span class="field-error" role="alert">{attachError}</span>{/if}
        <button class="fit">{busy === 'attach' ? '연결 중…' : '연결'}</button>
      </fieldset>
    </form>
  </details>
  <section class="form-card">
    <h2>연결된 현장</h2>
    {#each projects as p (p.id)}
      <div class="project-row">
        <div class="info">
          <a href={projectLink('/', p.id)}>{p.name}</a>
          {#if p.managed && p.status}<span class="badge" class:failed={p.status === 'error'}>{projectStates[p.status]}</span>{/if}
          <small>{p.managed || p.editable ? '로컬 프로젝트' : '서버 관찰'}{p.project ? ' · ' + p.project : ''}</small>
          {#if password && p.logs?.length}
            <details><summary>최근 실행 기록</summary><pre>{p.logs.join('\n')}</pre></details>
          {/if}
        </div>
        {#if p.id !== 'default' && password}
          {#if confirm === p.id}
            <span>{p.managed ? 'opencode를 종료하고 목록에서 제거할까요?' : '목록에서 제거할까요?'}</span>
            <button disabled={!!busy} onclick={() => remove(p.id)}>제거 확인</button>
            <button disabled={!!busy} onclick={() => confirm = ''}>취소</button>
          {:else}<button disabled={!!busy} onclick={() => confirm = p.id}>제거</button>{/if}
        {/if}
      </div>
    {/each}
    {#if listError}<span class="field-error" role="alert">{listError}</span>{/if}
    {#if message}<p role="status">{message}</p>{/if}
  </section>
</section>

<style>
  fieldset, .picker { display: grid; gap: 12px; min-width: 0; }
  fieldset { border: 0; padding: 0; margin: 0; }
  .actions, .path-row, .project-row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .path-row, .actions { align-items: end; }
  .path-row label, .info { flex: 1 1 180px; min-width: 0; }
  .path-row button { min-height: 40px; }
  .picker { background: var(--ground); border: 1px solid var(--line); border-radius: 6px; padding: 12px; }
  .curr-path, .info, .entries button { overflow-wrap: anywhere; }
  .actions select { max-width: 100%; }
  .entries { overflow: auto; max-height: 14rem; }
  .entries button { display: flex; align-items: center; justify-content: space-between; gap: 12px;
    width: 100%; min-height: 38px; border: 0; border-bottom: 1px solid var(--line);
    border-radius: 0; background: var(--paper); text-align: left; }
  .entries button:focus-visible { outline-offset: -2px; }
  .entries button:hover { background: var(--sel); }
  .form-card label.starter { display: flex; align-items: center; gap: 8px; }
  summary { cursor: pointer; }
  .advanced > summary { font-weight: 600; }
  .advanced form, details label, .info details { margin-top: 8px; }
  .project-row { padding: 8px 0; border-bottom: 1px solid var(--line); }
  .info small { display: block; color: var(--soft); }
  .badge { font-size: 12px; border-radius: 4px; padding: 2px 6px; margin-left: 4px;
    background: var(--well); color: var(--ink); white-space: nowrap; }
  .failed { background: var(--sel); }
  pre { white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
