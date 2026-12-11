<script lang="ts">
  let { label, checked, disabled = false, mixed = false, onchange }: {
    label: string
    checked: boolean
    disabled?: boolean
    mixed?: boolean
    onchange: (on: boolean) => void
  } = $props()
</script>

<button type="button" class="cap-switch" role="switch" aria-label={label}
  aria-checked={checked && !mixed} title={mixed ? '일부 사용 중' : undefined}
  class:on={checked && !mixed} class:mixed {disabled} onclick={() => onchange(!checked || mixed)}>
  <span aria-hidden="true"></span>
</button>

<style>
  .cap-switch {
    box-sizing: border-box;
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: flex-start;
    width: 44px;
    height: 32px;
    padding: 0 5px;
    border: 0;
    background: transparent;
    position: relative;
  }
  .cap-switch::before {
    content: '';
    position: absolute;
    inset: 6px 3px;
    border-radius: 20px;
    background: var(--line);
  }
  .cap-switch span {
    z-index: 1;
    margin-left: 1px;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: var(--paper);
    box-shadow: 0 1px 3px #0003;
  }
  .cap-switch.on::before { background: var(--blue); }
  .cap-switch.on span { margin-left: 19px; background: white; }
  .cap-switch.mixed::before { background: color-mix(in srgb, var(--blue), var(--line)); }
  .cap-switch.mixed span { margin-left: 10px; }
  .cap-switch:focus-visible { outline: 2px solid var(--blue); outline-offset: 2px; }
</style>
