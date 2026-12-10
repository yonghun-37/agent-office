<script lang="ts">
  import { api } from '../api'
  let { password }: { password: string } = $props(),
    days = $state(30),
    message = $state('')
  $effect(() => {
    const pass = password
    let current = true
    if (pass)
      api<{ retentionDays: number }>('history/settings', 'GET', undefined, pass)
        .then((v) => {
          if (current) days = v.retentionDays
        })
        .catch((e) => {
          if (current) message = e.message
        })
    return () => {
      current = false
    }
  })
  async function save() {
    try {
      await api('history/settings', 'PUT', { retentionDays: days }, password)
      message = '보관 기간을 저장했습니다.'
    } catch (e) {
      message = e instanceof Error ? e.message : '저장하지 못했습니다.'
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
  <label
    >기록 보관 기간(일)<input
      type="number"
      min="1"
      max="3650"
      bind:value={days}
      required
      disabled={!password}
    /></label
  ><button disabled={!password}>보관 기간 저장</button>{#if message}<p role="status">{message}</p>{/if}
</form>
