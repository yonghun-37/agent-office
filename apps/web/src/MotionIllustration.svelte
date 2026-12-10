<script lang="ts">
  import type { MotionCardId } from '@agent-office/world/scene'
  let { card }: { card: MotionCardId } = $props()
</script>

<svg viewBox="0 0 64 48" width="64" height="48" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
  <path class="ground" d="M3 42h58" />
  {#if card === 'query'}
    <path class="surface" d="M8 9h35v23H8z"/><path d="M13 14h25v13H13z M15 24l5-4 5 2 8-6 M22 33v4h9v-4 M16 38h20"/>
    <ellipse class="accent" cx="48" cy="27" rx="8" ry="3"/><path d="M40 27v10c0 4 16 4 16 0V27 M40 32c0 4 16 4 16 0"/>
  {:else if card === 'document'}
    <path class="surface" d="M11 8h40v33h-3V11H14v30h-3z"/><path d="M14 26h34 M18 14h4v11h-4z M25 13h5v12h-5z M34 15l5-2 5 11-5 2z M17 30h5v9h-5z M25 29h4v10h-4z"/>
    <path class="accent" d="M33 30h11v9H33z"/><path d="M36 33h5"/>
  {:else if card === 'catalog'}
    <path class="surface" d="M10 9h44v31h-3V12H13v28h-3z"/><path d="M13 25h38 M17 16h11v7H17z M32 16h14v7H32z M17 36h14v-7H17z"/>
    <path class="accent" d="M35 29h12v7H35z"/><path d="M20 19h4 M36 19h6 M39 32h4"/>
  {:else if card === 'glossary'}
    <path class="surface" d="M14 11l29-4 7 2-2 20-29 5-7-3z"/><path d="M14 11l7 2 29-4 M21 13l-2 21 M23 31l2-15 20-3-2 15z M29 33v6l10-2v-6 M23 40l17-3 5 2-17 3z"/>
    <circle class="accent" cx="33" cy="21" r="4"/><path d="M36 24l3 3"/>
  {:else if card === 'structure'}
    <path class="surface" d="M11 8h42v28H11z"/><path d="M20 36l-4 5 M44 36l4 5 M32 19v4 M20 27v-4h24v4"/>
    <path class="accent" d="M27 13h10v6H27z M16 27h9v5h-9z M39 27h9v5h-9z"/>
  {:else if card === 'equipment'}
    <path class="surface" d="M8 16h28v25H8z M36 12h18v29H36z"/><path d="M12 21h19v11H12z M16 37h10 M40 17h10v8H40z M40 34h10 M40 37h10"/>
    <path class="accent" d="M15 16V9h5v7 M14 9V6h7v3 M40 29h4"/>
  {:else if card === 'metrology'}
    <path class="surface" d="M13 36h38v5H13z M14 34h9V17a6 6 0 0 1 6-6h8V6H25a11 11 0 0 0-11 11z"/><path d="M31 11h8v5h-8z M33 16h4v7h-4z M28 32h18 M36 32v4"/>
    <path class="accent" d="M27 29l8-3 9 2-8 3z"/>
  {:else if card === 'meeting'}
    <path class="surface" d="M22 7h32v19H22z"/><path d="M27 20l5-5 5 3 9-7 M12 36v5 M43 36v5 M12 22h6v8h-6z M41 24h6v6h-6z"/>
    <path class="accent" d="M13 29h28l9 6H6z"/><path d="M23 38h9v4h-9z"/>
  {:else}
    <path class="surface" d="M15 10h29v17H15z"/><path d="M19 14h21v9H19z M28 27v4 M23 31h10 M8 33h46v3H8z M12 36v6 M50 36v6"/>
    <path class="accent" d="M35 27h10v9H35z"/><path d="M40 36v5 M36 41h8"/>
  {/if}
</svg>

<style>
  svg { display: block; color: var(--ink); }
  .surface { fill: var(--well); }
  .accent { fill: var(--sel); stroke: var(--copper); }
  .ground { stroke: var(--line); }
  :global(:root[data-theme='dark']) .accent { stroke: #f2bc98; }
</style>
