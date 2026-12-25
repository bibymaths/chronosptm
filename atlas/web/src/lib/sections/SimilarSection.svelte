<script lang="ts">
  // The precomputed nearest curves of an entity's curves (similarity/topk.*, written by atlas-build), shown at once,
  // with a link to each curve's own similarity page (overlay, every-curve search).
  import type { Atlas } from '../data/atlas'
  import { P } from '../data/atlas'
  import AtlasPanel from '../ui/AtlasPanel.svelte'
  import Table, { type Col } from '../ui/Table.svelte'
  import { similarityOf, entityHref } from '../similarity/shared'
  import { href } from '../route.svelte'

  let { atlas, entityId }: { atlas: Atlas; entityId: string } = $props()
  async function load() {
    if (!atlas.hasSimilarity()) return null
    const d = await similarityOf(atlas)
    const mine = d.index.curves.id.map((_, i) => i).filter((i) => d.index.curves.entity_id[i] === entityId)
    const files = [P.simIndex, P.simTopkI, P.simTopkF, ...d.index.files.map((f) => f.path)]
    return {
      method: d.index.method,
      curves: mine.map((i) => {
        const pool = d.poolOf(i)
        return {
          id: d.curve(i).id,
          pool,
          rows: d.precomputed(i).slice(0, 5).map((n, j) => {
            const c = d.curve(n.row)
            return { kind: 'computed by the atlas (precomputed by atlas-build)', rank: j + 1, neighbour: c.id, neighbour_kind: c.kind, study_key: c.study_key, entity_id: c.entity_id, distance: n.dist, units: pool.scaled ? 'noise units' : 'unscaled' }
          }),
        }
      }),
      prov: await atlas.provenance(['computed by the atlas (similarity, precomputed by atlas-build)'], [...new Set(mine.map((i) => d.index.curves.study_key[i]))], files),
    }
  }
  const cols: Col[] = [{ key: 'rank', label: 'rank', num: true }, { key: 'neighbour', label: 'neighbour curve', href: (r) => href('similar', r.neighbour) }, { key: 'neighbour_kind', label: 'its kind' }, { key: 'study_key', label: 'study', href: (r) => (r.study_key ? href('study', r.study_key) : null) }, { key: 'entity_id', label: 'entity', href: (r) => entityHref(r.neighbour_kind, r.entity_id) }, { key: 'distance', label: 'distance', num: true, digits: 6 }, { key: 'units', label: 'distance in' }]
</script>

{#await load()}
  <p class="muted" role="status">Reading the similarity index…</p>
{:then d}
  {#if !d}
    <p class="empty">This snapshot has no similarity index (atlas.json “similarity” is null).</p>
  {:else if !d.curves.length}
    <p class="empty">No curve of {entityId} is in the similarity index (it may be flat or have one time: see About this snapshot).</p>
  {:else}
    <p class="lede">{d.method}</p>
    <div class="grid2">
      {#each d.curves as c (c.id)}
        <div>
          <AtlasPanel id={`sim-${c.id}`} title={`Nearest to ${c.id}`} kinds={['computed by the atlas']} description={`The 5 nearest curves of pool ${c.pool.pool} (${c.pool.kind}, ${c.pool.value_type}, ${c.pool.scaled ? 'scaled: distances in noise units' : 'unscaled'}), as atlas-build precomputed them.`} method={d.method} component={Table} props={{ rows: c.rows, cols, caption: `Nearest curves to ${c.id}` }} prov={d.prov} table />
          <p class="lede"><a href={href('similar', c.id)}>All {c.rows.length ? 'neighbours, the overlay and “compare with every curve”' : 'of this curve'}</a></p>
        </div>
      {/each}
    </div>
  {/if}
{:catch e}
  <div class="alert" role="alert">{(e as Error).message}</div>
{/await}
