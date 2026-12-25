<script lang="ts">
  import type { Atlas } from '../lib/data/atlas'
  import { parseSiteId } from '../lib/data/atlas'
  import { href } from '../lib/route.svelte'
  import MeasuredSection from '../lib/sections/MeasuredSection.svelte'
  import RegulatorsTable from '../lib/sections/RegulatorsTable.svelte'
  import KinoptSection from '../lib/sections/KinoptSection.svelte'
  import ModelSection from '../lib/sections/ModelSection.svelte'
  import MissesSection from '../lib/sections/MissesSection.svelte'
  import SimilarSection from '../lib/sections/SimilarSection.svelte'

  let { atlas, id }: { atlas: Atlas; id: string } = $props()
  const parts = $derived(parseSiteId(id))
  async function load() {
    const [ents, runs, nodes] = await Promise.all([atlas.entity(id), atlas.runs(), atlas.nodes().catch(() => [])])
    const traj = await atlas.trajectories(id)
    const fitted = runs.runs.filter((r) => traj.some((t) => t.run_id === r.run_id))
    return { ent: ents.find((e) => e.entity_kind === 'ptm_site') ?? ents[0], fitted, inNetwork: nodes.some((n) => n.id === id) }
  }
</script>

{#await load()}
  <p class="muted" role="status">Reading {id}…</p>
{:then d}
  <nav class="crumbs" aria-label="Breadcrumb"><a href="#/">Home</a> › {#if d.ent?.protein}<a href={href('protein', d.ent.protein)}>{d.ent.gene ?? d.ent.protein}</a> › {/if}site</nav>
  <header class="page-head">
    <h1>{d.ent?.gene ? `${d.ent.gene} ` : ''}{parts ? `${parts.residue}${parts.position} ${parts.ptm}` : id}</h1>
    <span class="sub"><code>{id}</code>{#if d.ent?.uniprot_id} · UniProt <a href={href('protein', d.ent.uniprot_id)}>{d.ent.uniprot_id}</a>{/if}{#if d.inNetwork} · <a href={href('network', id)}>network</a>{/if}</span>
  </header>
  {#if !d.ent}
    <p class="empty">{id} is not an entity of this snapshot’s public export.</p>
  {:else}
    <section class="block" aria-labelledby="h-meas"><h2 id="h-meas">Measured and derived</h2><MeasuredSection {atlas} entityId={id} kinds={['ptm_site']} /></section>
    <section class="block" aria-labelledby="h-reg"><h2 id="h-reg">Regulators</h2><RegulatorsTable {atlas} ids={[id]} /></section>
    <section class="block" aria-labelledby="h-kin"><h2 id="h-kin">KinOpt</h2><KinoptSection {atlas} siteId={id} /></section>
    <section class="block" aria-labelledby="h-mod"><h2 id="h-mod">Fitting runs</h2><ModelSection {atlas} entityId={id} kinds={['ptm_site']} /></section>
    <section class="block" aria-labelledby="h-miss">
      <h2 id="h-miss">What the model misses (computed by the atlas)</h2>
      {#if d.fitted.length}<MissesSection {atlas} runs={d.fitted} entityId={id} />{:else}<p class="empty">No run predicts this site.</p>{/if}
    </section>
    <section class="block" aria-labelledby="h-sim"><h2 id="h-sim">Similar curves</h2><SimilarSection {atlas} entityId={id} /></section>
  {/if}
{:catch e}
  <div class="alert" role="alert">{(e as Error).message}</div>
{/await}
