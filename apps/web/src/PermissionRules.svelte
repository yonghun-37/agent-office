<script lang="ts">
  import {
    detectLevel,
    rulesForLevel,
    type PermissionLevel,
    type PermissionTool,
    type Rule,
  } from '@agent-office/opencode-adapter/permissions'
  import type { RuntimeApi } from './runtime-api'

  let {
    rules = $bindable(),
    confirmationToken = $bindable(''),
    disabled,
    tools,
    api,
    target,
    etag,
  }: {
    rules: Rule[]
    confirmationToken?: string
    disabled: boolean
    tools: PermissionTool[]
    api: RuntimeApi
    target: string
    etag: string
  } = $props()
  const choices: { level: PermissionLevel; label: string; detail: string }[] = [
    {
      level: 'read',
      label: '읽기 전용',
      detail: '파일과 웹 자료를 조회하고 읽기용 MCP 도구를 사용합니다.',
    },
    {
      level: 'work',
      label: '작업',
      detail: '파일 편집과 셸 실행을 허용하며, 지정된 삭제 명령과 파괴적 MCP 도구를 차단합니다.',
    },
    { level: 'full', label: '전체(삭제 포함)', detail: '파일 삭제를 포함한 모든 도구 실행을 허용합니다.' },
  ]
  let level = $derived(detectLevel(rules, tools))
  let dialog: HTMLDialogElement
  let password = $state(''),
    error = $state(''),
    busy = $state(false)
  function pick(next: PermissionLevel) {
    if (next === 'full') {
      password = ''
      error = ''
      dialog.showModal()
    } else {
      confirmationToken = ''
      rules = rulesForLevel(next, tools)
    }
  }
  async function confirmFull(event: SubmitEvent) {
    event.preventDefault()
    if (busy) return
    busy = true
    error = ''
    try {
      const { data } = await api.request<{ token: string }>('native/permission-confirm', 'POST', {
        password,
        target,
        etag,
      })
      if (!dialog.open) return
      confirmationToken = data.token
      rules = rulesForLevel('full', tools)
      dialog.close()
    } catch (e) {
      error = e instanceof Error ? e.message : '비밀번호를 확인하지 못했습니다.'
    } finally {
      password = ''
      busy = false
    }
  }
</script>

{#if level === 'custom'}
  <p>
    <strong>사용자 지정</strong> · {rules.length
      ? '단계를 선택할 때까지 기존 규칙을 유지합니다.'
      : '이 원본에 지정한 규칙이 없어 상위 설정을 따릅니다.'}
  </p>
{/if}
<div class="levels" role="group" aria-label="권한 단계">
  {#each choices as choice}
    <button
      type="button"
      {disabled}
      aria-label={choice.label}
      aria-pressed={level === choice.level}
      onclick={() => pick(choice.level)}
    >
      <strong>{choice.label}</strong>
      <small>{choice.detail}</small>
    </button>
  {/each}
</div>
<details>
  <summary>네이티브 권한 규칙 ({rules.length})</summary>
  <pre>{JSON.stringify({ permissions: rules }, null, 2)}</pre>
</details>
<dialog
  bind:this={dialog}
  aria-label="전체 권한 확인"
  oncancel={(e) => {
    if (busy) e.preventDefault()
  }}
  onclose={() => {
    password = ''
    error = ''
  }}
>
  <form onsubmit={confirmFull}>
    <h2>전체 권한 확인</h2>
    <p>삭제를 허용하려면 관리자 비밀번호를 다시 입력하세요.</p>
    <label
      >관리자 비밀번호<input
        required
        type="password"
        autocomplete="current-password"
        bind:value={password}
      /></label
    >
    {#if error}<p class="r-error" role="alert">{error}</p>{/if}
    <div class="r-actions">
      <button type="button" disabled={busy} onclick={() => dialog.close()}>취소</button>
      <button class="primary" type="submit" disabled={busy || !password}>확인</button>
    </div>
  </form>
</dialog>

<style>
  .levels {
    display: grid;
    gap: 8px;
  }
  .levels button {
    display: grid;
    gap: 3px;
    text-align: left;
    background: var(--paper);
    border: 1px solid var(--line);
    border-radius: 7px;
    padding: 12px 16px;
  }
  .levels button[aria-pressed='true'] {
    border: 2px solid var(--blue);
    padding: 11px 15px;
    background: var(--paper);
  }
  pre {
    overflow: auto;
    max-height: 300px;
  }
</style>
