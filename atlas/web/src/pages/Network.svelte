<script lang="ts">
  import type { Atlas } from '../lib/data/atlas'
  import { P } from '../lib/data/atlas'
  import { href } from '../lib/route.svelte'
  import AtlasPanel from '../lib/ui/AtlasPanel.svelte'
  import NetworkGraph from '../lib/plots/NetworkGraph.svelte'
  import Table, { type Col } from '../lib/ui/Table.svelte'
  import type { Edge, NetNode } from '../lib/data/types'

  let { atlas, id, params = {} }: { atlas: Atlas; id: string; params?: Record<string, string> } = $props()
  // svelte-ignore state_referenced_locally
  const hops = params.hops === '2' ? 2 : 1
  async function load() {
    const [edges, nodes, srcs, ents] = await Promise.all([atlas.edges(), atlas.nodes(), atlas.networkSources(), atlas.entities()])
    const hop = new Map<string, number>([[id, 0]])
    let frontier = [id]
    for (let h = 1; h <= hops; h++) {
      const next: string[] = []
      for (const e of edges)
        for (const [a, b] of [[e.source_id, e.target_id], [e.target_id, e.source_id]])
          if (frontier.includes(a) && !hop.has(b)) {
            hop.set(b, h)
            next.push(b)
          }
      frontier = next
    }
    const sub = edges.filter((e) => hop.has(e.source_id) && hop.has(e.target_id))
    const ns = [...hop.keys()].map((k) => ({ ...(nodes.find((n) => n.id === k) ?? { network_key: '', id: k, kind: null, uniprot: null, gene: null, residue: null, position: null, ptm: null, in_input: null }), hop: hop.get(k)! }))
    const nets = [...new Set(sub.map((e) => e.network_key))]
    const measured = new Set(ents.map((e) => e.entity_id))
    return { sub, ns, nets, srcs: srcs.networks.filter((n) => nets.includes(n.key)), known: nodes.some((n) => n.id === id), measured, prov: await atlas.provenance(['network edges, as ptmweave stored them'], [], [P.edges, P.nodes, P.networkSources], nets.map((n) => atlas.licenceLine('network', n))) }
  }
  const nodeHref = (measured: Set<string>) => (n: NetNode) => {
    if (n.kind === 'site') return measured.has(n.id) ? href('site', n.id) : href('network', n.id)
    return measured.has(n.id) ? href('protein', n.id) : href('network', n.id)
  }
  const cols: Col[] = [
    { key: 'source_id', label: 'source', href: (r) => href('network', r.source_id) },
    { key: 'edge_type', label: 'edge type' },
    { key: 'target_id', label: 'target', href: (r) => href('network', r.target_id) },
    { key: 'sign', label: 'sign', num: true },
    { key: 'score', label: 'score', num: true },
    { key: 'evidence_class', label: 'evidence class' },
    { key: 'source_db', label: 'source db' },
    { key: 'db_version', label: 'db version' },
    { key: 'reference', label: 'reference' },
    { key: 'licence', label: 'licence' },
    { key: 'network_key', label: 'network' },
  ]
</script>

{#await load()}
  <p class="muted" role="status">Reading the network…</p>
{:then d}
  <nav class="crumbs" aria-label="Breadcrumb"><a href="#/">Home</a> › network</nav>
  <header class="page-head">
    <h1>Network around {id}</h1>
    <span class="sub">
      <a href={href('network', id, { hops: 1 })} aria-current={hops === 1 ? 'page' : undefined}>1 hop</a> · <a href={href('network', id, { hops: 2 })} aria-current={hops === 2 ? 'page' : undefined}>2 hops</a>
      {#if d.measured.has(id)} · <a href={/-[A-Z]-\d+-/.test(id) ? href('site', id) : href('protein', id)}>its measured values</a>{/if}
      {#if d.sub.some((e) => e.source_id === id && e.edge_type === 'enzyme->site')} · <a href={href('kinase', id)}>as a kinase</a>{/if}
      {#if d.sub.some((e) => e.source_id === id && e.edge_type === 'tf->gene')} · <a href={href('tf', id)}>as a TF</a>{/if}
    </span>
  </header>
  {#if !d.known && !d.sub.length}
    <p class="empty">{id} is not a node of any network in this snapshot.</p>
  {:else}
    <AtlasPanel id={`network-${id}-${hops}`} title={`Neighbourhood, ${hops} hop${hops === 1 ? '' : 's'}`} kinds={['network edge (ptmweave)']} description="Nodes within the chosen number of edges of the centre (either direction), and every edge among them, as ptmweave’s network stores them. Hover an edge for its evidence; the table below lists every edge with its source and licence." component={NetworkGraph} props={{ center: id, nodes: d.ns, edges: d.sub, hops, hrefOf: nodeHref(d.measured) }} prov={d.prov} />
    <AtlasPanel id={`network-edges-${id}-${hops}`} title="Edges" kinds={['network edge (ptmweave)']} description="Every edge drawn above, with its evidence class, source database and version, reference and licence." component={Table} props={{ rows: d.sub as Edge[], cols, caption: 'Network edges' }} prov={d.prov} table />
    {#each d.srcs as s (s.key)}
      <div class="box"><h3>Network {s.key}</h3><p class="lede">ptmweave {s.ptmweave_version ?? ''} · {atlas.licenceLine('network', s.key)}</p>{#if s.sources}<pre class="text">{JSON.stringify(s.sources, null, 1)}</pre>{/if}</div>
    {/each}
  {/if}
{:catch e}
  <div class="alert" role="alert">{(e as Error).message}</div>
{/await}
