<script lang="ts">
  // TFOpt for one mRNA or one TF: TFOpt's own edge weights (alpha), contributions and knockout effects, all tool
  // output (runs/tfopt_*.parquet and the run's .tfopt.zip), and "remove TF X", computed by the atlas where TFOpt's
  // estimate equals the sum of its contributions. TFOpt states no time unit in the demo: times stay as given.
  import type { Atlas } from '../data/atlas'
  import { P } from '../data/atlas'
  import { Companion } from '../data/companion'
  import AtlasPanel from '../ui/AtlasPanel.svelte'
  import Table, { type Col } from '../ui/Table.svelte'
  import KinoptPlot from '../plots/KinoptPlot.svelte'
  import RemovalPlot from '../plots/RemovalPlot.svelte'
  import { checkAdditivity, removeRegulator, ADDITIVITY_RULE } from '../compute/additivity'
  import { ATLAS_KIND } from '../compute/residuals'
  import { href } from '../route.svelte'

  let { atlas, mrna = null, tfId = null }: { atlas: Atlas; mrna?: string | null; tfId?: string | null } = $props()

  async function load() {
    const weights = mrna ? (await allWeights()).filter((w) => w.target_id === mrna) : await atlas.tfoptWeightsOfTf(tfId!)
    const contribs = mrna ? (await allContribs()).filter((c) => c.target_id === mrna) : await atlas.tfoptContributionsOfTf(tfId!)
    const keys = [...new Set([...weights.map((w) => `${w.run_id}\u0000${w.bundle}`), ...contribs.map((c) => `${c.run_id}\u0000${c.bundle}`)])].sort()
    const out = []
    for (const key of keys) {
      const [runId, bundle] = key.split('\u0000')
      const ww = weights.filter((w) => w.run_id === runId && w.bundle === bundle)
      const cc = contribs.filter((c) => c.run_id === runId && c.bundle === bundle)
      const study = ww[0]?.study_key ?? cc[0]?.study_key
      const path = `runs/${runId}/${bundle}`
      const comp = atlas.snap.has(path) ? await Companion.open(atlas.snap, path).catch(() => null) : null
      let ko: Record<string, unknown>[] = []
      let est: { target: string; time: number; value: number | null }[] = []
      let con: { target: string; regulator: string; time: number; contribution: number | null }[] = []
      let check: ReturnType<typeof checkAdditivity> | null = null
      if (comp) {
        if (comp.has('tables/knockout_effects.parquet')) ko = (await comp.table('knockout_effects')).filter((k) => (mrna ? k.mrna === mrna : k.tf === tfId))
        if (comp.has('tables/estimated.parquet') && comp.has('tables/contributions.parquet')) {
          est = (await comp.table('estimated')).map((e) => ({ target: String(e.mrna), time: Number(e.time), value: e.value as number | null }))
          con = (await comp.table('contributions')).map((c) => ({ target: String(c.mrna), regulator: String(c.tf), time: Number(c.time), contribution: c.contribution as number | null }))
          check = checkAdditivity(est, con)
        }
      }
      const targets = mrna ? [mrna] : [...new Set(cc.map((c) => c.target_id))].sort()
      out.push({
        runId,
        bundle,
        ww: ww.map((w) => ({ kind: 'model (TFOpt)', ...w })),
        cc: cc.map((c) => ({ ...c, regulator: mrna ? `${c.tf_gene ?? c.tf_id} (${c.tf_id})` : c.target_id })),
        ko: ko.map((k) => ({ kind: 'model (TFOpt)', ...k })),
        est,
        con,
        check,
        targets,
        regs: (t: string) => (mrna ? [...new Set(con.filter((c) => c.target === t).map((c) => c.regulator))].sort() : tfId ? [tfId] : []),
        minutes: cc.length > 0 && cc.every((c) => c.time_min !== null),
        timeUnit: cc[0]?.time_unit ?? null,
        prov: await atlas.provenance(['model (TFOpt)'], [study], [P.tfoptWeights, P.tfoptContributions, P.runs], [atlas.licenceLine('run', runId)]),
        cprov: comp ? await atlas.provenance(['model (TFOpt), the bundle’s own table'], [study], [path], [atlas.licenceLine('run', runId)]) : null,
        aprov: comp ? await atlas.provenance([ATLAS_KIND, 'from model (TFOpt)'], [study], [path], [atlas.licenceLine('run', runId)]) : null,
      })
    }
    return out
  }
  // every weight / contribution of every TF (a TF page asks by TF id; an mRNA page by target id)
  const allWeights = () => (atlas.snap.has(P.tfoptWeights) ? atlas.rows<import('../data/types').TfoptWeight>(P.tfoptWeights) : Promise.resolve([]))
  const allContribs = () => (atlas.snap.has(P.tfoptContributions) ? atlas.rows<import('../data/types').TfoptContribution>(P.tfoptContributions) : Promise.resolve([]))
  let picks = $state<Record<string, { target: string; reg: string }>>({})
  const cols = (rows: Record<string, unknown>[]): Col[] => Object.keys(rows[0] ?? {}).map((k) => ({ key: k, label: k, num: typeof rows[0][k] === 'number', href: k === 'tf_id' || k === 'tf' ? (r: Record<string, any>) => href('tf', r[k]) : k === 'entity_id' ? (r: Record<string, any>) => (r.entity_id ? href('protein', r.entity_id) : null) : undefined }))
</script>

{#await load()}
  <p class="muted" role="status">Reading TFOpt…</p>
{:then groups}
  {#if !groups.length}<p class="empty">No TFOpt output {mrna ? `for the mRNA ${mrna}` : `for the TF ${tfId}`} in this snapshot.</p>{/if}
  {#each groups as g (g.runId + g.bundle)}
    {@const pick = picks[g.runId] ?? { target: g.targets[0] ?? '', reg: g.regs(g.targets[0] ?? '')[0] ?? '' }}
    {@const ok = g.check?.get(pick.target)}
    {@const removed = ok?.ok && pick.reg ? removeRegulator(g.est, g.con, pick.target, pick.reg) : null}
    {#if g.ww.length}
      <AtlasPanel id={`tfopt-w-${g.runId}-${mrna ?? tfId}`} title={`TFOpt edge weights (alpha), ${g.runId}`} kinds={['model (TFOpt)']} description={`TFOpt’s own alpha per TF → mRNA edge (runs/tfopt_weights.parquet, from ${g.bundle}).`} component={Table} props={{ rows: g.ww, cols: cols(g.ww), caption: 'TFOpt edge weights' }} prov={g.prov} table />
    {/if}
    {#if g.cc.length}
      <AtlasPanel id={`tfopt-c-${g.runId}-${mrna ?? tfId}`} title={`TFOpt contributions, ${g.runId}`} kinds={['model (TFOpt)']} description={`TFOpt’s contribution of each ${mrna ? 'TF to this mRNA' : 'mRNA’s share from this TF'} (runs/tfopt_contributions.parquet). ${g.minutes ? '' : 'The bundle states no time unit: times are drawn as given, not as minutes, and are left out of every comparison in minutes.'}`} component={KinoptPlot} props={{ rows: g.cc, tool: 'TFOpt' }} prov={g.prov} />
    {/if}
    {#if g.ko.length}
      <AtlasPanel id={`tfopt-ko-${g.runId}-${mrna ?? tfId}`} title={`TFOpt knockout effects, ${g.runId}`} kinds={['model (TFOpt)']} description="TFOpt’s own knockout_effects table (tool output): fixed-parameter removal, no refitting, AUCs and peaks as TFOpt computed them." component={Table} props={{ rows: g.ko, cols: cols(g.ko), caption: 'TFOpt knockout effects' }} prov={g.cprov} table />
    {/if}
    {#if g.check}
      <div class="box">
        <h3 class="h">Remove a TF (computed by the atlas)</h3>
        <p class="lede">Offered where TFOpt’s estimate equals the sum of its contributions: {ADDITIVITY_RULE}. “Without X” = estimate − X’s contribution, every other weight as TFOpt fitted it; on the demo this reproduces TFOpt’s own knockout AUCs (unit test).</p>
        <div class="row">
          <label>mRNA <select value={pick.target} onchange={(e) => (picks = { ...picks, [g.runId]: { target: (e.target as HTMLSelectElement).value, reg: g.regs((e.target as HTMLSelectElement).value)[0] ?? '' } })}>{#each g.targets as t (t)}<option value={t}>{t}</option>{/each}</select></label>
          <label>TF <select value={pick.reg} onchange={(e) => (picks = { ...picks, [g.runId]: { ...pick, reg: (e.target as HTMLSelectElement).value } })}>{#each g.regs(pick.target) as k (k)}<option value={k}>{k}</option>{/each}</select></label>
        </div>
        {#if !ok}
          <p class="empty">TFOpt’s bundle has no estimate for {pick.target}; not offered.</p>
        {:else if !ok.ok}
          <p class="empty" data-testid="not-additive">Not offered for {pick.target}: {ok.reason}.</p>
        {:else if !removed}
          <p class="empty">{pick.reg} has no contribution at every time of {pick.target}; not offered.</p>
        {:else}
          {#key pick.target + pick.reg}
            <AtlasPanel id={`tfopt-rm-${g.runId}-${pick.target}-${pick.reg}`} title={`${pick.target} without ${pick.reg} (computed by the atlas)`} kinds={['model (TFOpt)', ATLAS_KIND]} description={`TFOpt’s estimate of ${pick.target} (model) and the same estimate minus ${pick.reg}’s contribution (computed by the atlas).`} method={`without ${pick.reg} = TFOpt estimate − ${pick.reg}’s contribution at each of TFOpt’s times; offered because ${ADDITIVITY_RULE} holds for this mRNA. Assumes the other contributions do not change (no refit).`} component={RemovalPlot} props={{ rows: removed, tool: 'TFOpt', run: g.runId, minutes: g.minutes, timeUnit: g.timeUnit }} prov={g.aprov} />
          {/key}
        {/if}
      </div>
    {/if}
  {/each}
{:catch e}
  <div class="alert" role="alert">{(e as Error).message}</div>
{/await}

<style>
  .h { margin: 0 0 4px; font-size: var(--pkv-text-md); }
  .row { display: flex; gap: var(--pkv-space-3); flex-wrap: wrap; margin: 0 0 8px; }
</style>
