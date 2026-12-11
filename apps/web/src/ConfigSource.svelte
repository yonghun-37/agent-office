<script lang="ts">
  import type { ConfigOrigin } from '@agent-office/opencode-adapter/discovery'
  let { origin, endpoint }: { origin: ConfigOrigin; endpoint: string } = $props()
  const layers = {
    project: '프로젝트',
    'project-dir': '.opencode 디렉터리',
    global: '사용자 전역 설정',
    explicit: 'OPENCODE_CONFIG',
    'config-dir': 'OPENCODE_CONFIG_DIR',
    managed: '시스템 관리 설정',
    content: 'OPENCODE_CONFIG_CONTENT',
    runtime: 'opencode 서버',
  }
  const systems: Record<string, string> = {
    win32: 'Windows',
    darwin: 'macOS',
    linux: 'Linux',
    posix: '원격 POSIX',
    unknown: 'OS 미제공',
  }
</script>

<small>
  읽어온 위치 · {systems[origin.os] ?? origin.os} · {layers[origin.layer]}
  <code>{origin.path ?? (origin.layer === 'content' ? 'OPENCODE_CONFIG_CONTENT' : endpoint)}</code>
</small>

<style>
  code {
    display: block;
    overflow-wrap: anywhere;
  }
</style>
