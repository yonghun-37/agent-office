<script lang="ts">
  import { api } from '../api'
  import { projectId, projectLink, type Project } from './routes'
  let { password, changed }: { password: string; changed: () => void } = $props()
  let projects = $state<Project[]>([]),
    name = $state(''),
    url = $state(''),
    project = $state(''),
    username = $state(''),
    credential = $state(''),
    error = $state(''),
    busy = $state(false),
    confirm = $state(''),
    message = $state('')
  async function load() {
    projects = (await api<{ projects: Project[] }>('projects', 'GET', undefined, password)).projects
  }
  $effect(() => {
    const pass = password
    let current = true
    api<{ projects: Project[] }>('projects', 'GET', undefined, pass)
      .then((v) => {
        if (current) projects = v.projects
      })
      .catch((e) => {
        if (current) error = e.message
      })
    return () => {
      current = false
    }
  })
  async function save(remove?: string) {
    busy = true
    error = ''
    message = ''
    try {
      if (remove) await api('projects/' + encodeURIComponent(remove), 'DELETE', undefined, password)
      else
        await api(
          'projects',
          'POST',
          {
            name,
            url,
            ...(project && { project }),
            ...(username && { username }),
            ...(credential && { password: credential }),
          },
          password,
        )
      confirm = ''
      name = ''
      url = ''
      project = ''
      username = ''
      credential = ''
      if (remove === projectId()) {
        location.assign(projectLink('/settings/projects', 'default'))
        return
      }
      await load()
      changed()
      message = remove ? '프로젝트를 목록에서 제거했습니다.' : '프로젝트를 추가했습니다.'
    } catch (e) {
      error = e instanceof Error ? e.message : '프로젝트를 변경하지 못했습니다.'
    } finally {
      busy = false
    }
  }
</script>

<section class="office-form">
  <h1>프로젝트</h1>
  <div class="form-card">
    <h2>연결된 현장</h2>
    {#each projects as p (p.id)}
      <div class="project-row">
        <div>
          <a href={projectLink('/', p.id)}>{p.name}</a>
          <small>{p.editable ? '로컬 프로젝트' : 'URL 관찰'}{p.project ? ' · ' + p.project : ''}</small>
        </div>
        {#if p.id !== 'default' && password}
          {#if confirm === p.id}<span>목록에서 제거할까요?</span><button
              disabled={busy}
              onclick={() => save(p.id)}>제거 확인</button
            ><button onclick={() => (confirm = '')}>취소</button>
          {:else}<button onclick={() => (confirm = p.id)}>제거</button>{/if}
        {/if}
      </div>
    {/each}
  </div>
  <form
    class="form-card"
    onsubmit={(e) => {
      e.preventDefault()
      void save()
    }}
  >
    <h2>프로젝트 추가</h2>
    <fieldset disabled={!password || busy}>
      <label>프로젝트 이름<input bind:value={name} required /></label>
      <label
        >opencode URL<input type="url" bind:value={url} placeholder="http://127.0.0.1:9000" required /></label
      >
      <label
        >로컬 프로젝트 경로<input bind:value={project} placeholder="URL로만 관찰하려면 비워 두세요" /></label
      >
      <label>upstream 사용자 이름<input bind:value={username} autocomplete="off" /></label>
      <label
        >upstream 비밀번호<input type="password" bind:value={credential} autocomplete="new-password" /></label
      >
      <button class="primary">추가</button>
    </fieldset>
  </form>
  {#if error}<p role="alert">{error}</p>{/if}{#if message}<p role="status">{message}</p>{/if}
</section>

<style>
  .project-row {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 0;
    border-bottom: 1px solid var(--line);
  }
  .project-row div {
    flex: 1;
  }
  small {
    display: block;
    color: var(--soft);
  }
  fieldset {
    display: grid;
    gap: 12px;
    border: 0;
    padding: 0;
  }
  fieldset button {
    justify-self: start;
  }
</style>
