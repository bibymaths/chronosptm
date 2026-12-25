<script lang="ts">
  import type { Atlas } from '../lib/data/atlas'
  import { P } from '../lib/data/atlas'
  import { href } from '../lib/route.svelte'
  import AtlasPanel from '../lib/ui/AtlasPanel.svelte'
  import SourcePlot from '../lib/plots/SourcePlot.svelte'
  import { Ptmcurve, kernelIndex, profileAt, ellRange } from '../lib/posterior/ptmcurve'
  import { wasmBytes } from '../lib/wasm/load'
  import { SIMD_PROBE } from '../lib/platform/caps'
  import type { AtlasProvenance } from '../vendor/pkv/lib/export/settings'
  // A stored object (ptmcurve's warp, a licence record) as words: `key value, key value`; nothing stored is "not stated".
  const words = (v: unknown): string =>
    v === null || v === undefined
      ? 'not stated'
      : typeof v === 'object'
        ? Object.entries(v as Record<string, unknown>).map(([k, x]) => `${k} ${typeof x === 'object' && x !== null ? JSON.stringify(x) : String(x)}`).join(', ')
        : String(v)

  let { atlas, key }: { atlas: Atlas; key: string } = $props()
  let ptm = $state.raw<Ptmcurve | null>(null)
  let ptmError = $state<string | null>(null)
  let moduleName = $state('')
  let k = $state(500)
  let series = $state('')

  async function load() {
    const ds = await atlas.derivedSources()
    const src = ds.sources.find((s) => s.key === key)
    if (!src) return null
    const [curves, obs, ents] = await Promise.all([atlas.curvesOfSource(key), atlas.observationsOfSource(key), atlas.entities()])
    const ids = new Set(ents.map((e) => e.entity_id))
    const standalone = atlas.json.joins.some((j) => j.section === 'derived' && j.item.includes(key)) || !src.study_key
    const prov: AtlasProvenance = await atlas.provenance(['derived (ptmcurve)', 'measured (as ptmcurve read it)'], [src.study_key], [P.curves, P.observations, P.derivedSources, ...(src.figure ? [src.figure] : [])], src.origin === 'gallery' ? [atlas.licenceLine('ptmcurve gallery', key)] : [])
    return { src, curves, obs, ids, standalone, prov }
  }
  const p = load()
  p.then((d) => {
    if (!d?.src.posterior) return
    series = Object.keys(d.src.posterior.series)[0] ?? ''
    if (d.src.posterior.hyper) {
      const r = ellRange(d.src.posterior.profile, d.src.posterior.hyper[0])
      k = Math.round((1000 * (Math.log(d.src.posterior.hyper[0]) - r.lo)) / (r.hi - r.lo))
    }
    const v = WebAssembly.validate(SIMD_PROBE) ? 'simd128' : 'scalar'
    moduleName = `ptmcurve v0.6.0 posterior, ${v}`
    wasmBytes(`ptmcurve/ptmcurve-${v}.wasm`).then(Ptmcurve.create).then((m) => (ptm = m), (e) => (ptmError = (e as Error).message))
  })
</script>

{#await p}
  <p class="muted" role="status">Reading source {key}…</p>
{:then d}
  <nav class="crumbs" aria-label="Breadcrumb"><a href="#/">Home</a> › ptmcurve source</nav>
  {#if !d}
    <header class="page-head"><h1>{key}</h1></header>
    <p class="empty">No ptmcurve source {key} in this snapshot.</p>
  {:else}
    {@const s = d.src}
    {@const Po = s.posterior}
    <header class="page-head"><h1>{s.key}</h1><span class="sub">ptmcurve {s.ptmcurve_version ?? ''} · {s.origin === 'gallery' ? 'a ptmcurve gallery page' : 'from a ptmcurve bundle'}{#if s.study_key} · study <a href={href('study', s.study_key)}>{s.study_key}</a>{/if}</span></header>
    {#if d.standalone}<p class="warn">This source stands alone: its ids are not joined to this snapshot’s studies, so it links to no site page.</p>{/if}
    <div class="box">
      <dl class="kv">
        <dt>kernel</dt><dd>{s.kernel_label ?? s.kernel ?? 'not stated'}</dd>
        <dt>mean model</dt><dd>{s.mean_model ?? 'not stated'}</dd>
        <dt>warp</dt><dd>{words(s.warp)}</dd>
        <dt>fitted hyperparameters</dt><dd>{s.hyper ? Object.entries(s.hyper).map(([a, b]) => `${a} ${b}`).join(', ') : 'not stated'}</dd>
        <dt>value type, time unit</dt><dd>{s.value_type ?? 'not stated'}, {s.time_unit ?? 'not stated'}</dd>
        <dt>licence</dt><dd>{s.origin === 'gallery' ? atlas.licenceLine('ptmcurve gallery', s.key) : words(s.licence)}</dd>
        {#if s.figure}<dt>ptmcurve’s own figure page</dt><dd><a href={atlas.snap.url(s.figure)} download>{s.figure}</a> (sha256 <code class="sha">{atlas.snap.entry(s.figure)?.sha256}</code>)</dd>{/if}
      </dl>
    </div>
    {#if !Po || !Po.hyper}
      <p class="empty">ptmcurve wrote no posterior block for this source, so the length scale cannot be changed here.</p>
    {:else}
      {@const ki = kernelIndex(Po.kernel)}
      {@const range = ellRange(Po.profile, Po.hyper[0])}
      {@const ell = Math.exp(range.lo + ((range.hi - range.lo) * k) / 1000)}
      {@const [entity, cond] = series.split('|')}
      {@const stored = d.curves.filter((c) => c.entity_id === entity && (c.condition ?? '') === (cond ?? ''))}
      {@const obs = d.obs.filter((o) => o.entity_id === entity && (o.condition ?? '') === (cond ?? ''))}
      {@const ser = Po.series[series]}
      {@const rec = ptm && ser && ki !== null ? ptm.posterior(ser, [ell, ...Po.hyper.slice(1)], ki, !!Po.mean_constant, Po.warp_offset ?? 0, Po.curves[series] ?? []) : null}
      <div class="box controls">
        <label>Series <select bind:value={series} data-testid="series">{#each Object.keys(Po.series) as sKey (sKey)}<option value={sKey}>{sKey}</option>{/each}</select></label>
        {#if d.ids.has(entity) && !d.standalone}<a href={href('site', entity)}>{entity}’s page</a>{/if}
        <label class="ell">Length scale ℓ <input type="range" min="0" max="1000" step="1" bind:value={k} aria-valuetext={`ℓ = ${ell.toPrecision(4)}`} data-testid="ell" /></label>
        <span data-testid="ell-value">ℓ = {ell.toPrecision(4)} {Po.ell_unit ?? (Po.warp_offset && Po.warp_offset > 0 ? '(warped time)' : (s.time_unit ?? ''))} (fitted {Po.hyper[0].toPrecision(4)})</span>
        <button onclick={() => (k = Math.round((1000 * (Math.log(Po.hyper![0]) - range.lo)) / (range.hi - range.lo)))}>Fitted ℓ</button>
      </div>
      {#if !range.fromProfile}<p class="note">ptmcurve wrote no likelihood profile for this source: the slider runs from the fitted ℓ ÷ 32 to × 32, a range the atlas chose for display.</p>{/if}
      {#if range.fromProfile && Po.profile && Po.profile.length === 2}<p class="lede" data-testid="profile-note">Pooled Δ log posterior at this ℓ against the fitted ℓ: {(profileAt(Po.profile as [number[], number[]], ell) + 0).toFixed(1).replace(/^-0\.0$/, '0.0')} (ptmcurve’s profile; the other hyperparameters stay at their fitted values; a drop of more than a few units means the data reject this ℓ).</p>{/if}
      {#if ptmError}<div class="alert" role="alert">{ptmError}</div>{:else if !ptm}<p class="muted" role="status">Loading ptmcurve’s posterior module…</p>{:else}<p class="lede">Module: {moduleName}{ki === null ? '; the kernel is not one ptmcurve v0.6.0 knows, so nothing is recomputed' : ''}{ptm && !rec && ki !== null ? '; the module returned an error for this series' : ''}.</p>{/if}
      <AtlasPanel id={`source-${s.key}-${series}`} title={`${series}, ptmcurve`} kinds={['derived (ptmcurve)', 'measured (as ptmcurve read it)']} description="ptmcurve’s stored posterior (line, band ± 1 sd), the observations it used (points), and, once ℓ moves, ptmcurve’s own posterior recomputed here at that ℓ with every other hyperparameter as fitted (dashed)." component={SourcePlot} props={{ stored, recomputed: rec, obs, ell, fitted: Po.hyper[0], valueType: s.value_type ?? null }} prov={d.prov} />
    {/if}
  {/if}
{:catch e}
  <div class="alert" role="alert">{(e as Error).message}</div>
{/await}

<style>
  .controls { display: flex; gap: var(--pkv-space-3); align-items: center; flex-wrap: wrap; }
  .ell input { width: 320px; vertical-align: middle; }
</style>
