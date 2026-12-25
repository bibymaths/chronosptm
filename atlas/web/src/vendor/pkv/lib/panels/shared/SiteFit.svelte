<!-- chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/panels/shared/SiteFit.svelte; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md. -->
<script lang="ts">
  import { usePanelState } from '../../ui/panelState'
  import { untrack } from 'svelte'
  import { Plot, Dot, BarX, Cell } from '../../plot'
  import type { PanelProps } from '../types'
  import { gofPoints, type GofPoint } from '../../derive/trajectories'
  import { siteFit } from '../../derive/sites'
  import { fmt, layerLabel, CANVAS_MIN } from '../common'
  import Loading from '../Loading.svelte'

  let { bundle, report }: PanelProps = $props()
  const ps = usePanelState(untrack(() => bundle))
  let points = $state.raw<GofPoint[] | null>(null)
  let layer = $state(ps.get('layer', ''))
  let top = $state(ps.get('top', 25))
  $effect(() => ps.set('layer', layer))
  $effect(() => ps.set('top', top))
  $effect(() => {
    bundle.table('trajectories').then((t) => (points = gofPoints(t)))
  })
  const layers = $derived([...new Set((points ?? []).map((p) => p.layer))])
  const inLayer = $derived((points ?? []).filter((p) => !layer || p.layer === layer))
  const sites = $derived(siteFit(inLayer))
  const shown = $derived(sites.slice(0, Math.max(5, Math.min(100, top))))
  // band axes run bottom-up: reversed, so that the worst state is on top as in the table
  const names = $derived(shown.map((s) => s.state).reverse())
  const times = $derived([...new Set(inLayer.map((p) => p.time))].sort((a, b) => a - b))
  const cells = $derived.by(() => {
    const keep = new Set(names)
    return inLayer.filter((p) => keep.has(p.state)).map((p) => ({ state: p.state, time: String(p.time), residual: p.resid }))
  })
  const lim = $derived(Math.max(1e-9, ...cells.map((c) => Math.abs(c.residual))))
  const scatter = $derived(sites.filter((s) => Number.isFinite(s.r2)))
  $effect(() => {
    report.rows = sites
    report.notes = ['Fit of every state of the best fit, worst RMSE first: RMSE about identity, R² as the squared Pearson r (not 1 − SSres/SStot), signed sum of residuals (pred − obs). In the heat map an empty cell is a missing observation, not zero.']
  })
</script>

{#if !points}<Loading />{:else}
  <label>Layer <select value={layer} onchange={(e) => (layer = e.currentTarget.value)}><option value="">all</option>{#each layers as l}<option value={l}>{layerLabel(bundle, l)}</option>{/each}</select></label>
  <label>Worst states shown <input type="number" min="5" max="100" bind:value={top} style="width:5em" /> of {sites.length}</label>
  <div class="two">
    <Plot height={16 * shown.length + 60} marginLeft={120} grid x={{ label: 'RMSE' }} y={{ type: 'band', domain: names, label: '' }}>
      <BarX data={shown} x="rmse" y="state" fill="#6baed6" />
    </Plot>
    <!-- inset so that the first tick of the colour ramp stays inside the figure -->
    <div class="heat"><Plot height={16 * shown.length + 60} marginLeft={120} x={{ type: 'band', domain: times.map(String), label: 'Time (min)', tickRotate: -45 }} y={{ type: 'band', domain: names, label: '' }} color={{ type: 'diverging', scheme: 'rdbu', domain: [-lim, lim], reverse: true, legend: true, label: 'pred − obs' }}>
      <Cell data={cells} x="time" y="state" fill="residual" />
    </Plot></div>
  </div>
  <Plot zoom="scatter" height={250} marginLeft={52} grid inset={8} x={{ label: 'RMSE' }} y={{ label: 'R² (squared Pearson r)' }}>
    <Dot canvas={scatter.length > CANVAS_MIN} data={scatter} x="rmse" y="r2" r={3.5} fill="#3182bd" title={(d: any) => d.state} />
  </Plot>
  <table aria-label="Worst-fitted states">
    <thead><tr><th scope="col">State</th><th scope="col">n</th><th scope="col">RMSE</th><th scope="col">R²</th><th scope="col">Signed sum</th></tr></thead>
    <tbody>{#each shown.slice(0, 15) as s (s.state)}<tr><th scope="row">{s.state}</th><td>{s.n}</td><td>{fmt(s.rmse, 4)}</td><td>{fmt(s.r2, 3)}</td><td>{fmt(s.signedSum, 3)}</td></tr>{/each}</tbody>
  </table>
{/if}
<style>
  label { margin-right: 12px; font-size: var(--pkv-text-sm); }
  .heat { padding-left: 16px; min-width: 0; }
  .two { display: grid; grid-template-columns: 1fr 1.4fr; gap: 8px; }
  table { border-collapse: collapse; font-size: var(--pkv-text-sm); }
  th, td { padding: 3px 12px 3px 0; border-bottom: 1px solid var(--pkv-border); text-align: left; }
</style>
