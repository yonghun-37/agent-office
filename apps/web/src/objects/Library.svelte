<script lang="ts">
  import { api } from '../api'
  import { apiUrl, projectLink } from '../operations/routes'
  import { artifactPath, type ReportReference } from '../artifacts/cards'
  interface Entry {
    kind: 'day' | 'conversation' | 'document' | 'html'; name: string; time: number; parts: string[]
    date?: string; session?: string; file?: string
    member?: string; answer?: { sessionID: string; messageID: string }
  }
  interface Library { entries: Entry[]; parts: { id: string; name: string }[] }
  let { shared, revision, mode = 'all', viewReport }: {
    shared: boolean; revision?: unknown; mode?: 'all' | 'reports' | 'latest'
    viewReport: (report: ReportReference, part?: string) => void
  } = $props()
  let data = $state.raw<Library>(), error = $state(''), search = $state(''), part = $state('')
  let opened = $state(false)
  $effect(() => {
    void shared
    void revision
    data = undefined
    error = ''
    let current = true
    api<Library>('reports?view=library').then(v => { if (current) data = v })
      .catch(e => { if (current) error = e.message })
    return () => { current = false }
  })
  let entries = $derived((data?.entries ?? []).filter(r =>
    (mode === 'all' || r.kind === 'html') && (!part || r.parts.includes(part)) &&
    r.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())))
  let latest = $derived(entries.find(entry => entry.file && entry.session && entry.answer))
  const groups = [
    {kind: 'html', label: 'HTML 리포트'},
    {kind: 'day', label: '일일 리포트'}, {kind: 'conversation', label: '대화 리포트'},
    {kind: 'document', label: '문서 산출물'},
  ]
  function href(entry: Entry) {
    if (entry.kind === 'document') {
      if (entry.file && entry.session && shared) return apiUrl(artifactPath(entry.session) + '/' + encodeURIComponent(entry.file) + '/open')
    } else if (entry.kind !== 'html') return projectLink('/reports?' + (entry.session
      ? 'session=' + encodeURIComponent(entry.session) : 'date=' + encodeURIComponent(entry.date!)))
  }
  function open(entry: Entry) {
    if (!shared || !entry.file || !entry.session || !entry.answer) return
    viewReport({
      id: entry.file, root: entry.session, name: entry.name, created: entry.time,
      member: entry.member, ...entry.answer,
    }, data?.parts.find(p => entry.parts.includes(p.id))?.name)
  }
  $effect(() => {
    if (mode === 'latest' && shared && !opened && latest) {
      opened = true
      open(latest)
    }
  })
</script>
{#if mode !== 'latest'}
<div class="controls">
  <label>보고서 검색<input type="search" bind:value={search} placeholder="제목 또는 파일 이름" /></label>
  <label>파트 필터<select bind:value={part}><option value="">전체 파트</option>
    {#each data?.parts ?? [] as p}<option value={p.id}>{p.name}</option>{/each}
  </select></label>
</div>
{/if}
{#if error}<p role="alert">{error}</p>{:else if !data}<p role="status">문서를 불러오는 중…</p>
{:else if mode === 'latest'}
  {#if !shared}<p>리포트 내용은 비공개입니다.</p>
  {:else if latest}<button class="report-link" onclick={() => latest && open(latest)}>{latest.name}</button>
  {:else}<p>열람할 HTML 리포트가 없습니다.</p>{/if}
{:else if !entries.length && mode === 'reports'}<p>해당하는 HTML 리포트가 없습니다.</p>
{:else if !entries.length}<p>해당하는 보고서나 문서가 없습니다.</p>{:else}
  {#each groups as group}
    {@const rows = entries.filter(r => r.kind === group.kind)}
    {#if rows.length}
      <section><h3>{group.label}</h3><ul>
        {#each rows as entry}
          {@const url = href(entry)}
          {@const names = data.parts.filter(p => entry.parts.includes(p.id)).map(p => p.name)}
          <li>
            {#if entry.kind === 'html' && entry.file && shared}
              <button class="report-link" onclick={() => open(entry)}>{entry.name}</button>
            {:else if url}<a href={url} target={entry.kind === 'document' ? '_blank' : undefined} rel={entry.kind === 'document' ? 'noopener' : undefined}>{entry.name}</a>
            {:else}<span>{entry.name}</span>{/if}
            {#if names.length}<small>{names.join(' · ')}</small>{/if}
          </li>
        {/each}
      </ul></section>
    {/if}
  {/each}
{/if}

<style>
  .controls { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); gap: 10px; }
  label { display: grid; gap: 5px; color: var(--soft); font-size: 13px; min-width: 0; }
  input, select { width: 100%; min-height: 40px; color: var(--ink); padding: 6px 8px; border: 1px solid var(--line); border-radius: 5px; background: var(--paper); }
  h3 { font-size: 14px; margin: 16px 0 6px; color: var(--soft); }
  ul { list-style: none; margin: 0; padding: 0; }
  li { border-bottom: 1px solid var(--line); display: grid; padding: 3px 0; }
  li a, li span { display: block; color: var(--ink); overflow-wrap: anywhere; padding: 5px 2px; }
  li a { text-decoration-color: var(--line); text-underline-offset: 3px; }
  .report-link { display: block; text-align: left; min-height: 38px; color: var(--blue); overflow-wrap: anywhere; }
  small { color: var(--soft); font-size: 11px; }
  @media (max-width: 959px) { input, select, li a, .report-link { min-height: 44px; } }
</style>
