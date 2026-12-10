<script lang="ts">
  import Icon from './Icon.svelte'
  import type { Session } from './api'
  let {
    brand,
    sessions,
    active,
    project,
    connection,
    online,
    dark,
    close,
    newChat,
    pick,
    settings,
    toggle,
    rename,
    remove,
  }: {
    brand: string
    sessions: Session[]
    active: string
    project: string
    connection: string
    online: boolean
    dark: boolean
    close: () => void
    newChat: () => void
    pick: (id: string) => void
    settings: () => void
    toggle: () => void
    rename: (s: Session) => void
    remove: (s: Session) => void
  } = $props()
  let query = $state('')
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  const week = new Date(start)
  week.setDate(week.getDate() - 7)
  let groups = $derived(
    ['오늘', '지난 7일', '이전'].map((label, index) => ({
      label,
      items: sessions.filter(
        (s) =>
          (s.title ?? '').toLocaleLowerCase().includes(query.toLocaleLowerCase()) &&
          (s.time.updated >= +start ? 0 : s.time.updated >= +week ? 1 : 2) === index,
      ),
    })),
  )
</script>

<nav class="sidebar" aria-label="대화와 설정">
  <div class="brand">
    <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true"
      ><rect x="1" y="1" width="20" height="20" rx="3" fill="none" stroke="#9C4829" stroke-width="2" /><path
        d="M1 8h20M1 14h20"
        stroke="#155D91"
        stroke-width="2"
      /></svg
    ><strong>{brand}</strong><button class="icon quiet" aria-label="사이드바 접기" onclick={close}
      ><Icon name="panel" /></button
    >
  </div>
  <button class="new" onclick={newChat}><Icon name="plus" />새 대화</button>
  <label class="search"
    ><Icon name="search" size={15} /><input
      aria-label="대화 검색"
      placeholder="대화 검색"
      bind:value={query}
    /></label
  >
  <div class="history">
    {#each groups as { label, items }}
      {#if items.length || label !== '이전'}<div class="group-title">{label}</div>{/if}
      {#each items as s (s.id)}
        <div class:active={s.id === active} class="session">
          <button class="session-name" onclick={() => pick(s.id)}
            ><span>{s.title || '새 대화'}</span><small
              >{new Date(s.time.updated).toLocaleTimeString('ko-KR', {
                hour: '2-digit',
                minute: '2-digit',
                hour12: false,
              })}</small
            ></button
          >
          {#if active === s.id}<div class="session-actions">
              <button aria-label="대화 이름 변경" class="quiet icon" onclick={() => rename(s)}
                ><Icon name="edit" size={14} /></button
              ><button aria-label="대화 삭제" class="quiet icon" onclick={() => remove(s)}
                ><Icon name="delete" size={14} /></button
              >
            </div>{/if}
        </div>
      {/each}
    {/each}
  </div>
  <footer>
    <div class="connection">
      <b>{project || '프로젝트'}</b><small><i class:online></i>{connection}</small>
    </div>
    <button class="quiet" onclick={settings}><Icon name="settings" />관리자 설정</button>
    <button class="quiet" onclick={toggle}
      ><Icon name={dark ? 'sun' : 'moon'} />{dark ? '밝은 화면' : '어두운 화면'}</button
    >
  </footer>
</nav>
