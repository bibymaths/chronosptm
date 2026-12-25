<script lang="ts">
  import type { Atlas } from '../lib/data/atlas'
  import { href } from '../lib/route.svelte'
  import RegulatorsTable from '../lib/sections/RegulatorsTable.svelte'
  import KinoptSection from '../lib/sections/KinoptSection.svelte'
  import TfoptSection from '../lib/sections/TfoptSection.svelte'

  let { atlas, id, kind }: { atlas: Atlas; id: string; kind: 'kinase' | 'tf' } = $props()
  async function load() {
    const [nodes, ents] = await Promise.all([atlas.nodes().catch(() => []), atlas.entities()])
    const n = nodes.find((x) => x.id === id)
    return { gene: n?.gene ?? ents.find((e) => e.protein === id)?.gene ?? null, inNetwork: !!n, measured: ents.some((e) => e.protein === id || e.entity_id === id) }
  }
</script>

{#await load()}
  <p class="muted" role="status">Reading {id}…</p>
{:then d}
  <nav class="crumbs" aria-label="Breadcrumb"><a href="#/">Home</a> › {kind === 'kinase' ? 'kinase' : 'transcription factor'}</nav>
  <header class="page-head">
    <h1>{d.gene ?? id} <span class="sub">{kind === 'kinase' ? 'kinase' : 'transcription factor'}</span></h1>
    <span class="sub"><code>{id}</code> {#if d.measured}· <a href={href('protein', id)}>its own measured values</a>{/if} {#if d.inNetwork}· <a href={href('network', id)}>network</a>{/if}</span>
  </header>
  <section class="block"><h2>{kind === 'kinase' ? 'Target sites' : 'Target genes'} (network)</h2><RegulatorsTable {atlas} ids={[id]} direction="out" /></section>
  {#if kind === 'kinase'}
    <section class="block"><h2>KinOpt</h2><KinoptSection {atlas} kinaseId={id} /></section>
  {:else}
    <section class="block"><h2>TFOpt</h2><TfoptSection {atlas} tfId={id} /></section>
  {/if}
{:catch e}
  <div class="alert" role="alert">{(e as Error).message}</div>
{/await}
