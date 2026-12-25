<!-- chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/plot/zoom/PlotView.svelte; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md. -->
<!-- One SveltePlot plot: records its spec for exports (TikZ), probes its scales, and adds the zoom
     layer: interactive on screen, clip-only in an export of the current view. -->
<!-- Changed (chronosptm atlas): on screen, the plot is drawn only once its box has a width; SveltePlot sizes a plot
     from its container, and a container still 0 px wide gave facet frames a negative width (console errors). An
     export (fixed width, export mode) draws at once. -->
<script lang="ts">
  import type { Snippet } from 'svelte'
  import { Plot } from 'svelteplot'
  import { registerPlot } from '../context'
  import ScaleProbe from '../ScaleProbe.svelte'
  import ZoomLayer from './ZoomLayer.svelte'
  import { getExportMode } from '../context'

  let {
    opts,
    children,
    layer = 'none',
    probe = $bindable(),
  }: { opts: Record<string, any>; children?: Snippet; layer?: 'none' | 'interactive' | 'clip'; probe?: any } = $props()
  const spec = registerPlot(() => opts)
  const exp = getExportMode()
  let boxWidth = $state(0)
</script>

{#snippet plot()}
  <Plot {...opts}>
    {@render children?.()}
    {#if spec}<ScaleProbe {spec} />{/if}
    {#if layer === 'interactive'}<ZoomLayer bind:probe />{:else if layer === 'clip'}<ZoomLayer interactive={false} clip />{/if}
  </Plot>
{/snippet}

{#if exp || opts.width}
  {@render plot()}
{:else}
  <div class="pkv-plot-box" bind:clientWidth={boxWidth}>{#if boxWidth > 0}{@render plot()}{/if}</div>
{/if}

<style>
  .pkv-plot-box { min-width: 0; }
</style>
