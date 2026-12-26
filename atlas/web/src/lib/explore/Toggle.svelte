<script lang="ts">
  // The knobs' switch: a diamond when off (the model as fitted), a dot in the change colour when on.
  let { on, label, disabled = false, onclick }: { on: boolean; label: string; disabled?: boolean; onclick: () => void } = $props()
</script>

<button type="button" class="tog" class:on role="switch" aria-checked={on} aria-label={label} {disabled} {onclick}></button>

<style>
  .tog { width: 30px; height: 17px; padding: 0; border: 0; border-radius: 999px; background: var(--tog-off, var(--atlas-surface-2)); box-shadow: inset 0 0 0 1.5px var(--atlas-border-strong); position: relative; flex: none; cursor: pointer; }
  .tog::after { content: ''; position: absolute; left: 4px; top: 4px; width: 9px; height: 9px; background: var(--atlas-ink); transform: rotate(45deg); border-radius: 1.5px; }
  .tog.on { background: var(--atlas-change); box-shadow: none; }
  .tog.on::after { left: auto; right: 3px; top: 3px; width: 11px; height: 11px; border-radius: 50%; transform: none; background: var(--atlas-surface); }
  .tog:disabled { cursor: not-allowed; opacity: 0.55; }
  .tog:focus-visible { outline: 2px solid var(--atlas-accent); outline-offset: 2px; }
</style>
