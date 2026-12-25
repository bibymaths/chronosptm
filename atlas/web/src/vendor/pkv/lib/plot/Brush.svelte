<!-- chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/plot/Brush.svelte; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md. -->
<!-- GENERATED wrapper (see src/lib/plot/README in index.ts): records the mark for exports, then renders SveltePlot's mark. -->
<script lang="ts">
  import { Brush as Mark } from 'svelteplot'
  import { onDestroy } from 'svelte'
  import { getExportMode, registerMark } from './context'
  import { getZoom } from './zoom/zoom.svelte'

  let { brush = $bindable(), ...rest }: Record<string, any> = $props()
  registerMark('Brush', () => ({ brush, ...rest }))
  const exporting = !!getExportMode()
  // a zoomable plot with a brush starts in brush mode and offers "pan" in its toolbar
  const zoom = getZoom()
  if (zoom && !exporting) {
    zoom.brushes++
    onDestroy(() => zoom.brushes--)
  }
</script>

<!-- interaction only: not drawn in exports -->
{#if !exporting}<Mark bind:brush {...rest} />{/if}
