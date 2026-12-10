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
  import type { avatarPreview } from '@agent-office/scene/avatar-preview'
  import { gowns } from './office-settings'
  let {
    draft,
    writable,
    initialActor = '',
  }: { draft: Office; writable: boolean; initialActor?: string } = $props()
  let actor = $state(''),
    catalog = $state.raw<AvatarCatalog>(),
    error = $state(''),
    host = $state<HTMLDivElement>()
  let preview = $state.raw<ReturnType<typeof avatarPreview>>()
  let av = $derived(draft.avatars[actor])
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
    actor = initialActor && draft.avatars[initialActor] ? initialActor : Object.keys(draft.avatars)[0]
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
  function part(key: string, value: string | string[]) {
    av.parts = { ...av.parts, [key]: value }
  }
  function color(key: string, value: string) {
    av.colors = { ...av.colors, [key]: value }
  }
</script>

<section class="form-card">
  <label
    >에이전트<select bind:value={actor} onchange={() => preview?.reset()}
      >{#each Object.entries(draft.avatars) as [id, av]}<option value={id}>{av.displayName ?? id}</option
        >{/each}</select
    ></label
  >
</section>
<div class="avatar-grid">
  <section class="form-card avatar-panel">
    <div class="avatar-preview" bind:this={host}></div>
    <strong>{av?.displayName ?? actor}</strong>
    {#if av}<label
        >방진복 착용 동작<select
          disabled={!writable}
          value={av.gowning ?? 'random'}
          onchange={(e) => (av.gowning = e.currentTarget.value)}
          >{#each Object.entries(gowns) as [id, label]}<option value={id}>{label}</option>{/each}</select
        ></label
      >{/if}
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
      ><button type="button" onclick={() => preview?.reset()}>평상복</button>
    </div>
    {#if error}<p role="status">{error}</p>{/if}
  </section>
  {#if catalog && look}<div class="form-stack">
      <section class="form-card">
        <h2>캐릭터 파츠</h2>
        <div class="field-grid">
          {#each avatarPartSlots as key}<label
              >{labels[key]}<select
                aria-label={labels[key]}
                disabled={!writable}
                value={look[key]}
                onchange={(e) => part(key, e.currentTarget.value)}
                >{#each catalog.parts[key] as id}<option value={id}>{id}</option>{/each}</select
              ></label
            >{/each}
        </div>
      </section>
      <section class="form-card">
        <h2>액세서리</h2>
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
              />{id}</label
            >{/each}
        </div>
      </section>
      <section class="form-card">
        <h2>염색</h2>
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
    </div>{/if}
</div>
