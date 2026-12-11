<script lang="ts">
  import type { RuntimeApi } from './runtime-api'

  let { api, title }: { api: RuntimeApi; title: string } = $props()
  let dialog: HTMLDialogElement
  let request: { target: string; etag: string; confirmed: (token: string) => void }
  let password = $state(''),
    error = $state(''),
    busy = $state(false)

  export function open(target: string, etag: string, confirmed: (token: string) => void) {
    request = { target, etag, confirmed }
    password = ''
    error = ''
    dialog.showModal()
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault()
    if (busy) return
    busy = true
    error = ''
    const { target, etag, confirmed } = request
    try {
      const { data } = await api.request<{ token: string }>('native/permission-confirm', 'POST', {
        password,
        target,
        etag,
      })
      if (!dialog.open) return
      dialog.close()
      confirmed(data.token)
    } catch (e) {
      error = e instanceof Error ? e.message : '비밀번호를 확인하지 못했습니다.'
    } finally {
      password = ''
      busy = false
    }
  }
</script>

<dialog
  bind:this={dialog}
  aria-label={title}
  oncancel={(event) => {
    if (busy) event.preventDefault()
  }}
  onclose={() => {
    password = ''
    error = ''
  }}
>
  <form onsubmit={submit}>
    <h2>{title}</h2>
    <p>이 권한을 허용하려면 관리자 비밀번호를 다시 입력하세요.</p>
    <label>
      관리자 비밀번호
      <input required type="password" autocomplete="current-password" bind:value={password} />
    </label>
    {#if error}<p class="r-error" role="alert">{error}</p>{/if}
    <div class="r-actions">
      <button type="button" disabled={busy} onclick={() => dialog.close()}>취소</button>
      <button class="primary" type="submit" disabled={busy || !password}>확인</button>
    </div>
  </form>
</dialog>
