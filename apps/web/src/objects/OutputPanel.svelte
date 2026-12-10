<script lang="ts">
  import type { Session } from '../api'
  import Dashboard from './Dashboard.svelte'
  import Library from './Library.svelte'
  let { mode, sessions, active, shared, password = '', revision }: {
    mode: 'dashboard' | 'library'; sessions: Session[]; active: string; shared: boolean
    password?: string; revision?: unknown
  } = $props()
</script>

{#if mode === 'dashboard'}
  <Dashboard {sessions} {active} {shared} {password} {revision} />
{:else}
  <Library {shared} {revision} />
{/if}
