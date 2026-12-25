<script lang="ts">
  // Rival mechanisms fitted to one study: each run's model trajectories over the same measured points (per entity),
  // each run's own metrics table side by side (tool output), and the atlas's fit summaries on the measured values
  // every run predicts (n, RSS, RMSE, AIC, BIC under a stated assumption; computed by the atlas).
  import type { Atlas } from '../data/atlas'
  import { P } from '../data/atlas'
  import type { RunEntry } from '../data/types'
  import { Companion } from '../data/companion'
  import AtlasPanel from '../ui/AtlasPanel.svelte'
  import Table, { type Col } from '../ui/Table.svelte'
  import OverlayPlot from '../plots/OverlayPlot.svelte'
  import { residuals, baselinesOf, sharedPoints, fitSummaries, fittedTrajectories, AIC_METHOD, RESIDUAL_METHOD, NOT_RANKED, ATLAS_KIND } from '../compute/residuals'
  import { fittedParameterCount, K_RULE } from '../compute/params'
  import { href } from '../route.svelte'

  let { atlas, runs }: { atlas: Atlas; runs: RunEntry[] } = $props()

  async function bundleOf(r: RunEntry): Promise<Companion | null> {
    if (!r.bundle.embedded || !r.bundle.path || !atlas.snap.has(r.bundle.path)) return null
    return Companion.open(atlas.snap, r.bundle.path)
  }

  async function load() {
    const study = runs[0].study_key
    const st = await atlas.study(study)
    const meas = await atlas.measurementsOfStudy(study)
    const perRun = await Promise.all(
      runs.map(async (r) => {
        const traj = await atlas.trajectoriesOfRun(r.run_id)
        const b = await bundleOf(r).catch(() => null)
        const params = b && b.has('tables/parameters.parquet') ? await b.table('parameters') : null
        const metrics = b && b.has('tables/metrics.parquet') ? await b.table('metrics') : null
        const k = params ? fittedParameterCount(params) : null
        return { run: r, traj, k, metrics, set: residuals(r.run_id, study, meas, traj, baselinesOf(r, st?.baseline_time ?? null)), bundleFile: b ? r.bundle.path : null }
      }),
    )
    const shared = sharedPoints(perRun.map((p) => p.set))
    const fits = fitSummaries(shared.sets, Object.fromEntries(perRun.map((p) => [p.run.run_id, p.k?.k ?? null]))).map((f) => {
      const p = perRun.find((x) => x.run.run_id === f.run_id)!
      return { ...f, kind: ATLAS_KIND, mechanism: p.run.card?.bundle?.model?.model_id ?? p.run.mechanism?.file ?? null, k_rows: p.k ? `${p.k.k} of ${p.k.total} (sample ${p.k.sample})` : null }
    })
    // entities with measured values that at least one run predicts
    const ents = [...new Set(perRun.flatMap((p) => p.set.points.map((x) => `${x.entity_id}\u0000${x.entity_kind}\u0000${x.layer}`)))].sort()
    const overlays = ents.map((e) => {
      const [id, kind, layer] = e.split('\u0000')
      return {
        id,
        kind,
        measured: meas.filter((m) => m.entity_id === id && m.entity_kind === kind),
        model: perRun.flatMap((p) => fittedTrajectories(p.traj).filter((t) => t.entity_id === id && t.layer === layer)),
      }
    })
    const files = [P.measurements, P.trajectories, P.runs, ...perRun.map((p) => p.bundleFile).filter((x): x is string => !!x)]
    const lic = runs.map((r) => atlas.licenceLine('run', r.run_id))
    return {
      study,
      perRun,
      shared,
      fits,
      overlays,
      method: [RESIDUAL_METHOD, AIC_METHOD, K_RULE, ...new Set(shared.sets.flatMap((s) => [...s.scales.map((x) => `Scale: ${x}`), ...s.assumptions.map((x) => `Assumption: ${x}`)]))].join(' '),
      prov: await atlas.provenance([ATLAS_KIND, ...runs.map((r) => `from model (${r.run_id})`), `and measured, ${study}`], [study], files, lic),
      mprov: await atlas.provenance(runs.map((r) => `model (${r.run_id})`).concat(`measured, ${study}`), [study], [P.measurements, P.trajectories, P.runs], lic),
      tprov: await Promise.all(perRun.map((p) => atlas.provenance([`model (${p.run.run_id}), the bundle’s own metrics table`], [study], p.bundleFile ? [p.bundleFile] : [P.runs], [atlas.licenceLine('run', p.run.run_id)]))),
    }
  }
  const n = (k: string, l: string, d = 6): Col => ({ key: k, label: l, num: true, digits: d })
  const fitCols: Col[] = [{ key: 'kind', label: 'kind' }, { key: 'run_id', label: 'run', href: (r) => href('run', r.run_id) }, { key: 'mechanism', label: 'mechanism' }, n('n', 'n'), n('rss', 'RSS'), n('rmse', 'RMSE'), { key: 'k_rows', label: 'k (fitted parameters)' }, n('aic', 'AIC'), n('bic', 'BIC'), n('dAic', 'ΔAIC'), n('dBic', 'ΔBIC'), { key: 'note', label: 'note' }]
  const metricCols = (rows: Record<string, unknown>[]): Col[] => [{ key: 'kind', label: 'kind' }, ...Object.keys(rows[0] ?? {}).filter((k) => k !== 'kind').map((k) => ({ key: k, label: k, num: typeof rows[0][k] === 'number' }))]
</script>

{#await load()}
  <p class="muted" role="status">Comparing runs…</p>
{:then d}
  <p class="lede">{runs.length} run{runs.length === 1 ? '' : 's'} fitted to <a href={href('study', d.study)}>{d.study}</a>: {#each runs as r, i}{i ? ', ' : ''}<a href={href('run', r.run_id)}>{r.run_id}</a>{/each}. Compared on the {d.shared.shared} measured value{d.shared.shared === 1 ? '' : 's'} every run predicts at the same time{d.shared.dropped.some((x) => x) ? ` (left out because not every run predicts them: ${d.shared.dropped.map((x, i) => `${runs[i].run_id} ${x}`).join(', ')})` : ''}.</p>
  <AtlasPanel id={`fits-${runs.map((r) => r.run_id).join('-')}`} title="Fit summaries (computed by the atlas)" kinds={[ATLAS_KIND]} description={`Residual summaries and information criteria on the same measured values for every run. ΔAIC and ΔBIC are relative to the lowest run: ${NOT_RANKED}.`} method={d.method} component={Table} props={{ rows: d.fits, cols: fitCols, caption: 'Fit summaries of rival runs' }} prov={d.prov} table notes={[`ΔAIC/ΔBIC: ${NOT_RANKED}.`]} />
  <h3 class="sub">Each run’s own metrics (tool output, side by side)</h3>
  <div class="side-by-side">
    {#each d.perRun as p, i (p.run.run_id)}
      {#if p.metrics}
        <AtlasPanel id={`metrics-${p.run.run_id}`} title={`Metrics of ${p.run.run_id}`} kinds={[`model (${p.run.run_id})`]} description="The bundle’s own metrics table (tables/metrics.parquet), as PhosKinTime wrote it: its residuals are against the bundle’s observed values, not the export’s." component={Table} props={{ rows: p.metrics.map((r) => ({ kind: `model (${p.run.run_id})`, ...r })), cols: metricCols(p.metrics), caption: `Metrics of ${p.run.run_id}` }} prov={d.tprov[i]} table />
      {:else}
        <p class="empty">{p.run.run_id}: the bundle is not in this snapshot (or has no metrics table), so its metrics cannot be shown here.</p>
      {/if}
    {/each}
  </div>
  <h3 class="sub">Model trajectories over the same measured points</h3>
  <div class="grid2">
    {#each d.overlays as o (o.id + o.kind)}
      <AtlasPanel id={`overlay-${o.id}-${o.kind}`} title={`${o.id} (${o.kind})`} kinds={[`measured, ${d.study}`, ...new Set(o.model.map((m) => `model (${m.run_id})`)), 'model on the measured scale: computed by the atlas']} description="The study’s measured replicates (points) and each run’s fitted trajectory (lines) for this entity; a model in fold change is drawn as log2(value_pred) on the measured log2 axis (computed by the atlas)." component={OverlayPlot} props={{ measured: o.measured, model: o.model, study: d.study }} prov={d.mprov} />
    {/each}
  </div>
{:catch e}
  <div class="alert" role="alert">{(e as Error).message}</div>
{/await}

<style>
  .sub { font-size: 1rem; margin: var(--pkv-space-3) 0 var(--pkv-space-2); }
</style>
