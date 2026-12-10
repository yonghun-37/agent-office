<script lang="ts">
  let { name, size = 17 }: { name: string; size?: number } = $props()
  const paths: Record<string, string> = {
    panel: 'M3 4h18v16H3z M9 4v16',
    plus: 'M12 4v16 M4 12h16',
    search: 'M16 16l5 5 M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0',
    settings:
      'M12 8a4 4 0 1 0 .1 0 M12 2v3 M12 19v3 M2 12h3 M19 12h3 M5 5l2 2 M17 17l2 2 M5 19l2-2 M17 7l2-2',
    moon: 'M20 15A9 9 0 0 1 9 3a9 9 0 1 0 11 12z',
    sun: 'M12 7a5 5 0 1 0 .1 0 M12 1v3 M12 20v3 M1 12h3 M20 12h3',
    back: 'm15 5-7 7 7 7',
    edit: 'm5 16 11-11 3 3L8 19l-4 1z',
    delete: 'M4 6h16 M9 6V3h6v3 M7 8l1 13h8l1-13',
  }
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="1.7"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"><path d={paths[name]} /></svg
>
