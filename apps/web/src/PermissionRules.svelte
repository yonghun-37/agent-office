<script lang="ts">
  import {
    detectLevel,
    reportEditRule,
    rulesForLevel,
    type PermissionLevel,
    type PermissionTool,
    type Rule,
  } from '@agent-office/opencode-adapter/permissions'
  import PermissionConfirmation from './PermissionConfirmation.svelte'
  import type { RuntimeApi } from './runtime-api'

  let {
    rules = $bindable(),
    confirmationToken = $bindable(''),
    disabled,
    tools,
    api,
    target,
    etag,
    preserveAssignments = false,
  }: {
    rules: Rule[]
    confirmationToken?: string
    disabled: boolean
    tools: PermissionTool[]
    api: RuntimeApi
    target: string
    etag: string
    preserveAssignments?: boolean
  } = $props()
  const choices: { level: PermissionLevel; label: string; detail: string }[] = [
    {
      level: 'read',
      label: '읽기 전용',
      detail: '파일과 웹 자료를 조회하고 기본값으로 읽기용 MCP 도구를 허용합니다.',
    },
    {
      level: 'work',
      label: '작업',
      detail: '파일 편집과 셸 실행을 허용합니다. 지정된 삭제 명령을 차단하고, 기본값으로 파괴적 MCP 도구를 거부합니다.',
    },
    { level: 'full', label: '전체(삭제 포함)', detail: '파일 삭제를 포함한 모든 도구 실행을 허용합니다.' },
  ]
  let level = $derived(detectLevel(rules, tools))
  let confirmation: ReturnType<typeof PermissionConfirmation>
  function pick(next: PermissionLevel) {
    const preset = rulesForLevel(next, tools)
    if (preserveAssignments) {
      const afterReset = rules.findLastIndex(rule => /^\*+$/.test(rule.action) && /^\*+$/.test(rule.resource)) + 1
      preset.push(...rules.slice(afterReset).filter(rule =>
        rule.action === 'skill' || rule.action === 'subagent' ||
        (rule.action === reportEditRule.action && rule.resource === reportEditRule.resource && rule.effect === reportEditRule.effect),
      ))
    }
    if (next === 'full') {
      confirmation.open(target, etag, (token) => {
        confirmationToken = token
        rules = preset
      })
    } else {
      confirmationToken = ''
      rules = preset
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
<PermissionConfirmation bind:this={confirmation} {api} title="전체 권한 확인" />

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
