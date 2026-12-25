<script lang="ts">
  // The measured time course of an entity in every study that holds it (export measurements, kind "measured"), and
  // beside it ptmcurve's curve for the same entity and study (derived/curves.parquet, kind "derived (ptmcurve)").
  import type { Atlas } from '../data/atlas'
  import { P } from '../data/atlas'
  import AtlasPanel from '../ui/AtlasPanel.svelte'
  import MeasuredPlot from '../plots/MeasuredPlot.svelte'
  import DerivedPlot from '../plots/DerivedPlot.svelte'
  import { href } from '../route.svelte'

  let { atlas, entityId, kinds = null, label = null }: { atlas: Atlas; entityId: string; kinds?: string[] | null; label?: string | null } = $props()

  async function load() {
    const [meas, curves, studies, ds] = await Promise.all([atlas.measurements(entityId), atlas.curves(entityId).catch(() => []), atlas.studies(), atlas.derivedSources()])
    const rows = meas.filter((m) => !kinds || kinds.includes(m.entity_kind))
    const groups = [...new Set(rows.map((m) => `${m.study_key}\u0000${m.entity_kind}`))].sort()
    const out = []
    for (const g of groups) {
      const [study, kind] = g.split('\u0000')
      const st = studies.find((s) => s.study_key === study)
      const mrows = rows.filter((m) => m.study_key === study && m.entity_kind === kind)
      const crows = kind === 'ptm_site' || kinds === null ? curves.filter((c) => c.study_key === study) : []
      const srcKeys = [...new Set(crows.map((c) => c.source_key))]
      out.push({
        study,
        kind,
        units: st?.units ?? null,
        mrows,
        crows,
        srcKeys,
        valueType: st?.value_type ?? null,
        mprov: await atlas.provenance([`measured, ${study}`], [study], [P.measurements, P.studies]),
        cprov: crows.length ? await atlas.provenance(['derived (ptmcurve)'], [study], [P.curves, P.derivedSources]) : null,
        figures: ds.sources.filter((s) => srcKeys.includes(s.key) && s.figure).map((s) => s.figure as string),
      })
    }
    return out
  }
  const p = load()
</script>

{#await p}
  <p class="muted" role="status">Reading measured values…</p>
{:then groups}
  {#if !groups.length}
    <p class="empty">No measured value of {label ?? entityId} in this snapshot’s public export.</p>
  {/if}
  {#each groups as g (g.study + g.kind)}
    <div class="grid2">
      <AtlasPanel
        id={`measured-${g.study}-${g.kind}-${entityId}`}
        title={`Measured, ${g.study} (${g.kind})`}
        kinds={[`measured, ${g.study}`]}
        description={`Every replicate as its own points, as the public export stores it (export/measurements.parquet); value type ${g.valueType ?? 'not stated'}, study units “${g.units ?? 'not stated'}”. Nothing averaged or filled in.`}
        component={MeasuredPlot}
        props={{ rows: g.mrows, study: g.study, units: g.units }}
        prov={g.mprov}
      />
      {#if g.crows.length}
        <AtlasPanel
          id={`derived-${g.study}-${entityId}`}
          title={`Derived (ptmcurve), ${g.study}`}
          kinds={['derived (ptmcurve)']}
          description={`ptmcurve’s posterior mean and ± 1 sd as it wrote them (derived/curves.parquet, source ${g.srcKeys.join(', ')}). The curve is ptmcurve’s, not a fit of the atlas.`}
          component={DerivedPlot}
          props={{ rows: g.crows, source: g.srcKeys.join(', '), valueType: g.valueType }}
          prov={g.cprov}
        />
      {:else if g.kind === 'ptm_site'}
        <p class="empty">ptmcurve wrote no curve for this site in {g.study} (derived/curves.parquet has no row for it).</p>
      {/if}
    </div>
    {#if g.srcKeys.length}
      <p class="lede">ptmcurve source{g.srcKeys.length > 1 ? 's' : ''}: {#each g.srcKeys as k, i}{i ? ', ' : ''}<a href={href('source', k)}>{k}</a>{/each} (length-scale control and its own figure page).</p>
    {/if}
  {/each}
{:catch e}
  <div class="alert" role="alert">{(e as Error).message}</div>
{/await}
