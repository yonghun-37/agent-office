<script lang="ts">
  import { themeLabels } from '@agent-office/world/scene'
  import { untrack } from 'svelte'
  import { renameSpace } from '@agent-office/world/decor'
  import type { Office, MotionCardId } from '@agent-office/world/scene'
  import RoutingForm from './RoutingForm.svelte'
  import { companyLogo } from './company-logo'
  import MotionPreview from './MotionPreview.svelte'
  import ActivityForm from './ActivityForm.svelte'
  import { restoreDisplay, ruleError, selectorError, titleFields } from './office-settings'
  import { api } from './api'
  let {
    page,
    heading,
    office,
    writable,
    saveOffice,
  }: {
    page: string
    heading: string
    office: Office
    writable: boolean
    saveOffice: (o: Office) => Promise<unknown>
  } = $props()
  let draft = $state<Office>(structuredClone(untrack(() => office))),
    busy = $state(false),
    notice = $state(''),
    fault = $state('')
  let dirty = $derived(JSON.stringify(draft) !== JSON.stringify(office))
  let kind = $state<'rooms' | 'bays' | 'items'>('rooms'),
    nameFilter = $state('')
  let preview = $state.raw<{ office: Office; card: MotionCardId }>()
  async function save() {
    if (!writable || busy) return
    fault = ''
    notice = ''
    if (page === 'animations' && draft.rules.some((r) => ruleError(r.match))) {
      fault = '규칙의 입력값을 확인하세요.'
      return
    }
    if (page === 'animations') {
      const invalid = Object.values(draft.activities).find((a) =>
        [...a.places, ...(a.main ? [a.main] : [])].some((value) => selectorError(draft, value)),
      )
      if (invalid) {
        fault = invalid.label + ' 활동의 장소를 확인하세요.'
        return
      }
    }
    if (
      page === 'display' &&
      draft.display.lighting.mode === 'auto' &&
      draft.display.lighting.sunrise >= draft.display.lighting.sunset
    ) {
      fault = '일몰 시각은 일출 시각보다 늦어야 합니다.'
      return
    }
    busy = true
    try {
      let value = $state.snapshot(draft)
      if (
        page === 'routing' &&
        draft.parts.some((p, i) => JSON.stringify(p.memberIds) !== JSON.stringify(office.parts[i]?.memberIds))
      ) {
        const { assignPartDesks } = await import('@agent-office/world/layout')
        value = assignPartDesks(value, 'reconcile')
      }
      if (page === 'routing') {
        for (const part of value.parts) {
          if (office.parts.find((p) => p.id === part.id)?.name !== part.name)
            value.world.rooms[part.areaId].label = part.name
        }
      }
      if (page === 'display') {
        const signs = [...value.parts.map((p) => p.areaId), ...value.lines.map((line) => line.bayIds[0])]
        for (const id of signs) {
          const room = value.world.rooms[id] ?? value.world.bays[id]
          const original = office.world.rooms[id] ?? office.world.bays[id]
          if (room && original && room.label !== original.label) value = renameSpace(value, id, room.label)
        }
      }
      await saveOffice(value)
      draft = structuredClone(office)
      notice = '저장했습니다.'
    } catch (e) {
      fault = (e as Error).message
    } finally {
      busy = false
    }
  }
  async function defaults() {
    try {
      restoreDisplay(draft, await api<Office>('office/defaults'))
      notice = '기본값을 불러왔습니다. 저장하면 현장에 적용됩니다.'
    } catch (e) {
      fault = (e as Error).message
    }
  }
</script>

<form
  class="office-form"
  onsubmit={(e) => {
    e.preventDefault()
    void save()
  }}
>
  <div class="form-heading">
    <div>
      <h1>{heading}</h1>
      <code>.agent-office/office.json</code>
    </div>
    <div class="inline-actions">
      <button
        type="button"
        disabled={!dirty || busy}
        onclick={() => {
          draft = structuredClone(office)
          notice = ''
          fault = ''
        }}>되돌리기</button
      ><button class="primary" disabled={!writable || !dirty || busy}
        >{busy ? '저장 중…' : '변경 저장'}</button
      >
    </div>
  </div>
  {#if fault}<p role="alert" class="field-error">{fault}</p>{:else if notice}<p role="status">
      {notice}
    </p>{/if}
  {#if page === 'routing'}<RoutingForm {draft} {writable} />
  {:else if page === 'animations'}<ActivityForm {draft} {writable} onpreview={(card) => (preview = { card, office: $state.snapshot(draft) })} />
  {:else if page === 'privacy'}
    <section class="form-card">
      <label class="switch-line"
        ><span
          ><strong>대화 공개</strong><small
            >현장을 방문한 사람이 질문과 응답, 조사 기록을 읽을 수 있습니다.</small
          ></span
        ><input
          type="checkbox"
          role="switch"
          disabled={!writable}
          bind:checked={draft.display.shareText}
        /></label
      >
      <p>
        {draft.display.shareText
          ? '방문자에게 대화가 공개됩니다.'
          : '관리자로 로그인하면 대화를 읽을 수 있습니다.'}
      </p>
    </section>
  {:else}
    <section class="form-card">
      <h2>회사 표지</h2>
      <div class="field-grid">
        <label
          >회사 이름<input
            disabled={!writable}
            required
            maxlength="64"
            bind:value={draft.brand.companyName}
          /></label
        >
        <label>표지 강조색<input type="color" disabled={!writable} bind:value={draft.brand.accent} /></label>
      </div>
      <label
        >로고 이미지<input
          type="file"
          accept="image/png,image/svg+xml"
          disabled={!writable || busy}
          onchange={async (e) => {
            const file = e.currentTarget.files?.[0]
            if (!file) return
            busy = true
            fault = ''
            try {
              draft.brand.logo = await companyLogo(file)
            } catch (err) {
              fault = (err as Error).message
            } finally {
              busy = false
            }
          }}
        /></label
      >
      <p>PNG 또는 SVG, 최대 256 KB. 로고를 비우면 회사 이름을 표시합니다.</p>
      {#if draft.brand.logo}<div class="inline-actions">
          <img src={draft.brand.logo} alt="회사 로고 미리보기" height="40" />
          <button type="button" disabled={!writable} onclick={() => delete draft.brand.logo}>로고 제거</button
          >
        </div>{/if}
    </section>
    <section class="form-card">
      <h2>제목</h2>
      <div class="field-grid">
        {#each Object.entries(titleFields).slice(0, 4) as [key, [name, base]]}<label
            >{name}<input
              disabled={!writable}
              maxlength="80"
              placeholder={base}
              value={draft.display.titles[key] ?? ''}
              oninput={(e) => {
                if (e.currentTarget.value) draft.display.titles[key] = e.currentTarget.value
                else delete draft.display.titles[key]
              }}
            /></label
          >{/each}
      </div>
    </section>
    <section class="form-card">
      <h2>팀 활동</h2>
      <label class="switch-line">
        <span><strong>질문 중 팀 활동 표시</strong><small>담당 파트가 작업을 준비하는 모습을 현장과 다시 보기에 표시합니다.</small></span>
        <input type="checkbox" role="switch" disabled={!writable} checked={draft.display.teamActivity ?? true}
          onchange={(e) => (draft.display.teamActivity = e.currentTarget.checked)} />
      </label>
    </section>
    <section class="form-card">
      <h2>작업 말풍선</h2>
      <label>표시 방식
        <select
          disabled={!writable}
          value={draft.display.bubbles ?? 'full'}
          onchange={(e) => (draft.display.bubbles = e.currentTarget.value as Office['display']['bubbles'])}
        >
          <option value="full">활동과 대상</option>
          <option value="compact">활동만</option>
          <option value="off">끄기</option>
        </select>
      </label>
    </section>
    <section class="form-card">
      <h2 id="office-theme-heading">사무실 테마</h2>
      <select aria-labelledby="office-theme-heading" disabled={!writable}
        bind:value={() => draft.display.officeTheme ?? 'default', value => draft.display.officeTheme = value}>
        {#each Object.entries(themeLabels) as [key, label]}<option value={key}>{label}</option>{/each}
      </select>
      <label class="switch-line"><strong>테마 의상</strong>
        <input type="checkbox" role="switch" disabled={!writable}
          bind:checked={() => draft.display.themeOutfits ?? true, value => draft.display.themeOutfits = value} />
      </label>
      <label class="switch-line"><strong>마스코트 인형</strong>
        <input type="checkbox" role="switch" disabled={!writable}
          bind:checked={() => draft.display.mascotDolls ?? true, value => draft.display.mascotDolls = value} />
      </label>
    </section>
    <section class="form-card">
      <h2>현장 조명</h2>
      <label>시간대
        <select disabled={!writable} bind:value={draft.display.lighting.mode}>
          <option value="day">낮</option>
          <option value="sunset">노을</option>
          <option value="night">밤</option>
          <option value="dawn">새벽</option>
          <option value="auto">자동 · 현지 시각</option>
        </select>
      </label>
      {#if draft.display.lighting.mode === 'auto'}<div class="field-grid">
          <label
            >일출 시각<input
              type="number"
              min="0"
              max="23"
              required
              disabled={!writable}
              bind:value={draft.display.lighting.sunrise}
            /></label
          ><label
            >일몰 시각<input
              type="number"
              min="0"
              max="23"
              required
              disabled={!writable}
              bind:value={draft.display.lighting.sunset}
            /></label
          >
        </div>{/if}
    </section>
    <section class="form-card">
      <h2>사무실 모니터</h2>
      <label>
        모니터 화면
        <select
          disabled={!writable}
          bind:value={() => draft.display.monitorScreen ?? 'random', (mode) => (draft.display.monitorScreen = mode)}
        >
          <option value="random">무작위(기본)</option>
          <option value="claude">Claude</option>
          <option value="opencode">opencode</option>
          <option value="codex">Codex</option>
          <option value="windows">Windows</option>
          <option value="off">끄기</option>
        </select>
      </label>
    </section>
    <section class="form-card">
      <h2>장비 외장</h2>
      <label>
        설비 내부 보기
        <select
          disabled={!writable}
          bind:value={() => draft.display.housingCutaway ?? 'working', (mode) => (draft.display.housingCutaway = mode)}
        >
          <option value="working">작업 중일 때(기본)</option>
          <option value="always">항상</option>
          <option value="off">끄기</option>
        </select>
      </label>
    </section>
    <section class="form-card">
      <h2>장소와 표지 이름</h2>
      <div class="field-grid">
        <label
          >종류<select bind:value={kind}
            ><option value="rooms">방</option><option value="bays">구역 · 표지</option><option value="items"
              >장비 · 가구 · 표지</option
            ></select
          ></label
        ><label>이름 검색<input type="search" bind:value={nameFilter} /></label>
      </div>
      <div class="field-grid">
        {#each Object.entries(draft.world[kind]).filter(([id, item]) => (id + ' ' + item.label)
            .toLowerCase()
            .includes(nameFilter.toLowerCase())) as [id, item]}<label
            ><code>{id}</code><input
              disabled={!writable}
              required
              value={item.label}
              oninput={(e) => (draft.world[kind][id].label = e.currentTarget.value)}
            /></label
          >{/each}
      </div>
    </section>
    <section class="form-card">
      <h2>조사 단계 이름</h2>
      <div class="field-grid">
        {#each Object.entries(titleFields).slice(4) as [key, [name, base]]}<label
            >{name}<input
              disabled={!writable}
              placeholder={base}
              value={draft.display.titles[key] ?? ''}
              oninput={(e) => {
                if (e.currentTarget.value) draft.display.titles[key] = e.currentTarget.value
                else delete draft.display.titles[key]
              }}
            /></label
          >{/each}
      </div>
    </section>
    <button class="fit" type="button" disabled={!writable} onclick={defaults}>화면·제목 기본값 복원</button>
  {/if}
</form>

{#if preview}
  <MotionPreview office={preview.office} card={preview.card} onclose={() => (preview = undefined)} />
{/if}
