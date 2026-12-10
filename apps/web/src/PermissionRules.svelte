<script lang="ts">
  import { ruleEffect, type Rule } from './runtime-forms'
  let { rules = $bindable(), disabled = false }: { rules: Rule[]; disabled?: boolean } = $props()
  let action = $state(''),
    resource = $state('*')
  function move(i: number, delta: number) {
    const next = rules.slice()
    ;[next[i], next[i + delta]] = [next[i + delta], next[i]]
    rules = next
  }
</script>

<div class="rule-grid">
  {#each rules as rule, i}
    <div class="rule-row">
      <label>동작<input aria-label={'규칙 ' + (i + 1) + ' 동작'} bind:value={rule.action} {disabled} /></label
      >
      <label
        >대상<input aria-label={'규칙 ' + (i + 1) + ' 대상'} bind:value={rule.resource} {disabled} /></label
      >
      <label
        >결정<select aria-label={'규칙 ' + (i + 1) + ' 결정'} bind:value={rule.effect} {disabled}
          ><option value="ask">확인</option><option value="allow">허용</option><option value="deny"
            >거부</option
          ></select
        ></label
      >
      <div class="r-actions">
        <button
          type="button"
          aria-label={'규칙 ' + (i + 1) + ' 위로'}
          disabled={disabled || !i}
          onclick={() => move(i, -1)}>↑</button
        >
        <button
          type="button"
          aria-label={'규칙 ' + (i + 1) + ' 아래로'}
          disabled={disabled || i === rules.length - 1}
          onclick={() => move(i, 1)}>↓</button
        >
        <button
          type="button"
          aria-label={'규칙 ' + (i + 1) + ' 삭제'}
          {disabled}
          onclick={() => (rules = rules.filter((_, n) => n !== i))}>삭제</button
        >
      </div>
    </div>
  {/each}
  {#if !rules.length}<p>이 원본에 지정한 권한 규칙이 없습니다.</p>{/if}
  <div>
    <button
      type="button"
      {disabled}
      onclick={() => (rules = [...rules, { action: '', resource: '*', effect: 'ask' }])}>규칙 추가</button
    >
  </div>
  <details>
    <summary>권한 확인</summary>
    <div class="r-grid">
      <label>확인할 동작<input bind:value={action} placeholder="bash" /></label><label
        >확인할 대상<input bind:value={resource} /></label
      >
    </div>
    <p>
      이 원본의 마지막 일치 규칙 · {({ ask: '확인', allow: '허용', deny: '거부' } as Record<string, string>)[
        ruleEffect(rules, action, resource) ?? ''
      ] ?? '상속'}
    </p>
  </details>
</div>
