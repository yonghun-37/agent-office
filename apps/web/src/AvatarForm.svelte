<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import {
    loadAvatarCatalog,
    savedLook,
    avatarPartSlots,
    avatarColorSlots,
    type AvatarCatalog,
  } from '@agent-office/scene/avatar'
  import type { Office } from '@agent-office/world/scene'
  import type { Appearance } from './runtime-forms'
  import type { avatarPreview } from '@agent-office/scene/avatar-preview'
  import { gowns } from './office-settings'
  import { randomLook } from './avatar-random'
  let {
    av = $bindable(),
    actor,
    writable,
    desks,
    parts,
    partId,
    changePart,
    invalidDesk,
  }: {
    av: Appearance
    actor: string
    writable: boolean
    desks: [string, Office['world']['items'][string]][]
    parts: Office['parts']
    partId: string
    changePart: (id: string) => void
    invalidDesk: boolean
  } = $props()
  let catalog = $state.raw<AvatarCatalog>(),
    error = $state(''),
    host = $state<HTMLDivElement>()
  let preview = $state.raw<ReturnType<typeof avatarPreview>>()
  let look = $derived(catalog && av ? savedLook(catalog, av) : undefined)
  const labels: Record<string, string> = {
    body: '체형',
    eyes: '눈',
    brows: '눈썹',
    mouth: '입',
    hair: '머리',
    facialHair: '수염',
    top: '상의',
    bottom: '하의',
    shoes: '신발',
    skin: '피부',
    hairAccent: '머리 끝',
    topAccent: '상의 포인트',
    accessory: '액세서리',
  }
  onMount(() => {
    loadAvatarCatalog()
      .then((value) => (catalog = value))
      .catch((e) => (error = e.message))
  })
  $effect(() => {
    if (!catalog || !host) return
    const initial = untrack(() => look)
    if (!initial) return
    let stopped = false,
      view: ReturnType<typeof avatarPreview> | undefined
    import('@agent-office/scene/avatar-preview')
      .then((m) => {
        if (stopped) return
        view = m.avatarPreview(host!, initial)
        preview = view
      })
      .catch(() => (error = '3D 미리보기를 표시할 수 없습니다. 아래에서 파츠와 색상을 선택할 수 있습니다.'))
    return () => {
      stopped = true
      view?.dispose()
      preview = undefined
    }
  })
  $effect(() => {
    if (look && preview) void preview.update(look).catch(() => (error = '캐릭터 파츠를 불러오지 못했습니다.'))
  })
  function thumbnail(c: AvatarCatalog, slot: string, id: string) {
    const { columns, rows, order } = c.thumbnails
    const index = order.indexOf(slot + '/' + id)
    if (index < 0) return ''
    const x = (100 * (index % columns)) / (columns - 1)
    const y = (100 * Math.floor(index / columns)) / (rows - 1)
    return `url('/assets/characters/parts/thumbnails.webp') ${x}% ${y}% / ${columns * 100}% ${rows * 100}%`
  }
  function part(key: string, value: string | string[]) {
    av.parts = { ...av.parts, [key]: value }
  }
  function color(key: string, value: string) {
    av.colors = { ...av.colors, [key]: value }
  }
  function shuffle() {
    if (!catalog) return
    const next = randomLook(catalog)
    av.parts = { ...av.parts, ...next.parts }
    av.colors = { ...av.colors, ...next.colors }
  }
</script>

<div class="avatar-grid">
  <section class="form-card avatar-panel" aria-label="외형 미리보기">
    <h3>{av.displayName || actor || '새 에이전트'}</h3>
    <div class="avatar-preview" bind:this={host}></div>
    <label
      >방진복 착용 동작<select aria-label="방진복 착용 동작" disabled={!writable} bind:value={av.gowning}>
        {#each Object.entries(gowns) as [id, label]}<option value={id}>{label}</option>{/each}
      </select></label
    >
    <div class="inline-actions">
      <button
        type="button"
        disabled={!preview}
        onclick={() =>
          void preview?.gown(
            av?.gowning && av.gowning !== 'random'
              ? av.gowning
              : Object.keys(gowns)[1 + Math.floor(Math.random() * 5)],
          )}>착용 미리보기</button
      ><button type="button" disabled={!preview} onclick={() => preview?.reset()}>평상복</button
      ><button type="button" disabled={!writable || !catalog} onclick={shuffle}>무작위</button>
    </div>
    {#if error}<p role="status">{error}</p>{/if}
  </section>
  <div class="form-stack">
    <section class="form-card">
      <h3>현장 배정</h3>
      <div class="field-grid">
        <label>표시 이름<input disabled={!writable} bind:value={av.displayName} placeholder={actor} /></label>
        <label>소속 파트<select disabled={!writable} value={partId} onchange={(e) => changePart(e.currentTarget.value)}>
          {#each parts as part}<option value={part.id}>{part.name}</option>{/each}
        </select></label>
        <label
          >자리<select aria-label="자리" disabled={!writable} bind:value={av.desk} aria-invalid={invalidDesk}>
            <option value="">자동 배정</option>
            {#each desks as [id, item]}<option value={id}>{item.label}</option>{/each}
          </select></label
        >
      </div>
      <label
        >아바타 프리셋<select
          aria-label="아바타 프리셋"
          disabled={!writable || !catalog}
          bind:value={av.preset}
        >
          {#each [...new Set([av.preset, ...Object.keys(catalog?.presets ?? {})])] as id}<option>{id}</option
            >{/each}
        </select></label
      >
    </section>
    {#if catalog && look}
      <section class="form-card">
        <h3>캐릭터 파츠</h3>
        <div class="field-grid">
          {#each avatarPartSlots as key}<label
              >{labels[key]}<span class="avatar-part">
                <span
                  class="avatar-part-image"
                  aria-hidden="true"
                  style:background={thumbnail(catalog, key, look[key])}
                ></span>
                <select
                  aria-label={labels[key]}
                  disabled={!writable}
                  value={look[key]}
                  onchange={(e) => part(key, e.currentTarget.value)}
                  >{#each catalog.parts[key] as id}<option value={id}>{id}</option>{/each}</select
                ></span
              ></label
            >{/each}
        </div>
      </section>
      <section class="form-card">
        <h3>액세서리</h3>
        <div class="check-grid">
          {#each catalog.parts.accessories as id}<label
              ><input
                type="checkbox"
                disabled={!writable}
                checked={look.accessories.includes(id)}
                onchange={(e) =>
                  part(
                    'accessories',
                    e.currentTarget.checked
                      ? [...look!.accessories, id]
                      : look!.accessories.filter((v) => v !== id),
                  )}
              /><span class="avatar-part-image" aria-hidden="true"
                style:background={thumbnail(catalog, 'accessories', id)}></span>{id}</label
            >{/each}
        </div>
      </section>
      <section class="form-card">
        <h3>염색</h3>
        <div class="dyes">
          {#each catalog.hairColorPresets as dye}<button
              type="button"
              disabled={!writable}
              title={dye.label}
              aria-label={dye.label}
              style:background={'linear-gradient(110deg,' +
                [dye.hair, ...(dye.stops ?? []), dye.hairAccent].join(',') +
                ')'}
              onclick={() => {
                color('hair', dye.hair)
                color('hairAccent', dye.hairAccent)
              }}
            ></button>{/each}
        </div>
        <div class="field-grid">
          {#each avatarColorSlots as key}<label
              >{labels[key]} 색상<input
                type="color"
                disabled={!writable}
                value={look.colors[key]}
                oninput={(e) => color(key, e.currentTarget.value)}
              /></label
            >{/each}
        </div>
      </section>
    {/if}
  </div>
</div>
