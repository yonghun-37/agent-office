<script lang="ts">
  import type { Session } from '../api'
  import { api } from '../api'
  import { apiUrl } from '../operations/routes'
  import { artifactPath, type ArtifactList } from '../artifacts/cards'
  import { chartData, type ChartData } from './chart-data'
  import DataChart from './DataChart.svelte'
  let { sessions, active, shared, password, revision }: {
    sessions: Session[]; active: string; shared: boolean; password: string; revision?: unknown
  } = $props()
  let selection = $state('')
  let selected = $derived(sessions.some(s => s.id === selection) ? selection : active || sessions[0]?.id || '')
  interface ChartFile { name: string; url: string; kind: 'image' | 'html' | 'table'; chart?: ChartData; error?: string }
  let files = $state.raw<ChartFile[]>([]), loading = $state(false), error = $state('')
  $effect(() => {
    const session = selected, auth = password
    void revision
    files = []
    error = ''
    loading = false
    if (!shared || !session) return
    loading = true
    const controller = new AbortController()
    async function load() {
      const path = artifactPath(session)
      const { artifacts } = await api<ArtifactList>(path, 'GET', undefined, auth)
      const latest = new Map(artifacts.map(file => [file.pathKey ?? file.id, file]))
      const items: ChartFile[] = []
      for (const file of latest.values()) {
        if (controller.signal.aborted) return
        const ext = file.name.split('.').at(-1)?.toLowerCase()
        const kind = /^(png|jpe?g|svg)$/.test(ext ?? '') ? 'image' :
          /^(html?)$/.test(ext ?? '') ? 'html' : /^(csv|tsv|json)$/.test(ext ?? '') ? 'table' : undefined
        if (!kind) continue
        const item: ChartFile = {
          name: file.name, kind, url: apiUrl(path + '/' + encodeURIComponent(file.id) + '/open'),
        }
        if (!file.available) item.error = '이 파일을 열 수 없습니다.'
        else if (kind === 'table') {
          try {
            const response = await fetch(item.url, { signal: controller.signal })
            if (!response.ok) throw new Error()
            item.chart = chartData(file.name, await response.text())
            if (!item.chart) continue
          } catch {
            if (controller.signal.aborted) return
            item.error = '표를 불러오지 못했습니다.'
          }
        }
        items.push(item)
      }
      if (!controller.signal.aborted) files = items
    }
    load().catch(e => { if (!controller.signal.aborted) error = e.message })
      .finally(() => { if (!controller.signal.aborted) loading = false })
    return () => controller.abort()
  })
</script>

<label class="control">대화 선택
  <select aria-label="대화 선택" value={selected} onchange={(e) => selection = e.currentTarget.value}>
    {#if active && !sessions.some(s => s.id === active)}<option value={active}>현재 대화</option>{/if}
    {#each sessions as session, i}<option value={session.id}>{shared ? session.title || '조사 기록' : '대화 ' + (i + 1)}</option>{/each}
    {#if !selected}<option value="">대화 없음</option>{/if}
  </select>
</label>
{#if !shared}<p>이 대화의 그래프는 비공개입니다.</p>
{:else if error}<p role="alert">{error}</p>
{:else if loading}<p role="status">그래프를 불러오는 중…</p>
{:else}
  {#each files as file (file.url)}
    <figure aria-label={file.name}>
      <figcaption><strong>{file.name}</strong>
        {#if !file.error}<a href={file.url} target="_blank" rel="noopener">열기</a>{/if}
      </figcaption>
      {#if file.error}<p role="status">{file.error}</p>
      {:else if file.kind === 'image'}<img src={file.url} alt={file.name} />
      {:else if file.chart}<DataChart chart={file.chart} name={file.name} />{/if}
    </figure>
  {:else}<p>이 대화에는 그래프 산출물이 없습니다</p>{/each}
{/if}

<style>
  .control { display: grid; gap: 5px; color: var(--soft); font-size: 13px; }
  select { width: 100%; min-height: 40px; border: 1px solid var(--line); border-radius: 6px; background: var(--paper); padding: 5px 8px; color: var(--ink); }
  figure { margin: 12px 0 0; border: 1px solid var(--line); border-radius: 8px; background: var(--paper); padding: 12px; }
  figcaption { display: flex; gap: 14px; align-items: center; justify-content: space-between; }
  strong { overflow-wrap: anywhere; }
  a { color: var(--blue); flex: none; padding: 6px; }
  img { display: block; max-width: 100%; max-height: 420px; margin: 10px auto; object-fit: contain; }
  @media (max-width: 959px) { a, select { min-height: 44px; } }
</style>
