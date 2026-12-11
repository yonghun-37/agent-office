<script lang="ts">
  import FailureDetail from './FailureDetail.svelte'
  import { onMount } from 'svelte'
  import { api, request } from './api'
  import { apiUrl, projectId, projectLink } from './operations/routes'
  import { notificationPermissionChanged } from './viewer-notifications'
  import './runtime.css'
  let { password = '', bellOnly = false }: { password?: string; bellOnly?: boolean } = $props()
  type Entry = {
    id: string
    kind: string
    title: string
    body: string
    link?: string
    date?: string
    detailId?: string
    sessionID?: string
    created: number
  }
  let bellElement: HTMLDetailsElement
  let recent = $state<Entry[]>([])
  let read = $state<string[]>([])
  let unread = $derived(recent.filter((n) => !read.includes(n.id)).length)
  let parts = $state<{ id: string; name: string }[]>([])
  let shared = $state(false)
  const readKey = 'office-notifications-read:' + projectId()

  function loadRead() {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(readKey) ?? '[]')
      read = Array.isArray(saved) ? saved.filter((id) => typeof id === 'string') : []
    } catch {
      read = []
    }
  }
  function openEntry(id: string) {
    markRead(id)
    bellElement.open = false
  }
  function markRead(id?: string) {
    read = recent.filter((n) => !id || n.id === id || read.includes(n.id)).map((n) => n.id)
    try {
      localStorage.setItem(readKey, JSON.stringify(read))
    } catch {
      /* Private browsing. */
    }
  }
  onMount(() => {
    loadRead()
    const sync = (e: StorageEvent) => {
      if (e.key === readKey) loadRead()
    }
    window.addEventListener('storage', sync)
    const stream = new EventSource(apiUrl('notifications/stream'))
    stream.addEventListener('notification-history', (e: MessageEvent<string>) => {
      recent = JSON.parse(e.data)
    })
    stream.addEventListener('notification', (e: MessageEvent<string>) => {
      const entry: Entry = JSON.parse(e.data)
      recent = [entry, ...recent.filter((n) => n.id !== entry.id)].slice(0, 40)
    })
    return () => {
      stream.close()
      window.removeEventListener('storage', sync)
    }
  })
  const hooks = ['webhook', 'slack', 'teams'] as const
  const channels = [...hooks, 'smtp', 'browser'] as const
  type Hook = (typeof hooks)[number]
  type Channel = (typeof channels)[number]
  const names = {
    webhook: '웹훅 · JSON',
    slack: 'Slack 호환 웹훅',
    teams: 'Teams 호환 웹훅',
    smtp: '이메일 · SMTP',
    browser: '브라우저',
  }
  type HookSettings = { enabled: boolean; configured: boolean; url?: string }
  type Settings = {
    channels: Record<Hook, HookSettings> & {
      smtp: {
        enabled: boolean
        host: string
        port: number
        security: string
        username: string
        from: string
        to: string
        hasPassword: boolean
        password?: string
      }
      browser: { enabled: boolean }
    }
    rules: {
      runError: boolean
      minimumDuration: boolean
      finishedParts: string[]
      runErrorParts: string[]
      finished: boolean
      minutes: number
      dailyReport: boolean
    }
    schedule: { enabled: boolean; time: string }
    linkBase: string
    perMinute: number
    reportDates: string[]
  }
  let draft = $state<Settings>(),
    revision = '',
    original = '',
    loading = $state(false),
    error = $state(''),
    notice = $state('')
  let selected = $state<Channel>('webhook'),
    refresh = $state(0)
  let reportDate = $state('')
  let permission = $state('Notification' in window ? Notification.permission : 'unsupported')
  async function opened(response: Response) {
    const value: Settings = await response.json()
    original = JSON.stringify(value)
    revision = response.headers.get('etag') ?? ''
    draft = value
  }
  $effect(() => {
    const pass = password
    void refresh
    let active = true
    draft = undefined
    error = ''
    notice = ''
    if (pass && !bellOnly) {
      api<{ parts: typeof parts; display: { shareText: boolean } }>('office')
        .then((office) => {
          if (active) {
            parts = office.parts
            shared = office.display.shareText
          }
        })
        .catch((e) => {
          if (active) error = e.message
        })
      request('notifications', 'GET', undefined, pass)
        .then(async (r) => {
          const value: Settings = await r.json()
          if (active) {
            draft = value
            original = JSON.stringify(value)
            revision = r.headers.get('etag') ?? ''
            reportDate = value.reportDates[0] ?? ''
          }
        })
        .catch((e) => {
          if (active) error = e.message
        })
    }
    return () => {
      active = false
    }
  })
  async function run(action: () => Promise<void>) {
    if (loading) return
    loading = true
    error = ''
    notice = ''
    try {
      await action()
    } catch (e) {
      error = e instanceof Error ? e.message : '요청을 완료하지 못했습니다.'
    } finally {
      loading = false
    }
  }
  async function save() {
    await opened(await request('notifications', 'PUT', draft, password, revision))
    notice = '알림 설정을 저장했습니다.'
  }
  async function test() {
    if (JSON.stringify(draft) !== original)
      throw new Error('테스트를 보내려면 변경한 설정을 먼저 저장하세요.')
    await api('notifications/test', 'POST', { channel: selected }, password)
    notice = names[selected] + ' 채널에 테스트 알림을 보냈습니다.'
  }
  async function permit() {
    if (!('Notification' in window)) return
    permission = await Notification.requestPermission()
    window.dispatchEvent(new Event(notificationPermissionChanged))
    notice =
      permission === 'granted'
        ? '이 브라우저에서 알림을 허용했습니다.'
        : '브라우저의 사이트 설정에서 알림 권한을 확인하세요.'
  }
</script>

<svelte:window
  onpointerdown={(event) => {
    if (bellElement?.open && !event.composedPath().includes(bellElement)) bellElement.open = false
  }}
  onkeydown={(event) => {
    if (event.key === 'Escape' && bellElement?.open) {
      bellElement.open = false
      bellElement.querySelector('summary')?.focus()
    }
  }}
/>

{#snippet bell()}
  <details class="n-bell" class:live={bellOnly} bind:this={bellElement}>
    <summary aria-label={'최근 알림 · 읽지 않은 알림 ' + unread + '건'}>
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.7"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M5 16c2-2 2-4 2-7a5 5 0 0 1 10 0c0 3 0 5 2 7l1 1H4zm5 4a2 2 0 0 0 4 0" />
      </svg>
      {#if unread}<b>{unread}</b>{/if}
    </summary>
    <section class="n-inbox" aria-label="최근 알림">
      <div class="r-heading">
        <strong>최근 알림</strong>
        {#if unread}<button onclick={() => markRead()}>모두 읽음</button>{/if}
      </div>
      {#each recent as n (n.id)}
        <article class:unread={!read.includes(n.id)}>
          <strong>{n.title}</strong>
          <time
            >{new Date(n.created).toLocaleString('ko-KR', {
              month: 'numeric',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
            })}</time
          >
          <p>{n.link ? n.body.split('\n').slice(0, -1).join('\n') : n.body}</p>
          {#if password && n.detailId && n.sessionID}
            <FailureDetail {password} id={n.detailId} session={n.sessionID} />
          {/if}
          {#if n.link}<a href={n.link} onclick={() => openEntry(n.id)}>대화 열기</a>
          {:else if n.date}<a href={projectLink('/reports?date=' + n.date)} onclick={() => openEntry(n.id)}
              >리포트 열기</a
            >{/if}
          {#if !read.includes(n.id)}<button onclick={() => markRead(n.id)}>읽음 표시</button>{/if}
        </article>
      {:else}<p>최근 받은 알림이 없습니다.</p>{/each}
    </section>
  </details>
{/snippet}

{#if bellOnly}
  {@render bell()}
{:else}
  <section class="runtime-settings">
    <div class="r-detail r-full">
      <header class="r-heading">
        <div>
          <h1>알림</h1>
          <p>이 프로젝트에서 받을 알림과 전송 시간을 정합니다.</p>
        </div>
        {@render bell()}
        {#if draft}<button class="primary" disabled={loading} onclick={() => run(save)}>알림 설정 저장</button
          >{/if}
      </header>
      {#if error}<div class="r-error" role="alert">
          {error} <button onclick={() => refresh++}>다시 불러오기</button>
        </div>{/if}
      {#if notice}<div class="r-result" role="status">{notice}</div>{/if}
      {#if !password}<p>채널과 알림 규칙을 편집하려면 관리자로 로그인하세요.</p>
      {:else if draft}
        <fieldset class="r-card" disabled={loading}>
          <div class="r-heading">
            <h2>전송 채널</h2>
            <span class="n-count">{channels.filter((c) => draft?.channels[c].enabled).length}개 사용 중</span>
          </div>
          <div class="n-channels" aria-label="전송 채널 선택">
            {#each channels as channel}<button
                aria-pressed={selected === channel}
                class:selected={selected === channel}
                onclick={() => (selected = channel)}
              >
                <i class:on={draft.channels[channel].enabled}></i>{names[channel]}
              </button>{/each}
          </div>
          <div class="r-heading">
            <h3>{names[selected]}</h3>
            <label class="r-check"
              ><input type="checkbox" bind:checked={draft.channels[selected].enabled} />채널 사용</label
            >
          </div>
          {#if selected === 'smtp'}
            <div class="r-grid">
              <label
                >SMTP 서버<input
                  bind:value={draft.channels.smtp.host}
                  placeholder="mail.company.local"
                /></label
              >
              <label
                >포트<input type="number" min="1" max="65535" bind:value={draft.channels.smtp.port} /></label
              >
              <label
                >보안 연결<select bind:value={draft.channels.smtp.security}
                  ><option value="starttls">STARTTLS</option><option value="tls">TLS</option><option
                    value="plain">암호화 없음 · 인증 없는 릴레이</option
                  ></select
                ></label
              >
              <label>사용자 이름<input bind:value={draft.channels.smtp.username} autocomplete="off" /></label>
              <label class="r-wide"
                >SMTP 비밀번호<input
                  type="password"
                  autocomplete="new-password"
                  bind:value={draft.channels.smtp.password}
                  placeholder={draft.channels.smtp.hasPassword
                    ? '저장됨 · 변경하려면 새 값 입력'
                    : '비밀번호 입력'}
                /></label
              >
              <label>보내는 주소<input type="email" bind:value={draft.channels.smtp.from} /></label>
              <label
                >받는 주소<input
                  bind:value={draft.channels.smtp.to}
                  placeholder="여러 주소는 쉼표로 구분"
                /></label
              >
            </div>
          {:else if selected === 'browser'}
            <div class="r-heading">
              <p>
                최근 알림은 앱에서 확인할 수 있습니다. 데스크톱에서도 받으려면 브라우저 알림을 허용하세요.
              </p>
              <button
                disabled={permission === 'granted' || permission === 'unsupported'}
                onclick={() => run(permit)}
              >
                {permission === 'granted'
                  ? '권한 허용됨'
                  : permission === 'unsupported'
                    ? '브라우저 알림 미지원'
                    : '브라우저 알림 허용'}
              </button>
            </div>
          {:else}
            <label
              >웹훅 URL<input
                type="password"
                autocomplete="new-password"
                bind:value={draft.channels[selected].url}
                placeholder={draft.channels[selected].configured
                  ? '저장됨 · 변경하려면 새 주소 입력'
                  : '웹훅 주소 입력'}
              /></label
            >
            <small>주소는 저장 후 표시하지 않습니다.</small>
          {/if}
          <div class="r-actions">
            <button disabled={!draft.channels[selected].enabled} onclick={() => run(test)}
              >테스트 보내기</button
            >
          </div>
        </fieldset>
        <fieldset class="r-card" disabled={loading}>
          <h2>알림 규칙</h2>
          <label class="r-check"><input type="checkbox" bind:checked={draft.rules.finished} />답변 완료</label
          >
          {#if draft.rules.finished}
            <label class="r-check"
              ><input type="checkbox" bind:checked={draft.rules.minimumDuration} />N분 이상 걸린 경우만</label
            >
            {#if draft.rules.minimumDuration}<label
                >최소 소요 시간 (분)<input
                  type="number"
                  min="0"
                  max="10080"
                  bind:value={draft.rules.minutes}
                /></label
              >{/if}
            {#if parts.length}<fieldset>
                <legend>완료 알림을 받을 파트 · 선택이 없으면 전체</legend>
                {#each parts as p}<label class="r-check"
                    ><input
                      type="checkbox"
                      value={p.id}
                      bind:group={draft.rules.finishedParts}
                    />{p.name}</label
                  >{/each}
              </fieldset>{/if}
          {/if}
          <label class="r-check"
            ><input type="checkbox" bind:checked={draft.rules.runError} />답변 실패·중단</label
          >
          {#if draft.rules.runError && parts.length}<fieldset>
              <legend>실패·중단 알림을 받을 파트 · 선택이 없으면 전체</legend>
              {#each parts as p}<label class="r-check"
                  ><input
                    type="checkbox"
                    value={p.id}
                    bind:group={draft.rules.runErrorParts}
                  />{p.name}</label
                >{/each}
            </fieldset>{/if}
          <div class="r-grid">
            <label
              >알림 링크 주소<input
                type="url"
                bind:value={draft.linkBase}
                placeholder={location.origin}
              /></label
            >
            <label
              >채널별 분당 최대 전송 수<input
                type="number"
                min="1"
                max="60"
                bind:value={draft.perMinute}
              /></label
            >
          </div>
          <details>
            <summary>메시지 미리보기</summary>
            {#each ['답변 완료', '답변 실패·중단'] as title}
              <p>
                <strong>{title}</strong><br />{shared ? '공정별 수율을 확인해 주세요' : '대화 1건'}<br />
                {parts[0]?.name ?? '분석 파트'} · analyst · 1분 12초{title === '답변 완료'
                  ? ' · 산출물 1개'
                  : ''}<br />
                <small
                  >{(draft.linkBase || location.origin).replace(/\/$/, '')}{projectId() === 'default'
                    ? ''
                    : projectLink('')}/c/example</small
                >
              </p>
            {/each}
            <p>
              <strong>일일 리포트</strong><br />{selected === 'browser'
                ? '예약한 일일 리포트를 생성했습니다.'
                : '오늘의 질문, 답변과 산출물 요약'}
            </p>
          </details>
        </fieldset>
        <fieldset class="r-card" disabled={loading}>
          <div class="r-heading">
            <h2>일일 리포트</h2>
            <label class="r-check"
              ><input type="checkbox" bind:checked={draft.schedule.enabled} />예약 생성</label
            >
          </div>
          {#if draft.schedule.enabled}<div class="r-grid">
              <label>생성 시각 · 브리지 현지 시간<input type="time" bind:value={draft.schedule.time} /></label
              >
            </div>
            <label class="r-check"
              ><input type="checkbox" bind:checked={draft.rules.dailyReport} />리포트가 준비되면 채널로 보내기</label
            >{/if}
          {#if draft.reportDates.length}<div class="r-grid">
              <label
                >예약 생성한 리포트<select bind:value={reportDate}
                  >{#each draft.reportDates as date}<option value={date}>{date}</option>{/each}</select
                ></label
              >
              <a class="r-link" href={apiUrl('notifications/reports/' + reportDate)} download
                >Markdown 내려받기</a
              >
            </div>{/if}
        </fieldset>
      {:else if !error}<p role="status">알림 설정을 불러오는 중…</p>{/if}
    </div>
  </section>
{/if}

<style>
  .n-bell {
    position: relative;
    margin-inline-start: auto;
    flex-shrink: 0;
  }
  .n-bell.live { margin-inline-start: 0; }
  .n-bell summary {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 3px;
    cursor: pointer;
    min-height: 44px;
    min-width: 44px;
  }
  .n-bell summary::-webkit-details-marker {
    display: none;
  }
  .n-bell b {
    font-size: 0.75rem;
    color: var(--ink);
  }
  .n-inbox {
    position: absolute;
    z-index: 20;
    inset-inline-end: 0;
    width: min(20rem, 80vw);
    max-height: 55vh;
    overflow: auto;
    padding: 14px;
    border: 1px solid var(--line);
    border-radius: 8px;
    background: var(--paper);
    color: var(--ink);
    box-shadow: 0 5px 20px #0002;
  }
  @media (max-width: 767px) {
    .n-bell.live { position: static; }
    .n-bell.live .n-inbox {
      inset: 100% 8px auto;
      width: auto;
      max-height: 55dvh;
    }
  }
  .n-inbox article {
    border-top: 1px solid var(--line);
    padding: 10px 0;
    overflow-wrap: anywhere;
  }
  .n-inbox article.unread > strong::before {
    content: '● ';
    color: var(--blue);
  }
  .n-inbox time {
    display: block;
    font-size: 0.75rem;
    color: var(--soft);
  }
  .n-inbox p {
    white-space: pre-line;
  }
  .n-inbox a {
    margin-inline-end: 0.75rem;
  }

  .n-count {
    font-size: 12px;
    color: var(--soft);
  }
  .n-channels {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    border-bottom: 1px solid var(--line);
    padding-bottom: 14px;
  }
  .n-channels button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    background: transparent;
    font-size: 13px;
  }
  .n-channels button.selected {
    border-color: var(--copper);
    color: var(--ink);
    background: var(--paper);
  }
  .n-channels i {
    width: 6px;
    height: 6px;
    border: 1px solid var(--soft);
    border-radius: 50%;
  }
  .n-channels i.on {
    background: var(--blue);
    border-color: var(--blue);
  }
</style>
