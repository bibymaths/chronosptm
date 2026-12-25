<script lang="ts">
  import type { Atlas } from '../lib/data/atlas'
  import { P } from '../lib/data/atlas'
  import { href } from '../lib/route.svelte'
  import { site } from '../lib/state.svelte'
  import AtlasPanel from '../lib/ui/AtlasPanel.svelte'
  import Table, { type Col } from '../lib/ui/Table.svelte'
  import SimilarOverlay from '../lib/plots/SimilarOverlay.svelte'
  import { similarityOf, RULES, entityHref } from '../lib/similarity/shared'
  import { loadEngine, shareRows, type Engine } from '../lib/similarity/engine'
  import { compareAll, sharedGrid, type SearchResult } from '../lib/similarity/search'
  import type { SimilarityData, Neighbour } from '../lib/similarity/data'

  let { atlas, id }: { atlas: Atlas; id: string } = $props()
  let engine = $state.raw<Engine | null>(null)
  let busy = $state(false)
  let runs = $state(0) // comparisons finished on this page (data-run, read by scripts/measure.mjs)
  let err = $state<string | null>(null)
  let result = $state.raw<(SearchResult & { label: string; equal: boolean | null; metric: string }) | null>(null)
  let both = $state(false)
  let frechet = $state(false)
  let timeScale = $state<number | null | undefined>(null)

  async function load() {
    if (!atlas.hasSimilarity()) return null
    const data = await similarityOf(atlas)
    const row = data.rowOf(id)
    const files = [P.simIndex, P.simTopkI, P.simTopkF, ...data.index.files.map((f) => f.path)]
    const q = row === undefined ? null : data.curve(row)
    return { data, row, q, prov: await atlas.provenance(['computed by the atlas (similarity)', 'resampled for comparison (atlas)'], q ? [q.study_key] : [], files) }
  }
  const p = load()
  // bound to a number input: a number, or null/undefined while the field is empty (no default)
  const tsValue = $derived(typeof timeScale === 'number' ? timeScale : NaN)
  const tsOk = $derived(Number.isFinite(tsValue) && tsValue > 0)

  async function run(data: SimilarityData, row: number) {
    err = null
    busy = true
    try {
      if (!engine) {
        const caps = site.caps
        if (caps?.sharedArrayBuffer) shareRows(data)
        engine = await loadEngine(data, { workers: !!caps?.workers, cores: caps?.cores ?? 1, shared: !!caps?.sharedArrayBuffer })
      }
      const r = await compareAll(data, engine.core, engine.distancer, row, { both, timeScale: frechet ? tsValue : null })
      const pre = data.precomputed(row)
      const plain = !both && !frechet
      const equal = plain ? r.neighbours.length === pre.length && r.neighbours.every((n, j) => n.row === pre[j].row && Object.is(Math.fround(n.dist), Math.fround(pre[j].dist))) : null
      result = { ...r, label: engine.distancer.label, equal, metric: frechet ? `discrete Fréchet with time, time_scale ${tsValue} min` : 'root mean square difference on the shared grid' }
    } catch (e) {
      err = (e as Error).message
    } finally {
      busy = false
      runs++
    }
  }
  const rowsOf = (data: SimilarityData, q: number, ns: Neighbour[]) =>
    ns.map((n, j) => {
      const c = data.curve(n.row)
      const pool = data.poolOf(n.row)
      const g = sharedGrid(data.curve(q), c, data.index.grid, data.index.min_overlap)
      return { kind: 'computed by the atlas', rank: j + 1, neighbour: c.id, its_kind: c.kind, value_type: c.value_type, study_key: c.study_key, entity_id: c.entity_id, condition: c.condition, distance: n.dist, distance_in: pool.scaled ? 'noise units' : 'unscaled', range_compared_min: g ? `${g[0]}–${g[g.length - 1]}` : 'not comparable' }
    })
  const cols: Col[] = [{ key: 'kind', label: 'kind' }, { key: 'rank', label: 'rank', num: true }, { key: 'neighbour', label: 'curve', href: (r) => href('similar', r.neighbour) }, { key: 'its_kind', label: 'its kind' }, { key: 'entity_id', label: 'entity', href: (r) => entityHref(r.its_kind, r.entity_id) }, { key: 'condition', label: 'condition' }, { key: 'distance', label: 'distance', num: true, digits: 7 }, { key: 'distance_in', label: 'distance in' }, { key: 'range_compared_min', label: 'range compared (min)' }]
</script>

{#await p}
  <p class="muted" role="status">Reading the similarity index…</p>
{:then d}
  <nav class="crumbs" aria-label="Breadcrumb"><a href="#/">Home</a> › similar curves</nav>
  <header class="page-head"><h1>Similar curves</h1><span class="sub"><code>{id}</code></span></header>
  {#if !d}
    <p class="empty">This snapshot has no similarity index (atlas.json “similarity” is null).</p>
  {:else if d.row === undefined || !d.q}
    <p class="empty">No curve {id} in the similarity index (a flat curve or one with one time is left out: see About this snapshot).</p>
  {:else}
    {@const q = d.q}
    {@const pool = d.data.poolOf(d.row)}
    {@const pre = d.data.precomputed(d.row)}
    <div class="box">
      <dl class="kv">
        <dt>curve</dt><dd>{q.id}</dd>
        <dt>kind</dt><dd>{q.kind}</dd>
        <dt>entity</dt><dd>{#if entityHref(q.kind, q.entity_id)}<a href={entityHref(q.kind, q.entity_id)}>{q.entity_id}</a>{:else}{q.entity_id ?? 'none'}{/if}{q.study_key ? ' in ' : ''}{#if q.study_key}<a href={href('study', q.study_key)}>{q.study_key}</a>{/if}</dd>
        <dt>pool</dt><dd>{pool.pool}: {pool.kind}, {pool.value_type}, {pool.scaled ? 'scaled (distances in noise units)' : 'unscaled (distances in the value’s own units)'}; {pool.rows} curves</dd>
        <dt>range</dt><dd>{q.t0}–{q.t1} min, {q.n_points} knots; noise {q.noise ?? 'not known'}</dd>
      </dl>
    </div>
    <details class="box" open><summary>The rules of the comparison</summary><ul>{#each RULES as r}<li>{r}</li>{/each}</ul><p class="lede">{d.data.index.method}</p></details>
    <AtlasPanel id={`sim-top-${q.id}`} title="Nearest curves (precomputed by atlas-build)" kinds={['computed by the atlas']} description={`The ${d.data.k} nearest curves of the same pool, as atlas-build precomputed them (${d.data.index.isa ?? 'instruction set not stated'}); the query itself and every curve of the same study and entity are left out.`} method={d.data.index.method} component={Table} props={{ rows: rowsOf(d.data, d.row, pre), cols, caption: 'Nearest curves' }} prov={d.prov} table />
    <AtlasPanel id={`sim-overlay-${q.id}`} title="The query and its nearest curves, as compared" kinds={['resampled for comparison (atlas)']} description="Each curve as atlas-core resampled it: the query over its own range, each neighbour over the range it shares with the query, at the grid points of that comparison." method={d.data.index.method} component={SimilarOverlay} props={{ data: d.data, query: d.row, rows: pre.slice(0, 7) }} prov={d.prov} notes={pre.length > 7 ? ['The overlay draws the 7 nearest (one colour each, the query in an eighth); the table lists all.'] : []} />
    <section class="box" aria-labelledby="h-all">
      <h2 id="h-all">Compare with every curve</h2>
      <p class="lede">Recomputes the distances to every curve of the pool in this browser with atlas-core’s WebAssembly kernels, the same code that wrote the precomputed list; with the default method the result must equal it bit for bit.</p>
      <div class="row">
        <label><input type="checkbox" bind:checked={both} /> both: also every other pool of value type “{pool.value_type}” and the same scaled flag</label>
        <label><input type="checkbox" bind:checked={frechet} /> Fréchet distance with time</label>
        {#if frechet}<label>time_scale (minutes, no default) <input type="number" min="0" step="any" bind:value={timeScale} placeholder="e.g. 30" aria-invalid={!tsOk} data-testid="time-scale" /></label>{/if}
        <button class="primary" disabled={busy || (frechet && !tsOk)} onclick={() => run(d.data, d.row!)} data-testid="compare-all">{busy ? 'Comparing…' : 'Compare with every curve'}</button>
      </div>
      {#if frechet && !tsOk}<p class="note">Fréchet with time needs a time scale in minutes that you choose (a number above 0); there is no default.</p>{/if}
      {#if err}<div class="alert" role="alert">{err}</div>{/if}
      {#if engine}<p class="lede">Engine: atlas-core {engine.isa} module (kernels {engine.isaCode === 4 ? 'relaxed SIMD' : engine.isaCode === 3 ? 'simd128' : 'scalar'}); {engine.distancer.label}. {engine.notes.join(' ')}</p>{/if}
      {#if result}
        <p class="lede" data-testid="compare-result" data-run={runs}>{result.metric}; {result.compared} curves compared in {result.ms.toFixed(1)} ms, {result.notComparable} not comparable (too little shared range); pools {result.pools.join(', ')}.{#if result.equal !== null} <b data-testid="equal-precomputed">{result.equal ? 'Equal to the precomputed list, bit for bit.' : 'NOT equal to the precomputed list.'}</b>{/if}</p>
        <AtlasPanel id={`sim-all-${q.id}`} title="Nearest curves, computed in this browser" kinds={['computed by the atlas']} description={`${result.metric}. Similar means this readout cannot tell the two apart; it does not mean the biology is the same.`} method={d.data.index.method} component={Table} props={{ rows: rowsOf(d.data, d.row, result.neighbours), cols, caption: 'Nearest curves computed in this browser' }} prov={d.prov} table />
      {/if}
    </section>
  {/if}
{:catch e}
  <div class="alert" role="alert">{(e as Error).message}</div>
{/await}

<style>
  .row { display: flex; gap: var(--pkv-space-3); flex-wrap: wrap; align-items: center; }
</style>
