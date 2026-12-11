<script lang="ts">
  import { onMount, onDestroy, untrack } from 'svelte'
  import { itemBounds, siteAccess, zoneOf, type Office, type OfficePart, type Zone } from '@agent-office/world/scene'
  import {
    defaultLayoutRecipe,
    lineTemplateNames,
    type LayoutRecipe,
    type LineTemplateId,
  } from '@agent-office/world/layout'
  import { partTeamMembers } from '@agent-office/world/part-team'
  import { nextEntityId, nativeMembers, memberName } from './part-roster'

  let { office, onapply, oncancel }: { office: Office; onapply: (o: Office, teamParts: string[]) => void; oncancel: () => void } =
    $props()
  const base = untrack(() => office)
  const templates = Object.keys(lineTemplateNames) as LineTemplateId[]
  const palette = ['#32658c', '#826393', '#427969', '#a46638', '#80633e', '#586aaa']
  const defaults = defaultLayoutRecipe()
  let meeting = $state(defaults.meetingRooms),
    lounge = $state(defaults.lounges),
    analysis = $state(defaults.analysis)
  let names = $state(defaults.parts.map((p) => p.name))
  let chosen = $state<LineTemplateId[]>(defaults.lines.map(l => l.template)),
    metrology = $state<LineTemplateId[]>([])
  let native = $state<string[]>([]),
    rosterLoading = $state(true),
    rosterError = $state(false)
  let createTeams = $state(true),
    teamParts = $state<string[]>([])
  let preview = $state.raw<Office>(),
    error = $state(''),
    loading = $state(false)
  let dialog: HTMLDialogElement, worker: Worker | undefined
  onMount(() => {
    dialog.showModal()
    nativeMembers()
      .then((ids) => {
        native = ids.filter(id => id !== base.routing.leaderAgent)
      })
      .catch(() => {
        rosterError = true
        error = '프로젝트 에이전트 목록을 불러오지 못했습니다.'
      })
      .finally(() => { rosterLoading = false })
  })
  onDestroy(() => worker?.terminate())
  function count(n: number) {
    if (!Number.isInteger(n) || n < 1 || n > 12) return
    names = Array.from({ length: n }, (_, i) => names[i] ?? '사무 공간 ' + (i + 1))
  }
  function generate() {
    const lines = templates
      .filter((id) => chosen.includes(id))
      .map((id) => ({
        id: defaults.lines.find(l => l.template === id)?.id ?? id,
        name: lineTemplateNames[id],
        template: id,
        metrology: metrology.includes(id),
      }))
    const usedIds = new Set([...base.parts, ...defaults.parts].map((p) => p.id))
    const parts: OfficePart[] = names.map((name, i) => {
      const initial = defaults.parts[i]
      const prior = initial ? (base.parts.find(p => p.id === initial.id) ?? initial) : undefined
      const id = prior?.id ?? nextEntityId('part-', usedIds)
      const line =
        lines.find((l) =>
          name.toLowerCase().includes(l.name.toLowerCase().split('(')[0].trim()),
        ) ?? lines[i]
      return {
        id,
        name: name.trim(),
        color: prior?.color ?? palette[i % palette.length],
        areaId: prior?.areaId && prior.areaId !== 'office' ? prior.areaId : 'area-' + id,
        description: prior?.description ?? '',
        memberIds: [],
        lineIds: line ? [line.id] : [],
      }
    })
    const retainTeam = createTeams || base.parts.length === parts.length
    native.forEach((id, i) => {
      const prior = retainTeam && base.parts.find((p) => p.memberIds.includes(id))
      const target = prior && parts.find((p) => p.id === prior.id)
      const assigned = target || parts[i % parts.length]
      assigned.memberIds.push(id)
    })
    parts.forEach(p => {
      const previousLead = base.parts.find(previous => previous.id === p.id)?.leadAgent
      const lead =
        retainTeam && previousLead && p.memberIds.includes(previousLead)
          ? previousLead
          : p.memberIds[0]
      if (lead) p.leadAgent = lead
    })
    teamParts = []
    if (createTeams) {
      for (const part of parts.filter(p => !p.memberIds.length)) {
        part.memberIds = partTeamMembers(part).map(member => 'agent/' + member.id)
        part.leadAgent = part.memberIds[0]
        teamParts.push(part.id)
      }
    }
    const recipe: LayoutRecipe = { meetingRooms: meeting, lounges: lounge, analysis, parts, lines }
    error = ''
    loading = true
    worker = new Worker(new URL('./layout-template.worker.ts', import.meta.url), { type: 'module' })
    const finish = () => {
      loading = false
      worker?.terminate()
      worker = undefined
    }
    worker.onmessage = ({ data }) => {
      preview = data.office
      error = data.error ?? ''
      finish()
    }
    worker.onerror = () => {
      error = '배치를 계산하지 못했습니다.'
      finish()
    }
    worker.postMessage({ office: base, recipe: $state.snapshot(recipe) })
  }
  let previewZone = $state<Zone>('office')
  let rooms = $derived(
    preview ? Object.entries(preview.world.rooms).filter(([id]) => zoneOf(preview!, id) === previewZone) : [],
  )
  let boxes = $derived(rooms.filter(([, r]) => !r.parent).map(([, r]) => r.bounds))
  let fixtures = $derived(
    preview
      ? Object.values(preview.world.items).filter(
          (i) => i.footprint && zoneOf(preview!, i.room) === previewZone,
        )
      : [],
  )
  let entrance = $derived(preview && previewZone === 'office' ? siteAccess(preview).entrance : undefined)
  // SVG dash lengths use the same metres along the wall as the stored door openings.
  function glassDashes(wall: Office['world']['walls'][string]) {
    if (!wall.openings.length) return undefined
    const length = Math.hypot(wall.to[0] - wall.from[0], wall.to[1] - wall.from[1])
    const dashes: number[] = []
    let end = 0
    for (const { at, width } of [...wall.openings].sort((a, b) => a.at - b.at)) {
      const next = Math.min(length, at + width / 2)
      if (next <= end) continue
      const start = Math.max(end, at - width / 2)
      dashes.push(start - end, next - start)
      end = next
    }
    return [...dashes, length - end, 0].join(' ')
  }
  let viewBox = $derived.by(() => {
    if (!boxes.length) return '0 0 100 50'
    const x = Math.min(...boxes.map((b) => b[0])) - 1,
      z = Math.min(...boxes.map((b) => b[1])) - 1
    return [
      x,
      z,
      Math.max(...boxes.map((b) => b[2])) - x + 1,
      Math.max(...boxes.map((b) => b[3])) - z + 1,
    ].join(' ')
  })
</script>

<dialog bind:this={dialog} aria-labelledby="layout-title" onclose={oncancel}>
  <header>
    <h2 id="layout-title">레이아웃 만들기</h2>
    <button onclick={() => dialog.close()} aria-label="마법사 닫기">닫기</button>
  </header>
  {#if preview}
    <div class="preview-heading">
      <h3>배치 미리보기</h3>
      <div>
        <button aria-pressed={previewZone === 'office'} onclick={() => (previewZone = 'office')}
          >사무실 평면</button
        >
        {#if preview.lines.length}<button
            aria-pressed={previewZone === 'cleanroom'}
            onclick={() => (previewZone = 'cleanroom')}>팹 평면</button
          >{/if}
      </div>
    </div>
    <svg {viewBox} role="img" aria-label="사무 공간과 팹 라인 배치 미리보기">
      {#each rooms as [id, r]}
        {@const b = r.bounds}{@const part = preview.parts.find((p) => p.areaId === id)}
        <rect
          x={b[0]}
          y={b[1]}
          width={b[2] - b[0]}
          height={b[3] - b[1]}
          fill={part?.color ?? (r.kind === 'cleanroom' ? '#cbdadf' : '#e9e6df')}
          stroke={r.parent ? 'none' : '#667780'}
          fill-opacity={part ? 0.32 : 0.9}
          stroke-width=".15"
        />
      {/each}
      {#each previewZone === 'cleanroom' ? Object.values(preview.world.bays) : [] as bay}
        {@const b = bay.bounds}
        <rect
          x={b[0]}
          y={b[1]}
          width={b[2] - b[0]}
          height={b[3] - b[1]}
          fill="#d6e8ef"
          stroke="#43788f"
          stroke-width=".2"
        />
      {/each}
      {#each fixtures as item}
        {@const b = itemBounds(item)}
        <rect
          x={b[0]}
          y={b[1]}
          width={b[2] - b[0]}
          height={b[3] - b[1]}
          fill={item.bay ? '#80959b' : '#ae9471'}
          stroke="#41525b"
          stroke-width=".1"
        />
      {/each}
      {#each Object.values(preview.world.walls).filter(wall =>
        wall.kind === 'glass' && zoneOf(preview!, wall.room) === previewZone) as wall}
        <line data-glass-room={wall.room} x1={wall.from[0]} y1={wall.from[1]} x2={wall.to[0]} y2={wall.to[1]}
          stroke="#618f98" stroke-width=".22" stroke-dasharray={glassDashes(wall)} />
      {/each}
      {#if entrance}
        <g transform={'translate(' + entrance.x + ' ' + entrance.z + ') rotate(' + (-entrance.yaw * 180 / Math.PI) + ')'}>
          <title>사원 출입구</title>
          <path d="M-1.2 .55 V-.65 M1.2 .55 V-.65" fill="none" stroke="#345168" stroke-width=".38" />
        </g>
      {/if}
      {#each Object.entries(preview.world.walls).filter(([, wall]) =>
        wall.kind === 'window' && zoneOf(preview!, wall.room) === previewZone) as [id, wall]}
        <line data-window={id} x1={wall.from[0]} y1={wall.from[1]} x2={wall.to[0]} y2={wall.to[1]}
          stroke="#237585" stroke-width=".4" />
      {/each}
      {#each rooms.filter(([, r]) => r.parent) as [, r]}
        <text x={(r.bounds[0] + r.bounds[2]) / 2} y={r.bounds[1] + 1.2}>{r.label}</text>
      {/each}
      {#each previewZone === 'cleanroom' ? Object.values(preview.world.bays) : [] as bay}
        <text x={(bay.bounds[0] + bay.bounds[2]) / 2} y={bay.bounds[1] + 1.4}>{bay.label}</text>
      {/each}
    </svg>
    <ul>
      {#each preview.parts as p}<li>
          <strong>{p.name}</strong> · {p.memberIds.length}명
          {#if p.leadAgent}
            · 담당 {memberName(preview, p.leadAgent)}{/if}
        </li>{/each}
    </ul>
    {#if teamParts.length}<p>배치 저장 시 {teamParts.length}개 파트의 에이전트 {teamParts.length * 5}명 생성을 확인합니다.</p>{/if}
    <p>적용하면 현재 배치 초안을 교체합니다. 편집기에서 실행 취소하거나 배치를 저장할 수 있습니다.</p>
    <footer>
      <button onclick={() => (preview = undefined)}>이전</button><button
        class="primary"
        onclick={() => onapply(preview!, teamParts)}>배치 적용</button
      >
    </footer>
  {:else}
    <form
      onsubmit={(e) => {
        e.preventDefault()
        generate()
      }}
    >
      <fieldset disabled={loading}>
        <legend>사무실</legend>
        <div class="counts">
          <label>회의실 수<input type="number" min="0" max="8" required bind:value={meeting} /></label>
          <label>휴게실 수<input type="number" min="0" max="8" required bind:value={lounge} /></label>
          <label
            >사무 공간 수<input
              type="number"
              min="1"
              max="12"
              required
              value={names.length}
              oninput={(e) => count(e.currentTarget.valueAsNumber)}
            /></label
          >
        </div>
        <div class="names">
          {#each names as _, i}<label
              >파트 {i + 1} 이름<input required maxlength="64" bind:value={names[i]} /></label
            >{/each}
        </div>
        <label class="check"><input type="checkbox" bind:checked={createTeams} />기본 팀 구성 (5명)</label>
        <p>구성원이 없는 파트에 리더와 분석 담당자 4명을 배치합니다.</p>
        <label class="check"><input type="checkbox" bind:checked={analysis} />분석 구역 포함</label>
      </fieldset>
      <fieldset disabled={loading}>
        <legend>팹 라인</legend>
        {#each templates as id}
          <div class="line">
            <label class="check"
              ><input type="checkbox" value={id} bind:group={chosen} />{lineTemplateNames[id]}</label
            >
            <label class="check"
              ><input
                type="checkbox"
                disabled={!chosen.includes(id)}
                value={id}
                bind:group={metrology}
                aria-label={lineTemplateNames[id] + ' 계측 베이'}
              />계측 베이</label
            >
          </div>
        {/each}
      </fieldset>
      <footer>
        <button class="primary" disabled={loading || rosterLoading || !!rosterError}>{loading ? '배치 계산 중…' : '미리보기'}</button>
      </footer>
    </form>
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
</dialog>

<style>
  dialog {
    width: min(680px, 94vw);
    max-width: 94vw;
    max-height: 90dvh;
    overflow: auto;
  }
  header,
  footer,
  .line {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
  }
  header {
    padding-bottom: 1rem;
    border-bottom: 1px solid var(--line);
  }
  h2,
  h3 {
    margin: 0.3rem 0;
  }
  form {
    display: grid;
    gap: 1rem;
    margin-top: 1rem;
  }
  fieldset {
    margin: 0;
    border: 0;
    padding: 0;
    min-width: 0;
  }
  legend {
    font-weight: 700;
    margin-bottom: 0.5rem;
  }
  .counts,
  .names {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.65rem;
  }
  .names {
    margin: 0.6rem 0;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  input:not([type='checkbox']) {
    width: 100%;
  }
  .line {
    border-bottom: 1px solid var(--line);
    padding: 0.45rem 0;
  }
  label.check {
    display: flex;
    align-items: center;
    gap: 0.45rem;
  }
  .check input {
    width: auto;
  }
  footer {
    justify-content: flex-end;
    margin-top: 0.75rem;
  }
  svg {
    width: 100%;
    height: clamp(180px, 28vh, 280px);
    background: #f5f6f6;
  }
  text {
    text-anchor: middle;
    dominant-baseline: middle;
    font-size: 1.4px;
    fill: #152533;
    font-weight: 600;
  }
  .preview-heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    margin: 0.8rem 0;
  }
  .preview-heading button[aria-pressed='true'] {
    box-shadow: inset 0 -2px var(--blue);
  }
  li,
  p {
    font-size: 0.88rem;
  }
  p {
    color: var(--soft);
  }
</style>
