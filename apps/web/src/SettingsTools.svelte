<script lang="ts">
  import { toolSwitchEffect } from '@agent-office/opencode-adapter/permissions'
  import CapabilityRow from './CapabilityRow.svelte'
  import { builtInTools, projectAgentRows, ruleEffect, toolBlocked, type CapabilityChange, type Runtime } from './runtime-forms'
  import type { RuntimeApi } from './runtime-api'
  let { runtime, writable, api }: { runtime: Runtime; writable: boolean; api: RuntimeApi } = $props()
  let query = $state('')
  let input = $state('')
  let importing = $state(false)
  let addMenu = $state<HTMLDetailsElement>()
  let busy = $state(false)
  let error = $state('')
  const groups = $derived(builtInTools(runtime))
  const displayed = $derived(groups.map(group => ({
    ...group, tools: group.tools.filter(tool => [tool.tool, tool.description, group.label]
      .some(text => text.toLowerCase().includes(query.trim().toLowerCase()))),
  })).filter(group => group.tools.length))
  const agents = $derived(projectAgentRows(runtime))
  async function run(action: () => Promise<void>) {
    if (busy) return
    busy = true
    error = ''
    try { await action() } catch (e) {
      error = e instanceof Error ? e.message : '도구 설정을 저장할 수 없습니다.'
    } finally { busy = false }
  }
  async function load() {
    const items: unknown = JSON.parse(input)
    if (!Array.isArray(items) || !items.length) throw new Error('도구 설정 JSON 배열을 입력하세요.')
    const registered = new Set(groups.flatMap(group => group.tools.map(tool => tool.tool)))
    const changes: CapabilityChange[] = items.map(row => {
      if (!row || !registered.has(row.id) || typeof row.enabled !== 'boolean')
        throw new Error('등록된 도구 ID와 enabled 값을 확인하세요.')
      return { kind: 'tool', id: row.id, enabled: row.enabled }
    })
    await api.setCapabilities(changes)
    importing = false
  }
  function exportTools() {
    const payload = groups.flatMap(group => group.tools.map(tool => ({ id: tool.tool, enabled: !toolBlocked(runtime, tool) })))
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'opencode-tools.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
</script>

<div class="cap-toolbar">
  <input type="search" aria-label="도구 검색" bind:value={query} placeholder="도구 또는 그룹 검색" />
  <div class="r-actions">
    <button type="button" onclick={exportTools}>JSON 내보내기</button>
    <details class="cap-menu" bind:this={addMenu}>
      <summary class="cap-add" aria-disabled={!writable || busy}>+ 추가</summary>
      <div class="cap-menu-items">
        <button type="button" disabled={!writable || busy} onclick={() => {
          importing = true
          if (addMenu) addMenu.open = false
        }}>도구 설정 가져오기</button>
      </div>
    </details>
  </div>
</div>
{#if error}<p class="r-error" role="alert">{error}</p>{/if}
{#if importing}
  <form class="r-card" onsubmit={(e) => { e.preventDefault(); void run(load) }}>
    <h3>도구 설정 가져오기</h3>
    <label>JSON 파일<input type="file" accept=".json,application/json" onchange={(e) => {
      const file = e.currentTarget.files?.[0]
      if (file) void run(async () => {
        if (file.size > 1048576) throw new Error('1MB 이하의 JSON 파일을 선택하세요.')
        input = await file.text()
      })
    }} /></label>
    <label>JSON 붙여넣기<textarea rows="4" bind:value={input} required placeholder={'[{"id":"read","enabled":true}]'}></textarea></label>
    <div class="r-actions"><button class="primary" disabled={busy}>가져오기</button><button type="button" onclick={() => importing = false}>닫기</button></div>
  </form>
{/if}
<section class="r-card" aria-label="도구 목록">
  {#each displayed as group (group.id)}
    <section class="cap-group">
      <h3>{group.label}</h3>
      {#each group.tools as tool (tool.tool)}
        <CapabilityRow name={tool.tool} detail={tool.description}
          status={toolSwitchEffect(tool) === 'ask' ? '변경 가능 · 확인 권장' : '일반'}
          usage={toolBlocked(runtime, tool) ? 0 : agents.filter(agent => ['allow', 'ask'].includes(ruleEffect(agent.permissions ?? [], tool.tool) ?? '')).length}
          enabled={!toolBlocked(runtime, tool)} disabled={!writable || busy}
          toggle={on => run(() => api.setCapabilities([{ kind: 'tool', id: tool.tool, enabled: on }]))} />
      {/each}
    </section>
  {:else}<p>검색 결과가 없습니다.</p>{/each}
</section>
