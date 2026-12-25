<!-- chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/panels/networkmodel/TimeSeries.svelte; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md. -->
<script lang="ts">
  import { untrack } from 'svelte'
  import { app, pick } from '../../ui/state.svelte'
  import { usePanelState } from '../../ui/panelState'
  import { Plot, Line, Dot } from '../../plot'
  import type { PanelProps } from '../types'
  import type { Table } from '../../model/types'
  import { trajRows, proteins, layerLabel, type TrajRow } from '../common'
  import Loading from '../Loading.svelte'

  let { bundle, report }: PanelProps = $props()
  const ps = usePanelState(untrack(() => bundle))
  let t = $state.raw<Table | null>(null)
  let dense = $state.raw<Table | null>(null)
  let showUnobserved = $state(ps.get('unobserved', false))
  $effect(() => ps.set('unobserved', showUnobserved))
  // every condition: this panel draws them side by side, one labelled series each, never pooled
  $effect(() => {
    const hasDense = bundle.hasTable('trajectories_dense')
    Promise.all([bundle.tableAll('trajectories'), hasDense ? bundle.tableAll('trajectories_dense') : Promise.resolve(null)]).then(([x, d]) => {
      dense = d
      t = x
    })
  })
  const protein = $derived(pick(app.ctx.protein, t ? proteins(t) : []))
  const multi = $derived(bundle.conditionIds.length > 1)
  // a State series (1.4) is its own series and legend entry, next to its site marginal, never merged into it
  // a model without data (1.3): every row is unobserved and every line is the simulation itself, drawn as such
  const unfitted = $derived(bundle.meta.fitted === false)
  const label = (r: TrajRow) => ({ ...r, role: unfitted && r.role === 'unobserved' ? 'observed' : r.role, panel: layerLabel(bundle, r.layer), series: r.statePattern !== null ? `State ${r.statePattern}` : (r.psite ?? r.layer), cond: r.condition ?? '', z: `${r.state}\u0000${r.condition ?? ''}\u0000${r.statePattern ?? ''}` })
  const points = $derived(t ? trajRows(t, { protein, best: true }).map(label) : [])
  // the model line: the dense table when the bundle has it, else the stored observation grid. A state the dense
  // table leaves out (a prescribed input: its rows are the data it follows) keeps its stored rows.
  const lines = $derived.by(() => {
    if (!dense) return points
    const d = trajRows(dense, { protein, best: true }).map(label)
    const inDense = new Set(d.map((r) => r.z))
    return [...d, ...points.filter((r) => !inDense.has(r.z))]
  })
  const shown = (r: { role: string }) => showUnobserved || r.role !== 'unobserved'
  const observedLines = $derived(lines.filter((r) => r.role === 'observed'))
  const prescribedLines = $derived(lines.filter((r) => r.role === 'prescribed'))
  const unobservedLines = $derived(lines.filter((r) => r.role === 'unobserved' && shown(r)))
  const obsPoints = $derived(points.filter((r) => r.obs !== null && r.role !== 'prescribed'))
  const prescribedPoints = $derived(points.filter((r) => r.obs !== null && r.role === 'prescribed'))
  const statesOf = (role: string) => [...new Set(points.filter((r) => r.role === role).map((r) => r.state))]
  const prescribed = $derived(statesOf('prescribed'))
  const unobserved = $derived(statesOf('unobserved'))
  const facetX = $derived({ label: '', domain: bundle.meta.layers.length ? ['protein', 'rna', 'phospho'].map((l) => layerLabel(bundle, l)) : undefined })
  $effect(() => {
    report.rows = points.map(({ z: _z, ...r }) => r)
    report.notes = [
      'save_gene_timeseries_plots: three panels sharing y. Observations are lighter squares and predictions solid lines. Site colours here are stable across runs (PhosKinTime uses hash(psite) % 10, which changes between runs).',
      dense ? 'Model lines from trajectories_dense (a dense time grid); points from trajectories (the observations).' : 'Model lines join the predictions at the stored observation times (no trajectories_dense in this bundle).',
      ...(multi ? [`One row of panels per condition (${bundle.conditionIds.join(', ')}); the conditions share the kinetic parameters and are never pooled.`] : []),
      ...(prescribed.length ? [`Prescribed (model input, dashed; diamonds are the data it follows; not a fit and not in any fit metric): ${prescribed.join(', ')}.`] : []),
      ...(unfitted ? ['Model without data: every line is its simulation with the given values; there are no observations and no fit.'] : []),
      ...(unobserved.length ? [`No data in its condition: ${unobserved.join(', ')} (${showUnobserved ? 'drawn grey' : 'not drawn'}; the model is not constrained there).`] : []),
    ]
  })
</script>

{#if !t}<Loading />{:else}
  {#if unobserved.length}<label class="opt"><input type="checkbox" bind:checked={showUnobserved} data-testid="ts-unobserved" /> show states without data ({unobserved.length}, grey)</label>{/if}
  <Plot zoom="main" height={multi ? 200 * bundle.conditionIds.length : 260} grid fx={facetX} fy={multi ? { label: '', domain: bundle.conditionIds } : undefined} x={{ label: 'Time (min)' }} y={{ label: 'FC' }} color={{ legend: true }}>
    {#if multi}
      <Line data={observedLines} x="time" y="pred" z="z" fx="panel" fy="cond" stroke="series" strokeWidth={2} />
      <Line data={prescribedLines} x="time" y="pred" z="z" fx="panel" fy="cond" stroke="series" strokeWidth={2} strokeDasharray="6 4" />
      <Line data={unobservedLines} x="time" y="pred" z="z" fx="panel" fy="cond" stroke="#9aa0a6" strokeWidth={1} strokeOpacity={0.8} />
      <Dot data={obsPoints} x="time" y="obs" fx="panel" fy="cond" stroke="series" symbol="square" r={3} opacity={0.5} />
      <Dot data={prescribedPoints} x="time" y="obs" fx="panel" fy="cond" stroke="series" symbol="diamond" r={3.5} opacity={0.7} />
    {:else}
      <Line data={obsPoints} x="time" y="obs" z="z" fx="panel" stroke="series" strokeOpacity={0.35} />
      <Line data={observedLines} x="time" y="pred" z="z" fx="panel" stroke="series" strokeWidth={2} />
      <Line data={prescribedLines} x="time" y="pred" z="z" fx="panel" stroke="series" strokeWidth={2} strokeDasharray="6 4" />
      <Line data={unobservedLines} x="time" y="pred" z="z" fx="panel" stroke="#9aa0a6" strokeWidth={1} strokeOpacity={0.8} />
      <Dot data={obsPoints} x="time" y="obs" fx="panel" stroke="series" symbol="square" r={3} opacity={0.5} />
      <Dot data={prescribedPoints} x="time" y="obs" fx="panel" stroke="series" symbol="diamond" r={3.5} opacity={0.7} />
    {/if}
  </Plot>
  {#if prescribed.length || unobserved.length}<p class="legend" data-testid="ts-roles">solid: fitted · dashed: prescribed (model input){unobserved.length ? ' · grey: no data in its condition' : ''}</p>{/if}
{/if}
<style>
  .legend { font-size: 0.75rem; color: var(--pkv-ink-2); margin: 0; }
  .opt { font-size: var(--pkv-text-sm); color: var(--pkv-ink-2); display: inline-flex; gap: 6px; align-items: center; }
</style>
