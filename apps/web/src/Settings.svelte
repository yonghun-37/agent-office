<script lang="ts">
  import Icon from './Icon.svelte'
  let {
    path,
    logged,
    navigate,
    login,
    logout,
  }: { path: string; logged: boolean; navigate: (p: string) => void; login: () => void; logout: () => void } =
    $props()
  const groups = [
    {
      title: '실행 환경 · opencode',
      items: [
        ['connections', '연결 · 모델'],
        ['mcp', 'MCP 서버'],
        ['agents', '에이전트'],
        ['permissions', '권한'],
      ],
    },
    {
      title: '현장 · Agent Office',
      items: [
        ['activities', '활동 · 장소'],
        ['space', '공간 꾸미기'],
        ['avatars', '외형'],
        ['display', '화면 · 제목'],
        ['privacy', '공개 범위'],
      ],
    },
  ]
  let active = $derived(
    groups.flatMap((g) => g.items).find(([slug]) => path.split('/')[2] === slug) ?? groups[0].items[2],
  )
</script>

<div class="settings-shell">
  <nav class="sidebar" aria-label="설정 메뉴">
    <a
      href="/"
      onclick={(e) => {
        e.preventDefault()
        navigate('/')
      }}><Icon name="back" />현장으로 돌아가기</a
    >
    {#each groups as g}<div>
        <div class="group-title">{g.title}</div>
        {#each g.items as item}<a
            class:active={active === item}
            aria-current={active === item ? 'page' : undefined}
            href={'/settings/' + item[0]}
            onclick={(e) => {
              e.preventDefault()
              navigate('/settings/' + item[0])
            }}>{item[1]}</a
          >{/each}
      </div>{/each}
    <footer>
      {#if logged}<small>관리자로 로그인됨</small><button onclick={logout}>로그아웃</button>{:else}<button
          onclick={login}>관리자 로그인</button
        >{/if}
    </footer>
  </nav>
  <main><h1>{active[1]}</h1></main>
</div>
