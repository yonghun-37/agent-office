<script lang="ts">
  import type { ChartData } from './chart-data'
  let { chart, name }: { chart: ChartData; name: string } = $props()
  let metric = $state(0)
  let series = $derived(chart.series[metric] ?? chart.series[0])
  let points = $derived(series.points)
  let xs = $derived(points.map(p => p.x)), ys = $derived(points.map(p => p.value))
  let low = $derived(chart.kind === 'bar' ? Math.min(0, ...ys) : Math.min(...ys))
  let high = $derived(chart.kind === 'bar' ? Math.max(0, ...ys) : Math.max(...ys))
  let xmin = $derived(Math.min(...xs)), xmax = $derived(Math.max(...xs))
  const width = 388, height = 122, left = 52, top = 12
  // Scale before subtracting so opposite large finite values still project into the viewBox.
  function ratio(value: number, min: number, max: number) {
    if (min === max) return 0.5
    const scale = Math.max(Math.abs(min), Math.abs(max))
    return (value / scale - min / scale) / (max / scale - min / scale)
  }
  const x = (index: number) => left + width * (chart.kind === 'bar'
    ? (index + 0.5) / points.length : ratio(points[index].x, xmin, xmax))
  const y = (value: number) => top + height * (1 - ratio(value, low, high))
  let line = $derived(points.map((p, i) => x(i) + ',' + y(p.value)).join(' '))
  const axisValue = (value: number) => new Intl.NumberFormat('ko-KR', {
    maximumSignificantDigits: 3, notation: Math.abs(value) > 99999 || (value !== 0 && Math.abs(value) < 0.001) ? 'scientific' : 'standard',
  }).format(value)
  const shorten = (label: string) => label.length > 16 ? label.slice(0, 15) + '…' : label
  let first = $derived(points.find(p => p.x === xmin)!)
  let last = $derived(points.find(p => p.x === xmax)!)
</script>

{#if chart.series.length > 1}
  <label class="metric">표시할 열 <select bind:value={metric}>
    {#each chart.series as s, i}<option value={i}>{s.name}</option>{/each}
  </select></label>
{:else}<p class="metric">{series.name}</p>{/if}
<svg viewBox="0 0 456 160" role="img" aria-label={name + ' · ' + series.name + (chart.kind === 'line' ? ' 선 그래프' : ' 막대 그래프')}>
  {#each high === low ? [high] : [high, low] as tick}
    <line x1={left} x2={left + width} y1={y(tick)} y2={y(tick)} class="grid" />
    <text x={left - 6} y={y(tick) + 4} text-anchor="end">{axisValue(tick)}</text>
  {/each}
  {#if chart.kind === 'line'}
    <polyline points={line} fill="none" stroke="var(--blue)" stroke-width="2.5" />
    {#each points as p, i}<circle cx={x(i)} cy={y(p.value)} r={points.length < 50 ? 3 : 1.5}>
      <title>{p.label} · {p.value}</title></circle>{/each}
  {:else}
    <line x1={left} x2={left + width} y1={y(0)} y2={y(0)} class="axis"/>
    {#each points as p, i}
      {@const bar = Math.min(45, width / points.length * .72)}
      <rect x={x(i) - bar / 2} y={Math.min(y(p.value), y(0))} width={bar}
        height={Math.max(1, Math.abs(y(0) - y(p.value)))}><title>{p.label} · {p.value}</title></rect>
    {/each}
  {/if}
  {#if chart.kind === 'bar' && points.length <= 6}
    {#each points as p, i}
      <text x={x(i)} y="154" text-anchor="middle">{p.label.length > 6 ? p.label.slice(0, 5) + '…' : p.label}</text>
    {/each}
  {:else}
    <text x={left} y="154">{shorten(first.label)}</text>
    {#if last !== first}<text x={left + width} y="154" text-anchor="end">{shorten(last.label)}</text>{/if}
  {/if}
</svg>
{#if chart.truncated}<small>표의 앞부분을 표시합니다. 전체 데이터는 원본 파일에서 확인하세요.</small>{/if}
<details>
  <summary>데이터 표</summary>
  <table><thead><tr><th>{chart.label}</th><th>{series.name}</th></tr></thead>
    <tbody>{#each points as p}<tr><td>{p.label}</td><td>{p.value}</td></tr>{/each}</tbody>
  </table>
</details>

<style>
  svg { display: block; width: 100%; margin: 2px 0 10px; }
  text { fill: var(--soft); font-size: 11px; }
  rect, circle { fill: var(--blue); }
  .grid { stroke: var(--line); stroke-dasharray: 3 4; }
  .axis { stroke: var(--soft); }
  .metric { color: var(--soft); font-size: 13px; margin: 6px 0; }
  select { max-width: 100%; }
  summary { cursor: pointer; padding: 5px 0; color: var(--soft); }
  table { border-collapse: collapse; width: 100%; font-size: 13px; }
  td, th { border-bottom: 1px solid var(--line); text-align: start; padding: 5px; overflow-wrap: anywhere; }
  td:last-child, th:last-child { text-align: end; }
  @media (max-width: 959px) { summary, select { min-height: 44px; } }
  @media (max-width: 480px) { text { font-size: 15px; } }
</style>
