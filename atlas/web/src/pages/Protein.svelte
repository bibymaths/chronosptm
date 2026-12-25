<script lang="ts">
  import type { Atlas } from '../lib/data/atlas'
  import { href } from '../lib/route.svelte'
  import MeasuredSection from '../lib/sections/MeasuredSection.svelte'
  import RegulatorsTable from '../lib/sections/RegulatorsTable.svelte'
  import ModelSection from '../lib/sections/ModelSection.svelte'
  import TfoptSection from '../lib/sections/TfoptSection.svelte'
  import SimilarSection from '../lib/sections/SimilarSection.svelte'

  let { atlas, acc }: { atlas: Atlas; acc: string } = $props()
  async function load() {
    const [ents, nodes, edges, contribs] = await Promise.all([atlas.entities(), atlas.nodes().catch(() => []), atlas.edges().catch(() => []), atlas.contributionsOfKinase(acc).catch(() => [])])
    const mine = ents.filter((e) => e.protein === acc || e.uniprot_id === acc || e.entity_id === acc)
    const sites = mine.filter((e) => e.entity_kind === 'ptm_site')
    const kinds = [...new Set(mine.filter((e) => e.entity_id === acc).map((e) => e.entity_kind))]
    const out = edges.filter((e) => e.source_id === acc)
    return {
      gene: mine.find((e) => e.gene)?.gene ?? nodes.find((n) => n.id === acc)?.gene ?? null,
      sites,
      kinds,
      isKinase: out.some((e) => e.edge_type === 'enzyme->site') || contribs.length > 0,
      isTf: out.some((e) => e.edge_type === 'tf->gene') || (await atlas.tfoptWeightsOfTf(acc).catch(() => [])).length > 0,
      inNetwork: nodes.some((n) => n.id === acc),
      known: mine.length > 0 || nodes.some((n) => n.id === acc),
    }
  }
</script>

{#await load()}
  <p class="muted" role="status">Reading {acc}…</p>
{:then d}
  <nav class="crumbs" aria-label="Breadcrumb"><a href="#/">Home</a> › protein</nav>
  <header class="page-head">
    <h1>{d.gene ?? acc}</h1>
    <span class="sub">UniProt <code>{acc}</code>{#if d.isKinase} · <a href={href('kinase', acc)}>as a kinase</a>{/if}{#if d.isTf} · <a href={href('tf', acc)}>as a TF</a>{/if}{#if d.inNetwork} · <a href={href('network', acc)}>network</a>{/if}</span>
  </header>
  {#if !d.known}<p class="empty">{acc} is not in this snapshot.</p>{/if}
  {#if d.sites.length}
    <section class="block"><h2>Sites</h2><ul class="chips">{#each d.sites as s (s.entity_id)}<li><a class="chip" href={href('site', s.entity_id)}>{s.residue}{s.position} {s.ptm}</a></li>{/each}</ul></section>
  {/if}
  {#if d.kinds.length}
    <section class="block"><h2>Measured (protein and transcript)</h2><MeasuredSection {atlas} entityId={acc} kinds={['protein', 'transcript']} label={d.gene ?? acc} /></section>
    <section class="block"><h2>Fitting runs</h2><ModelSection {atlas} entityId={acc} kinds={['protein', 'transcript']} /></section>
  {/if}
  <section class="block"><h2>Regulators of the gene</h2><RegulatorsTable {atlas} ids={[acc]} /></section>
  <section class="block"><h2>TFOpt (this mRNA)</h2><TfoptSection {atlas} mrna={acc} /></section>
  {#if d.kinds.length}<section class="block"><h2>Similar curves</h2><SimilarSection {atlas} entityId={acc} /></section>{/if}
{:catch e}
  <div class="alert" role="alert">{(e as Error).message}</div>
{/await}
