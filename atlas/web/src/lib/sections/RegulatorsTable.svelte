<script lang="ts">
  // The network edges into an entity (network/edges.parquet, as ptmweave stored them) with each edge's evidence
  // class, source database, reference and licence.
  import type { Atlas } from '../data/atlas'
  import { P } from '../data/atlas'
  import AtlasPanel from '../ui/AtlasPanel.svelte'
  import Table, { type Col } from '../ui/Table.svelte'
  import { href } from '../route.svelte'
  import type { Edge } from '../data/types'

  let { atlas, ids, direction = 'in' }: { atlas: Atlas; ids: string[]; direction?: 'in' | 'out' } = $props()
  async function load() {
    const [edges, nodes] = await Promise.all([atlas.edges(), atlas.nodes()])
    const set = new Set(ids)
    const rows = edges.filter((e) => set.has(direction === 'in' ? e.target_id : e.source_id))
    const gene = (id: string) => nodes.find((n) => n.id === id)?.gene ?? null
    const nets = [...new Set(rows.map((r) => r.network_key))]
    return {
      rows: rows.map((e) => ({ ...e, kind: 'network edge (ptmweave)', other: direction === 'in' ? e.source_id : e.target_id, other_gene: gene(direction === 'in' ? e.source_id : e.target_id) })),
      prov: await atlas.provenance(['network edges, as ptmweave stored them'], [], [P.edges, P.nodes, P.networkSources], nets.map((n) => atlas.licenceLine('network', n))),
    }
  }
  const linkOf = (e: Edge & { other: string }) => {
    if (direction === 'in') return e.edge_type === 'enzyme->site' ? href('kinase', e.other) : e.edge_type === 'tf->gene' ? href('tf', e.other) : href('network', e.other)
    return e.edge_type === 'tf->gene' ? href('protein', e.other) : e.edge_type?.includes('site') || e.other.includes('-') ? href('site', e.other) : href('network', e.other)
  }
  const cols: Col[] = $derived([
    { key: 'kind', label: 'kind' },
    { key: 'other', label: direction === 'in' ? 'regulator' : 'target', href: (r) => linkOf(r as any) },
    { key: 'other_gene', label: 'gene' },
    { key: 'edge_type', label: 'edge type' },
    { key: 'sign', label: 'sign', num: true },
    { key: 'score', label: 'score', num: true },
    { key: 'evidence_class', label: 'evidence class' },
    { key: 'source_db', label: 'source db' },
    { key: 'db_version', label: 'db version' },
    { key: 'reference', label: 'reference' },
    { key: 'licence', label: 'licence' },
    { key: 'network_key', label: 'network', href: (r) => href('network', direction === 'in' ? r.target_id : r.source_id) },
  ])
</script>

{#await load()}
  <p class="muted" role="status">Reading the network…</p>
{:then d}
  {#if d.rows.length}
    <AtlasPanel id={`edges-${direction}-${ids[0]}`} title={direction === 'in' ? 'Regulators (network edges in)' : 'Targets (network edges out)'} kinds={['network edge (ptmweave)']} description="Edges as ptmweave’s network stores them, with the evidence class, source database, its version, the reference and the licence of each edge." component={Table} props={{ rows: d.rows, cols, caption: 'Network edges' }} prov={d.prov} table />
  {:else}
    <p class="empty">No network edge {direction === 'in' ? 'into' : 'out of'} {ids.join(', ')} in this snapshot.</p>
  {/if}
{:catch e}
  <div class="alert" role="alert">{(e as Error).message}</div>
{/await}
