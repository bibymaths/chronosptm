<script lang="ts">
  // Each fitting run's predictions for an entity (runs/trajectories.parquet, kind "model (<run>)"), one card per run,
  // linked to the run's page.
  import type { Atlas } from '../data/atlas'
  import { P } from '../data/atlas'
  import AtlasPanel from '../ui/AtlasPanel.svelte'
  import ModelPlot from '../plots/ModelPlot.svelte'
  import { LAYER_KIND } from '../compute/residuals'
  import { href } from '../route.svelte'

  let { atlas, entityId, kinds = null }: { atlas: Atlas; entityId: string; kinds?: string[] | null } = $props()
  async function load() {
    const rows = (await atlas.trajectories(entityId)).filter((t) => !kinds || kinds.includes(LAYER_KIND[t.layer ?? ''] ?? ''))
    const runs = [...new Set(rows.map((r) => r.run_id))].sort()
    return Promise.all(
      runs.map(async (run) => {
        const rr = rows.filter((r) => r.run_id === run)
        return { run, rows: rr, prov: await atlas.provenance([`model (${run})`], [rr[0].study_key], [P.trajectories, P.runs], [atlas.licenceLine('run', run)]) }
      }),
    )
  }
</script>

{#await load()}
  <p class="muted" role="status">Reading model runs…</p>
{:then runs}
  {#if !runs.length}<p class="empty">No registered run predicts {entityId} (runs/trajectories.parquet has no row for it).</p>{/if}
  <div class="grid2">
    {#each runs as r (r.run)}
      <div>
        <AtlasPanel id={`model-${r.run}-${entityId}`} title={`Model (${r.run})`} kinds={[`model (${r.run})`]} description={`The run’s predictions (value_pred) for ${entityId} as stored in runs/trajectories.parquet, in the run’s own unit. The run’s page has the viewer’s panels.`} component={ModelPlot} props={{ rows: r.rows }} prov={r.prov} />
        <p class="lede">Run page: <a href={href('run', r.run)}>{r.run}</a></p>
      </div>
    {/each}
  </div>
{:catch e}
  <div class="alert" role="alert">{(e as Error).message}</div>
{/await}
