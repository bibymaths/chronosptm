<script lang="ts">
  // KinOpt for one site or one kinase: its contributions (runs/kinopt_contributions.parquet, model (KinOpt)), KinOpt's
  // own knockouts table (tool output from the run's .kinopt.zip), and "remove kinase X", computed by the atlas where
  // KinOpt's estimate equals the sum of its contributions (compute/additivity.ts).
  import type { Atlas } from '../data/atlas'
  import { P } from '../data/atlas'
  import type { Contribution, RunEntry } from '../data/types'
  import { Companion } from '../data/companion'
  import AtlasPanel from '../ui/AtlasPanel.svelte'
  import Table, { type Col } from '../ui/Table.svelte'
  import KinoptPlot from '../plots/KinoptPlot.svelte'
  import RemovalPlot from '../plots/RemovalPlot.svelte'
  import { checkAdditivity, removeRegulator, ADDITIVITY_RULE } from '../compute/additivity'
  import { ATLAS_KIND } from '../compute/residuals'
  import { href } from '../route.svelte'

  let { atlas, siteId = null, kinaseId = null }: { atlas: Atlas; siteId?: string | null; kinaseId?: string | null } = $props()

  async function load() {
    const rows: Contribution[] = siteId ? await atlas.contributions(siteId) : await atlas.contributionsOfKinase(kinaseId!)
    const runs = (await atlas.runs()).runs
    const byRun = [...new Set(rows.map((r) => `${r.run_id}\u0000${r.bundle}`))].sort()
    const out = []
    for (const key of byRun) {
      const [runId, bundle] = key.split('\u0000')
      const run = runs.find((r) => r.run_id === runId) as RunEntry | undefined
      const rr = rows.filter((r) => r.run_id === runId && r.bundle === bundle)
      const path = `runs/${runId}/${bundle}`
      const comp = atlas.snap.has(path) ? await Companion.open(atlas.snap, path).catch(() => null) : null
      let knock: Record<string, unknown>[] = []
      let check: ReturnType<typeof checkAdditivity> | null = null
      let est: { target: string; time: number; value: number | null }[] = []
      let con: { target: string; regulator: string; time: number; contribution: number | null }[] = []
      if (comp) {
        if (comp.has('tables/knockouts.parquet')) knock = (await comp.table('knockouts')).filter((k) => (siteId ? k.site_id === siteId : k.kinase_id === kinaseId))
        if (comp.has('tables/estimated.parquet') && comp.has('tables/contributions.parquet')) {
          est = (await comp.table('estimated')).map((e) => ({ target: String(e.site_id), time: Number(e.time), value: e.value as number | null }))
          con = (await comp.table('contributions')).map((c) => ({ target: String(c.site_id), regulator: String(c.kinase_id), time: Number(c.time), contribution: c.contribution as number | null }))
          check = checkAdditivity(est, con)
        }
      }
      const targets = siteId ? [rr[0].site_id ?? siteId] : [...new Set(rr.map((r) => r.site_id ?? ''))].filter(Boolean).sort()
      const regs = (t: string) => [...new Set(con.filter((c) => c.target === t).map((c) => c.regulator))].sort()
      const minutes = rr.every((r) => r.time_min !== null)
      out.push({
        runId,
        bundle,
        run,
        rows: rr.map((r) => ({ ...r, regulator: siteId ? `${r.kinase_gene ?? r.kinase_id} (${r.kinase_id})` : `${r.site_id ?? r.entity_id}` })),
        knock,
        check,
        est,
        con,
        targets,
        regs,
        minutes,
        timeUnit: rr[0]?.time_unit ?? null,
        prov: await atlas.provenance(['model (KinOpt)'], [rr[0].study_key], [P.contributions, P.runs], [atlas.licenceLine('run', runId)]),
        cprov: comp ? await atlas.provenance(['model (KinOpt), the bundle’s own table'], [rr[0].study_key], [path], [atlas.licenceLine('run', runId)]) : null,
        aprov: comp ? await atlas.provenance([ATLAS_KIND, 'from model (KinOpt)'], [rr[0].study_key], [path], [atlas.licenceLine('run', runId)]) : null,
      })
    }
    return out
  }
  let picks = $state<Record<string, { target: string; reg: string }>>({})
  const knockCols = (rows: Record<string, unknown>[]): Col[] => [{ key: 'kind', label: 'kind' }, ...Object.keys(rows[0] ?? {}).filter((k) => k !== 'kind').map((k) => ({ key: k, label: k, num: typeof rows[0][k] === 'number', href: k === 'site_id' ? (r: Record<string, any>) => href('site', r.site_id) : k === 'kinase_id' ? (r: Record<string, any>) => href('kinase', r.kinase_id) : undefined }))]
</script>

{#await load()}
  <p class="muted" role="status">Reading KinOpt…</p>
{:then groups}
  {#if !groups.length}<p class="empty">No KinOpt contribution {siteId ? `to ${siteId}` : `of ${kinaseId}`} in this snapshot (runs/kinopt_contributions.parquet).</p>{/if}
  {#each groups as g (g.runId + g.bundle)}
    {@const pick = picks[g.runId] ?? { target: g.targets[0] ?? '', reg: g.regs(g.targets[0] ?? '')[0] ?? '' }}
    {@const ok = g.check?.get(pick.target)}
    {@const removed = ok?.ok && pick.reg ? removeRegulator(g.est, g.con, pick.target, pick.reg) : null}
    <AtlasPanel id={`kinopt-${g.runId}-${siteId ?? kinaseId}`} title={`KinOpt contributions, ${g.runId}`} kinds={['model (KinOpt)']} description={`KinOpt’s contribution of each ${siteId ? 'kinase to this site' : 'site’s share from this kinase'} as KinOpt wrote it (${g.bundle}); unit not stated by the snapshot.`} component={KinoptPlot} props={{ rows: g.rows, tool: 'KinOpt' }} prov={g.prov} />
    {#if g.knock.length}
      <AtlasPanel id={`kinopt-ko-${g.runId}-${siteId ?? kinaseId}`} title={`KinOpt’s own knockouts, ${g.runId}`} kinds={['model (KinOpt)']} description="KinOpt’s knockouts table (tables/knockouts.parquet of the .kinopt.zip), tool output: KinOpt removes the kinase and renormalises the remaining weights (renormalize_alpha), so it is not the same as the atlas’s removal below." component={Table} props={{ rows: g.knock.map((k) => ({ kind: 'model (KinOpt)', ...k })), cols: knockCols(g.knock.map((k) => ({ kind: '', ...k }))), caption: 'KinOpt knockouts' }} prov={g.cprov} table />
    {/if}
    {#if g.check}
      <div class="box">
        <h3 class="h">Remove a kinase (computed by the atlas)</h3>
        <p class="lede">Offered where KinOpt’s estimate equals the sum of its contributions: {ADDITIVITY_RULE}. Then “without X” = estimate − X’s contribution, every other weight held as KinOpt fitted it (no renormalisation, no refit; KinOpt’s own knockouts above renormalise).</p>
        <div class="row">
          <label>Site <select value={pick.target} onchange={(e) => (picks = { ...picks, [g.runId]: { target: (e.target as HTMLSelectElement).value, reg: g.regs((e.target as HTMLSelectElement).value)[0] ?? '' } })}>{#each g.targets as t (t)}<option value={t}>{t}</option>{/each}</select></label>
          <label>Kinase <select value={pick.reg} onchange={(e) => (picks = { ...picks, [g.runId]: { ...pick, reg: (e.target as HTMLSelectElement).value } })}>{#each g.regs(pick.target) as k (k)}<option value={k}>{k}</option>{/each}</select></label>
        </div>
        {#if !ok}
          <p class="empty">KinOpt’s bundle has no estimate for {pick.target}, so the removal is not offered.</p>
        {:else if !ok.ok}
          <p class="empty" data-testid="not-additive">Not offered for {pick.target}: {ok.reason}.</p>
        {:else if !removed}
          <p class="empty">{pick.reg} has no contribution at every time of {pick.target}; not offered.</p>
        {:else}
          {#key pick.target + pick.reg}
            <AtlasPanel id={`kinopt-rm-${g.runId}-${pick.target}-${pick.reg}`} title={`${pick.target} without ${pick.reg} (computed by the atlas)`} kinds={['model (KinOpt)', ATLAS_KIND]} description={`KinOpt’s estimate of ${pick.target} (model) and the same estimate minus ${pick.reg}’s contribution (computed by the atlas). Largest |estimate − Σ contributions| over this site’s times: ${ok.maxAbs?.toExponential(2)}.`} method={`without ${pick.reg} = KinOpt estimate − ${pick.reg}’s contribution at each of KinOpt’s times; offered because ${ADDITIVITY_RULE} holds for this site. Assumes the other contributions do not change when ${pick.reg} is removed (no refit).`} component={RemovalPlot} props={{ rows: removed, tool: 'KinOpt', run: g.runId, minutes: g.minutes, timeUnit: g.timeUnit }} prov={g.aprov} />
          {/key}
        {/if}
      </div>
    {:else}
      <p class="empty">{g.bundle} is not in this snapshot (or has no estimated and contributions tables): the removal of a kinase cannot be checked, so it is not offered.</p>
    {/if}
    {#if g.run}<p class="lede">Run page: <a href={href('run', g.runId)}>{g.runId}</a></p>{/if}
  {/each}
{:catch e}
  <div class="alert" role="alert">{(e as Error).message}</div>
{/await}

<style>
  .h { margin: 0 0 4px; font-size: var(--pkv-text-md); }
  .row { display: flex; gap: var(--pkv-space-3); flex-wrap: wrap; margin: 0 0 8px; }
</style>
