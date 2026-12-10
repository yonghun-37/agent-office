<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import { bayPresets, type BayPresetId } from '@agent-office/world/presets/catalog'
  import { equipmentDock, itemBounds, transform, zoneOf, type Bounds, type Office, type OhtMetrics } from '@agent-office/world/scene'
  import type { PreviewRequest, PreviewResult } from './bay-layout.worker'

  let { tool, office, templates, selectedSpace, onapply, oncancel }: {
    tool: 'preset' | 'oht'
    office: Office
    templates: Office
    selectedSpace: string
    onapply: (next: Office, bay?: string) => void
    oncancel: () => void
  } = $props()
  let dialog: HTMLDialogElement
  let preset = $state<BayPresetId>('pkg')
  let bay = $state(untrack(() => office.world.bays[selectedSpace] ? selectedSpace : ''))
  let version = $state<'before' | 'after'>('after')
  let confirming = $state(false)
  let result = $state.raw<PreviewResult>()
  let definition = $derived(bayPresets.find((p) => p.id === preset)!)
  let proposed = $derived(result && 'tool' in result && result.tool === 'preset' ? result : undefined)
  let report = $derived(result && 'tool' in result && result.tool === 'oht' ? result.report : undefined)
  let world = $derived((proposed?.office ?? office).world)
  let focusBay = $derived(proposed?.id ?? bay)
  let items = $derived(Object.entries(world.items).filter(([, item]) =>
    proposed ? item.bay === proposed.id : zoneOf(office, item.room) === 'cleanroom',
  ))
  let order = $derived(definition.groups.flatMap((g) => g.types))
  let bounds = $derived.by((): Bounds => {
    if (focusBay && world.bays[focusBay]) return world.bays[focusBay].bounds
    const boxes = Object.values(world.rooms).filter((r) => r.kind === 'cleanroom').map((r) => r.bounds)
    if (!boxes.length) return [0, 0, 10, 10]
    return [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])),
      Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))]
  })
  let fab = $derived(proposed ? world.rooms[world.bays[proposed.id].room] : undefined)
  let width = $derived(bounds[2] - bounds[0]), depth = $derived(bounds[3] - bounds[1])
  // Keep a long fab readable in the landscape plan. Both alternatives use the same frame.
  let turnPlan = $derived(!!report && depth > width)
  let viewBox = $derived((turnPlan
    ? [-bounds[3] - .65, bounds[0] - .65, depth + 1.3, width + 1.3]
    : [bounds[0] - .65, bounds[1] - .65, width + 1.3, depth + 1.3]).join(' '))
  const format = (n: number) => n.toLocaleString('ko-KR', { maximumFractionDigits: 1 })
  const metres = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 2 })
  const metricRows: [string, Exclude<keyof OhtMetrics, 'transferDistances'>, string][] = [
    ['총 이송 거리', 'totalTransfer', 'm'], ['평균 이송 거리', 'averageTransfer', 'm'],
    ['최장 이송 거리', 'longestHop', 'm'], ['교차점', 'crossings', '개'],
    ['총 레일 길이', 'length', 'm'], ['도달 불가 포트', 'unreachablePorts', '개'],
  ]
  function metricValue(v: number | string[]) {
    return typeof v === 'number' ? v : v.length
  }
  function formatDelta(v: number) {
    if (Number.isNaN(v) || Math.abs(v) < 1e-7) return '0'
    return (v > 0 ? '+' : '−') + metres.format(Math.abs(v))
  }
  onMount(() => dialog.showModal())
  $effect(() => {
    const request: PreviewRequest = tool === 'preset'
      ? { tool, office, templates, preset, bay: bay || undefined, room: selectedSpace }
      : { tool, office, bay: bay || undefined }
    confirming = false
    result = undefined
    const worker = new Worker(new URL('./bay-layout.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e: MessageEvent<PreviewResult>) => { result = e.data }
    worker.onerror = () => { result = { error: '미리보기를 계산할 수 없습니다.' } }
    worker.postMessage(request)
    return () => worker.terminate()
  })
  function apply() {
    if (proposed) {
      if (bay && !confirming) {
        confirming = true
        return
      }
      onapply(proposed.office, proposed.id)
    } else if (report?.applicable) {
      onapply(report.office, bay || undefined)
    }
  }
</script>

<dialog bind:this={dialog} aria-labelledby="bay-layout-title" onclose={oncancel}>
  <header>
    <h2 id="bay-layout-title">{tool === 'preset' ? '기본 배치 적용' : 'OHT 라인 최적화'}</h2>
    <button class="quiet" aria-label="미리보기 닫기" onclick={() => dialog.close()}>닫기</button>
  </header>
  <div class="fields">
    {#if tool === 'preset'}
      <label>기본 배치 종류
        <select bind:value={preset}>{#each bayPresets as p}<option value={p.id}>{p.label}</option>{/each}</select>
      </label>
    {/if}
    <label>{tool === 'preset' ? '배치 대상' : '최적화 범위'}
      <select bind:value={bay}>
        <option value="">{tool === 'preset' ? '새 베이' : '팹 전체'}</option>
        {#each Object.entries(office.world.bays) as [id, b]}<option value={id}>{b.label}</option>{/each}
      </select>
    </label>
  </div>

  {#if result && 'error' in result}
    <p class="notice" role="alert">{result.error}</p>
  {:else if proposed || report}
    <div class="review" class:with-steps={!!proposed}>
      <div>
        <div class="figure-heading">
          <strong>{proposed ? world.bays[proposed.id].label : (world.bays[bay]?.label ?? '팹 전체')}</strong>
          {#if report}
            <div class="switch" role="group" aria-label="레일 미리보기">
              <button aria-pressed={version === 'before'} onclick={() => version = 'before'}>기존</button>
              <button aria-pressed={version === 'after'} onclick={() => version = 'after'}>최적화</button>
            </div>
          {:else}
            <span>{format(width)} × {format(depth)} m</span>
          {/if}
        </div>
        <svg class="plan" {viewBox}
          role="img" aria-label={proposed ? definition.label + ' 베이 평면 미리보기' : 'OHT 레일 ' + (version === 'before' ? '기존' : '최적화') + ' 평면'}>
          <defs>
            <pattern id="bay-grid" width="1" height="1" patternUnits="userSpaceOnUse">
              <path d="M 1 0 L 0 0 0 1" fill="none" stroke="currentColor" stroke-opacity=".1" stroke-width=".035"/>
            </pattern>
          </defs>
          <g transform={turnPlan ? 'rotate(90)' : undefined}>
          <rect x={bounds[0]} y={bounds[1]} width={width} height={depth} fill="url(#bay-grid)" />
          {#each Object.entries(world.bays) as [id, b]}
            {#if !focusBay || id === focusBay}
              <rect class="bay" x={b.bounds[0]} y={b.bounds[1]} width={b.bounds[2]-b.bounds[0]} height={b.bounds[3]-b.bounds[1]}/>
            {/if}
          {/each}
          {#if report}
            {#each Object.entries(world.rooms).filter(([, r]) => r.kind === 'cleanroom') as [, r]}
              <rect class="floor" x={r.bounds[0]} y={r.bounds[1]} width={r.bounds[2]-r.bounds[0]} height={r.bounds[3]-r.bounds[1]}/>
            {/each}
          {/if}
          {#each items as [id, i]}
            {@const box = itemBounds(i)}
            <g><title>{i.label}</title>
              <rect class="machine" x={box[0]} y={box[1]} width={box[2]-box[0]} height={box[3]-box[1]}/>
              {#if proposed}
                <text x={(box[0]+box[2])/2} y={(box[1]+box[3])/2} dominant-baseline="central" text-anchor="middle">{order.indexOf(i.type)+1}</text>
                {#each i.workSpots as spot}
                  {@const p = transform(spot.offset, i.pose, i.scale)}
                  <circle class="spot" cx={p[0]} cy={p[2]} r=".18"/>
                {/each}
                {@const dock = equipmentDock(id, i)}
                {#if dock}<rect class="dock" x={dock.position[0]-.17} y={dock.position[2]-.17} width=".34" height=".34"/>{/if}
              {/if}
            </g>
          {/each}
          {#if report}
            {#each report[version].network.polylines as line}
              <polyline class="rail" class:baseline={version === 'before'} points={line.map(([x,,z]) => x + ',' + z).join(' ')} />
            {/each}
            {#each report[version].network.nodes as n}
              {#if n.port}<circle class="dock" cx={n.position[0]} cy={n.position[2]} r=".23"><title>{world.items[n.port]?.label}</title></circle>{/if}
            {/each}
          {/if}
          </g>
        </svg>
        <div class="map-key">
          <div class="legend">
            {#if report}<span>{turnPlan ? '북 →' : '북 ↑'}</span>{/if}
            {#if proposed}<span><i class="spot"></i>작업 위치</span>{/if}
            {#if items.some(([, i]) => i.oht)}<span><i class="dock"></i>OHT 포트</span>{/if}
          </div>
          {#if proposed && fab}
            <figure>
              <figcaption>팹 내 위치</figcaption>
              <svg viewBox={[fab.bounds[0]-.5, fab.bounds[1]-.5, fab.bounds[2]-fab.bounds[0]+1, fab.bounds[3]-fab.bounds[1]+1].join(' ')}
                role="img" aria-label="전체 팹에서 선택한 베이의 위치">
                <rect class="floor" x={fab.bounds[0]} y={fab.bounds[1]} width={fab.bounds[2]-fab.bounds[0]} height={fab.bounds[3]-fab.bounds[1]}/>
                {#each Object.entries(world.bays).filter(([, b]) => b.room === world.bays[proposed!.id].room) as [id, b]}
                  <rect class="locator" class:target={id === proposed.id} x={b.bounds[0]} y={b.bounds[1]}
                    width={b.bounds[2]-b.bounds[0]} height={b.bounds[3]-b.bounds[1]}/>
                {/each}
              </svg>
            </figure>
          {/if}
        </div>
      </div>
      {#if proposed}
        <div class="steps" aria-label="설비 배치 순서">
          {#each definition.groups as g}
            <h3>{g.label}</h3>
            <ol start={order.indexOf(g.types[0])+1}>
              {#each g.types as type}<li>{items.find(([,i]) => i.type === type)?.[1].label ?? type}</li>{/each}
            </ol>
          {/each}
        </div>
      {/if}
    </div>
    {#if report}
      <table aria-label="OHT 경로 지표">
        <thead><tr><th scope="col">팹 전체 지표</th><th scope="col">기존</th><th scope="col">최적화</th><th scope="col">변화</th></tr></thead>
        <tbody>{#each metricRows as [name, key, unit]}
          {@const before = metricValue(report.before.metrics[key])}
          {@const after = metricValue(report.after.metrics[key])}
          {@const delta = after - before}
          <tr><th scope="row">{name}</th><td>{metres.format(before)} {unit}</td>
            <td>{metres.format(after)} {unit}</td>
            <td class:regression={delta > 1e-7}>{formatDelta(delta)} {unit}{delta > 1e-7 ? ' 증가' : ''}</td></tr>
        {/each}</tbody>
      </table>
      <p class="distance-note">이송 거리는 연속 공정의 포트 사이를 허용된 방향으로 주행하는 최단 거리입니다.</p>
      {#if report.after.metrics.unreachablePorts.length}
        <p class="notice" role="alert">연결할 수 없는 포트가 있습니다. {report.after.metrics.unreachablePorts.map(id => world.items[id]?.label ?? id).join(', ')}</p>
      {:else if report.reason}
        <p class="notice" role="status">{report.reason}</p>
      {/if}
    {/if}
  {:else}
    <p class="pending" role="status">배치와 이동 경로를 계산하는 중…</p>
  {/if}
  {#if confirming}
    <p class="notice" role="alert"><strong>{office.world.bays[bay].label}</strong>의 기존 항목
      {Object.values(office.world.items).filter(i => i.bay === bay).length}개를 {definition.label} 배치로 교체할까요?</p>
  {/if}
  <footer>
    <button onclick={() => dialog.close()}>취소</button>
    <button class="primary" disabled={!(proposed || report?.applicable)} onclick={apply}>
      {tool === 'oht' ? '최적화 적용' : confirming ? '교체 확인' : '배치 적용'}
    </button>
  </footer>
</dialog>

<style>
  dialog {
    width: min(760px, 94vw);
    max-width: 94vw;
    max-height: 92dvh;
    overflow: auto;
    border-radius: 12px;
    padding: 20px;
    box-shadow: 0 16px 60px #10263140;
  }
  header, footer, .figure-heading, .legend, .switch { display: flex; align-items: center; gap: 8px; }
  header, .figure-heading { justify-content: space-between; }
  header h2 { font-size: 20px; }
  .fields { display: flex; flex-wrap: wrap; gap: 12px; margin: 14px 0 16px; }
  .fields label { flex: 1 1 150px; gap: 4px; color: var(--soft); font-size: 13px; }
  select { color: var(--ink); }
  .review { background: var(--ground); border: 1px solid var(--line); border-radius: 8px; padding: 12px; }
  .review.with-steps { display: grid; grid-template-columns: minmax(0, 1fr) minmax(140px, 29%); gap: 15px; }
  .figure-heading { min-height: 32px; margin-bottom: 6px; }
  .figure-heading span, .legend { font-size: 12px; color: var(--soft); }
  .plan { display: block; width: 100%; height: clamp(160px, 28vh, 300px); overflow: hidden; }
  .with-steps .plan { height: clamp(190px, 33vh, 360px); }
  .bay { fill: none; stroke: var(--soft); stroke-width: 1.3px; stroke-dasharray: 4 3; vector-effect: non-scaling-stroke; }
  .machine { fill: #abc4cc; stroke: #425e67; stroke-width: .065; }
  text { font-size: .78px; font-weight: 600; fill: #112c35; }
  .floor, .locator { fill: none; stroke: var(--soft); stroke-width: 1px; vector-effect: non-scaling-stroke; }
  .locator { fill: var(--well); }
  .locator.target { fill: #af633f; }
  .map-key, figure { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .map-key { justify-content: space-between; }
  figure { margin: 0 0 0 auto; }
  figcaption { font-size: 12px; color: var(--soft); }
  figure svg { width: 85px; height: 46px; }
  .spot { fill: #22735f; background: #22735f; border-radius: 50%; }
  .dock { fill: #874122; background: #874122; }
  .rail { fill: none; stroke: #0a715a; stroke-width: 1.7px; vector-effect: non-scaling-stroke; }
  .rail.baseline { stroke: #98542b; }
  :global([data-theme='dark']) .rail { stroke: #71d5b7; }
  :global([data-theme='dark']) .rail.baseline { stroke: #efb287; }
  :global([data-theme='dark']) .spot { fill: #71d5b7; background: #71d5b7; }
  :global([data-theme='dark']) .dock { fill: #ffbf8a; background: #ffbf8a; }
  .legend { margin-top: 6px; gap: 12px; }
  .legend span { display: inline-flex; align-items: center; gap: 5px; }
  .legend i { display: inline-block; width: 8px; height: 8px; }
  .steps { border-left: 1px solid var(--line); padding-left: 12px; max-height: 40vh; overflow: auto; font-size: 13px; }
  .steps h3 { font-size: 13px; margin: 8px 0 3px; }
  .steps h3:first-child { margin-top: 0; }
  ol { margin: 0; padding-left: 25px; }
  .switch { gap: 0; }
  .switch button { min-height: 30px; font-size: 12px; }
  .switch [aria-pressed='true'] { background: var(--sel); box-shadow: inset 0 -2px #ad653c; font-weight: 600; }
  table { border-collapse: collapse; width: 100%; margin-top: 10px; font-variant-numeric: tabular-nums; }
  th, td { text-align: right; font-size: 13px; padding: 4px 8px; border-bottom: 1px solid var(--line); }
  th:first-child { text-align: left; }
  tbody th { font-weight: 400; }
  .regression { color: #9a391b; font-weight: 700; }
  :global([data-theme='dark']) .regression { color: #ffbc96; }
  .distance-note { color: var(--soft); font-size: 12px; margin: 6px 8px 0; }
  footer { justify-content: flex-end; margin-top: 15px; }
  .notice, .pending { padding: 10px; background: var(--sel); margin-top: 10px; }
  @media (max-width: 580px) {
    dialog { padding: 13px; }
    .review.with-steps { display: block; }
    .steps { border: 0; border-top: 1px solid var(--line); margin-top: 8px; padding: 8px 0; max-height: 22vh; }
  }
</style>
