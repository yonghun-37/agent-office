<script lang="ts">
  import { untrack } from 'svelte'
  import PermissionRules from './PermissionRules.svelte'
  import type { RuntimeApi, Source } from './runtime-api'
  import { checkRules, safeRules, permissionEdits, type Rule } from './runtime-forms'
  let {
    source,
    writable,
    api,
    reload,
  }: { source: Source; writable: boolean; api: RuntimeApi; reload: () => Promise<void> } = $props()
  function copy(rules?: Rule[]) {
    return rules?.map((r) => ({ ...r })) ?? []
  }
  let rules = $state<Rule[]>(untrack(() => copy(source.config.permissions))),
    notice = $state(''),
    error = $state(''),
    busy = $state(false)
  async function run(reset = false) {
    busy = true
    error = ''
    notice = ''
    try {
      if (reset) {
        await reload()
        rules = copy(source.config.permissions)
      } else {
        checkRules(rules)
        await api.save(permissionEdits(source.config.permissions, rules))
        notice = '권한을 저장했습니다.'
      }
    } catch (e) {
      error = e instanceof Error ? e.message : '권한을 저장하지 못했습니다.'
    } finally {
      busy = false
    }
  }
</script>

<section class="r-detail r-full" aria-label="권한 설정">
  <header class="r-heading">
    <div>
      <h1>권한</h1>
      <small>{source.path}</small>
    </div>
    <div class="r-actions">
      <button onclick={() => run(true)} disabled={busy}>원본 다시 불러오기</button><button
        class="primary"
        onclick={() => run()}
        disabled={!writable || busy}>권한 저장</button
      >
    </div>
  </header>
  <section class="r-card">
    <h2>프로젝트 권한</h2>
    <p>
      아래로 갈수록 우선합니다. 권장값은 읽기를 허용하고 편집, 셸 명령, 웹 요청을 실행하기 전에 확인합니다.
    </p>
    <div>
      <button disabled={!writable || busy} onclick={() => (rules = copy(safeRules))}
        >권장값을 초안에 적용</button
      >
    </div>
    <PermissionRules bind:rules disabled={!writable || busy} />
  </section>
  {#if error}<p role="alert" class="r-error">{error}</p>{/if}{#if notice}<p role="status">{notice}</p>{/if}
</section>
