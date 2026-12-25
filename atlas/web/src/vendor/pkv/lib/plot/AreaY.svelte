<!-- chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/plot/AreaY.svelte; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md. -->
<!-- GENERATED wrapper (see src/lib/plot/README in index.ts): records the mark for exports, then renders SveltePlot's mark. -->
<script lang="ts">
  import { AreaY as Mark } from 'svelteplot'
  import { registerMark, useCanvas } from './context'

  let props: Record<string, any> = $props()
  registerMark('AreaY', () => props)
  const canvas = $derived(useCanvas(props.canvas, Array.isArray(props.data) ? props.data.length : 0))
</script>

<Mark {...props as any} {canvas} />
