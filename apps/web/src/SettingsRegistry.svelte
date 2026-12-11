<script lang="ts">
  import Mcp from './SettingsMcp.svelte'
  import Tools from './SettingsTools.svelte'
  import Skills from './SettingsSkills.svelte'
  import { projectLink } from './operations/routes'
  import type { Runtime } from './runtime-forms'
  import type { RuntimeApi, Source } from './runtime-api'
  let { tab, runtime, source, writable, api, reloadSource, navigate }: {
    tab: string
    runtime: Runtime
    source?: Source
    writable: boolean
    api: RuntimeApi
    reloadSource: () => Promise<void>
    navigate: (path: string) => void
  } = $props()
  const tabs = [['mcp', 'MCP 서버'], ['tools', '도구'], ['skills', '스킬']]
  const selected = $derived(tabs.some(([id]) => id === tab) ? tab : 'mcp')
</script>

<section class="r-detail r-full cap-registry" aria-label="통합 도구">
  <header>
    <h1>통합 도구</h1>
    <p>프로젝트에 한 번 등록하고, 각 에이전트에서 사용할 항목을 선택하세요.</p>
  </header>
  <nav class="cap-tab-nav" aria-label="통합 도구 종류">
    {#each tabs as [id, label] (id)}
      {@const path = '/settings/capabilities?tab=' + id}
      <a href={projectLink(path)} aria-current={selected === id ? 'page' : undefined} onclick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
        event.preventDefault()
        navigate(path)
      }}>{label}</a>
    {/each}
  </nav>
  {#if selected === 'skills'}<Skills {api} {source} {writable} {reloadSource} />
  {:else if selected === 'tools'}<Tools {api} {runtime} writable={writable && !!source} />
  {:else}<Mcp {api} {runtime} {source} {writable} />{/if}
</section>

<style>
  .cap-registry { gap: 17px; }
  header p { margin: 4px 0 0; font-size: 14px; }
</style>
