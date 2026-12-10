<script lang="ts">
  import { api, request } from './api'
  import { apiUrl } from './operations/routes'
  import { notificationPermissionChanged } from './viewer-notifications'
  import './runtime.css'
  let { password }: { password: string } = $props()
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
      toolFailure: boolean
      failurePercent: number
      finished: boolean
      minutes: number
      dailyReport: boolean
    }
    schedule: { enabled: boolean; time: string }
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
    if (pass)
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

<section class="runtime-settings">
  <div class="r-detail r-full">
    <header class="r-heading">
      <div>
        <h1>알림</h1>
        <p>이 프로젝트에서 받을 알림과 전송 시간을 정합니다.</p>
      </div>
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
            <p>프로젝트를 열어 둔 동안 이 브라우저로 받습니다.</p>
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
          <button disabled={!draft.channels[selected].enabled} onclick={() => run(test)}>테스트 보내기</button
          >
        </div>
      </fieldset>
      <fieldset class="r-card" disabled={loading}>
        <h2>알림 규칙</h2>
        <label class="r-check"
          ><input type="checkbox" bind:checked={draft.rules.runError} />조사 실행 오류 또는 중단</label
        >
        <label class="r-check"
          ><input type="checkbox" bind:checked={draft.rules.toolFailure} />최근 24시간 도구 실패율이 기준을
          넘을 때</label
        >
        <div class="r-grid">
          <label
            >실패율 기준 (%)<input
              type="number"
              min="0"
              max="100"
              bind:value={draft.rules.failurePercent}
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
        <label class="r-check"
          ><input type="checkbox" bind:checked={draft.rules.finished} />기준 시간보다 오래 걸린 조사 완료</label
        >
        {#if draft.rules.finished}<label
            >조사 시간 기준 (분)<input
              type="number"
              min="0"
              max="10080"
              bind:value={draft.rules.minutes}
            /></label
          >{/if}
      </fieldset>
      <fieldset class="r-card" disabled={loading}>
        <div class="r-heading">
          <h2>일일 리포트</h2>
          <label class="r-check"
            ><input type="checkbox" bind:checked={draft.schedule.enabled} />예약 생성</label
          >
        </div>
        {#if draft.schedule.enabled}<div class="r-grid">
            <label>생성 시각 · 브리지 현지 시간<input type="time" bind:value={draft.schedule.time} /></label>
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

<style>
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
