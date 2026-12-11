<script lang="ts">
  import { api } from './api'

  let { password, session, id }: { password: string; session: string; id: string } = $props()
  let open = $state(false)
  let message = $state('')

  $effect(() => {
    const pass = password
    const query = new URLSearchParams({ session, id })
    message = ''
    if (!open || !pass) return
    let active = true
    api<{ message?: string }>('failure-detail?' + query, 'GET', undefined, pass)
      .then(value => { if (active) message = value.message || '원문이 보관되어 있지 않습니다.' })
      .catch(() => { if (active) message = '오류 원문을 불러오지 못했습니다. 다시 펼쳐 보세요.' })
    return () => { active = false }
  })
</script>

<details ontoggle={(event) => (open = event.currentTarget.open)}>
  <summary>오류 원문</summary>
  {#if open}<pre>{message || '불러오는 중…'}</pre>{/if}
</details>

<style>
  details { margin-top: 4px; max-width: 100%; color: var(--soft); font-size: 12px; }
  summary { width: fit-content; cursor: pointer; }
  pre { margin: 4px 0 0; white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; }
</style>
