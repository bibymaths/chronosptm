<script lang="ts">
  // COMPUTED BY THE ATLAS — what the model misses: residuals measured − model at the measured times, the worst-fit
  // entities by RMSE, the sign of the residual over time, and per-layer summaries (compute/residuals.ts).
  import type { Atlas } from '../data/atlas'
  import { P } from '../data/atlas'
  import type { RunEntry } from '../data/types'
  import AtlasPanel from '../ui/AtlasPanel.svelte'
  import Table, { type Col } from '../ui/Table.svelte'
  import ResidualPlot from '../plots/ResidualPlot.svelte'
  import { residuals, entityFits, layerFits, signPatterns, RESIDUAL_METHOD, ATLAS_KIND } from '../compute/residuals'
  import { href } from '../route.svelte'

  let { atlas, runs, entityId = null }: { atlas: Atlas; runs: RunEntry[]; entityId?: string | null } = $props()
  async function load() {
    const sets = []
    for (const run of runs) {
      const traj = entityId ? (await atlas.trajectories(entityId)).filter((t) => t.run_id === run.run_id) : await atlas.trajectoriesOfRun(run.run_id)
      const meas = entityId ? await atlas.measurements(entityId) : await atlas.measurementsOfStudy(run.study_key)
      sets.push(residuals(run.run_id, run.study_key, meas, traj))
    }
    const points = sets.flatMap((s) => s.points)
    const st = runs.length ? await atlas.study(runs[0].study_key) : undefined
    const method = [RESIDUAL_METHOD, ...new Set(sets.flatMap((s) => s.scales.map((x) => `Scale: ${x}`))), ...new Set(sets.flatMap((s) => s.assumptions.map((x) => `Assumption: ${x}`)))].join(' ')
    const left = sets.flatMap((s) => s.leftOut.map((l) => ({ run_id: s.run_id, ...l })))
    return {
      points,
      method,
      left,
      valueType: st?.value_type ?? null,
      worst: entityFits(points),
      signs: signPatterns(points).map((s) => ({ ...s, times: s.times.join(', ') })),
      layers: layerFits(points),
      prov: await atlas.provenance([ATLAS_KIND, ...runs.map((r) => `from model (${r.run_id})`), ...[...new Set(runs.map((r) => r.study_key))].map((s) => `and measured, ${s}`)], runs.map((r) => r.study_key), [P.measurements, P.trajectories, P.runs], runs.map((r) => atlas.licenceLine('run', r.run_id))),
    }
  }
  const sum = (k: string, label: string): Col => ({ key: k, label, num: true, digits: 5 })
  const site = (r: Record<string, any>) => (r.entity_kind === 'ptm_site' ? href('site', r.entity_id) : href('protein', r.entity_id))
  const worstCols: Col[] = [{ key: 'run_id', label: 'run', href: (r) => href('run', r.run_id) }, { key: 'entity_id', label: 'entity', href: site }, { key: 'entity_kind', label: 'entity kind' }, { key: 'condition', label: 'condition' }, { key: 'n', label: 'n', num: true }, sum('rmse', 'RMSE'), sum('bias', 'bias (mean residual)'), sum('maxAbs', 'max |residual|')]
  const signCols: Col[] = [{ key: 'run_id', label: 'run', href: (r) => href('run', r.run_id) }, { key: 'entity_id', label: 'entity', href: site }, { key: 'condition', label: 'condition' }, { key: 'times', label: 'measured times (min)' }, { key: 'pattern', label: 'sign per time' }, { key: 'runs', label: 'runs of one sign', num: true }, { key: 'longest', label: 'longest run', num: true }]
  const layerCols: Col[] = [{ key: 'run_id', label: 'run', href: (r) => href('run', r.run_id) }, { key: 'layer', label: 'layer' }, { key: 'n', label: 'n', num: true }, sum('rmse', 'RMSE'), sum('bias', 'bias (mean residual)'), sum('maxAbs', 'max |residual|')]
  const leftCols: Col[] = [{ key: 'run_id', label: 'run' }, { key: 'reason', label: 'measured value not compared because' }, { key: 'count', label: 'count', num: true }]
</script>

{#await load()}
  <p class="muted" role="status">Computing residuals…</p>
{:then d}
  {#if !d.points.length}
    <p class="empty">Nothing to compare: no measured value of {entityId ?? 'this study'} has a fitted model value at the same time{d.left.length ? ` (${d.left.map((l) => `${l.count}: ${l.reason}`).join('; ')})` : ''}.</p>
  {:else}
    <AtlasPanel id={`resid-${entityId ?? runs.map((r) => r.run_id).join('-')}`} title="Residuals: measured − model (computed by the atlas)" kinds={[ATLAS_KIND]} description="One point per measured replicate and time where the run has a fitted value at that time; above zero the model is below the data." method={d.method} component={ResidualPlot} props={{ points: d.points, valueType: d.valueType }} prov={d.prov} />
    <div class="grid2">
      <AtlasPanel id={`worst-${entityId ?? 'all'}`} title="Worst-fit entities by RMSE (computed by the atlas)" kinds={[ATLAS_KIND]} description="Per entity and condition: n residuals, RMSE = √(mean residual²), bias = mean residual, max |residual|; largest RMSE first." method={d.method} component={Table} props={{ rows: d.worst, cols: worstCols, caption: 'Worst-fit entities' }} prov={d.prov} table />
      <AtlasPanel id={`layers-${entityId ?? 'all'}`} title="Per layer (computed by the atlas)" kinds={[ATLAS_KIND]} description="The same summaries per PhosKinTime layer (phospho, protein, rna)." method={d.method} component={Table} props={{ rows: d.layers, cols: layerCols, caption: 'Per-layer residual summaries' }} prov={d.prov} table />
    </div>
    <AtlasPanel id={`signs-${entityId ?? 'all'}`} title="Residual sign over time (computed by the atlas)" kinds={[ATLAS_KIND]} description="At each measured time, the sign of the mean residual over its replicates (+: model below the data, −: above, 0: equal). A run is a stretch of consecutive times with one sign; a long run means the model misses the data on one side for that long. No test statistic is computed." method={d.method} component={Table} props={{ rows: d.signs, cols: signCols, caption: 'Residual sign patterns' }} prov={d.prov} table />
  {/if}
  {#if d.left.length}
    <AtlasPanel id={`left-${entityId ?? 'all'}`} title="Measured values not compared" kinds={[ATLAS_KIND]} description="Every measured value left out of the residuals, counted by reason. Nothing is filled in." component={Table} props={{ rows: d.left, cols: leftCols, caption: 'Measured values not compared' }} prov={d.prov} table />
  {/if}
{:catch e}
  <div class="alert" role="alert">{(e as Error).message}</div>
{/await}
