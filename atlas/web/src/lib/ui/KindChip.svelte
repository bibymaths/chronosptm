<script lang="ts">
  // The kind of a value, in words (FORMAT.md: measured, derived (ptmcurve), model (<run>); and values computed by the
  // atlas itself). The style only repeats what the words say.
  let { kind }: { kind: string } = $props()
  const cls = $derived(kind.startsWith('measured') ? 'measured' : kind.startsWith('derived') ? 'derived' : kind.startsWith('model') ? 'model' : kind.startsWith('computed by the atlas') ? 'atlas' : 'other')
</script>

<span class="kind kind-{cls}" data-kind={cls}>{kind}</span>

<style>
  .kind { display: inline-block; font-size: var(--pkv-text-xs); padding: 1px 8px; border-radius: 999px; border: 1px solid var(--pkv-border-strong); white-space: nowrap; color: var(--pkv-ink); background: var(--pkv-surface-2); }
  .kind-measured { border-style: solid; }
  .kind-derived { border-style: dashed; }
  .kind-model { border-style: dotted; border-width: 2px; }
  .kind-atlas { border-style: double; border-width: 3px; }
</style>
