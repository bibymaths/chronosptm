<script lang="ts">
  import type { Atlas } from '../lib/data/atlas'
  import Table, { type Col } from '../lib/ui/Table.svelte'
  import { href } from '../lib/route.svelte'
  import { site } from '../lib/state.svelte'
  import { precacheData } from '../lib/platform/sw-register'
  let { atlas }: { atlas: Atlas } = $props()
  const a = $derived(atlas.json)
  const srcRows = $derived(Object.entries(a.sources).map(([name, s]) => ({ name, version: (s.version ?? s.api_version ?? null) as string | null, tag: (s.tag ?? null) as string | null, commit: (s.commit ?? null) as string | null, what: (s.what ?? null) as string | null, sha256: (s.sha256 ?? null) as string | null })))
  const srcCols: Col[] = [{ key: 'name', label: 'source' }, { key: 'version', label: 'version' }, { key: 'tag', label: 'tag' }, { key: 'commit', label: 'commit', mono: true }, { key: 'sha256', label: 'sha256', mono: true }, { key: 'what', label: 'what it gives the snapshot' }]
  const leftCols: Col[] = [{ key: 'section', label: 'section' }, { key: 'count', label: 'count', num: true }, { key: 'reason', label: 'reason' }]
  const joinCols: Col[] = [{ key: 'section', label: 'section' }, { key: 'item', label: 'item' }, { key: 'reason', label: 'reason' }]
  const licCols: Col[] = [{ key: 'scope', label: 'scope' }, { key: 'key', label: 'key', href: (r) => (r.scope === 'study' ? href('study', r.key) : r.scope === 'run' ? href('run', r.key) : r.scope === 'ptmcurve gallery' ? href('source', r.key) : null) }, { key: 'license', label: 'licence' }, { key: 'doi', label: 'DOI' }, { key: 'attribution', label: 'attribution' }]
  const viewers = $derived(Object.entries(a.viewers ?? {}))
  let offline = $state<string | null>(null)
  async function keepAll() {
    offline = 'Asking the service worker to keep every file…'
    const r = await precacheData(a.files.map((f) => ({ path: f.path, sha256: f.sha256 })))
    offline = `${r.held} of ${r.total} files are kept for offline use (each under its sha256, checked by the service worker and again by the page).`
  }
  const citation = $derived(atlas.snap.has('CITATION.cff') ? atlas.snap.text('CITATION.cff') : Promise.resolve(null))
</script>

<header class="page-head"><h1>About this snapshot</h1><span class="sub"><code>{a.snapshot}</code> · format {a.format}</span></header>
<p class="lede">The atlas shows only what this snapshot holds. Every file below is listed in atlas.json with its sha256, and the site checks each file against it before reading it. {(a.bytes / 1e6).toFixed(2)} MB in {a.files.length} files; limits: embed {a.limits.embed_bytes?.toLocaleString('en')} B, warn {a.limits.warn_bytes?.toLocaleString('en')} B, max {a.limits.max_bytes?.toLocaleString('en')} B.</p>

<section class="block" aria-labelledby="h-offline">
  <h2 id="h-offline">This browser</h2>
  <dl class="kv">
    <dt>cross-origin isolated</dt><dd data-testid="coi">{site.caps ? (site.caps.crossOriginIsolated ? 'yes' : 'no') : '…'}</dd>
    <dt>service worker</dt><dd data-testid="sw">{site.sw ? (site.sw.registered ? `registered${site.sw.coi ? ', adds COOP/COEP' : ', without COOP/COEP (?coi=0)'}` : `not registered: ${site.sw.error ?? 'unknown'}`) : 'not used (development build)'}</dd>
    <dt>OPFS cache</dt><dd>{site.caps ? (site.caps.opfs ? 'yes: checked files are kept by sha256' : 'no') : '…'}</dd>
    <dt>cores</dt><dd>{site.caps?.cores ?? '…'}</dd>
  </dl>
  <p class="lede">The pages you open are kept for offline use as you read them. To keep the whole snapshot ({(a.bytes / 1e6).toFixed(2)} MB):</p>
  <button onclick={keepAll} disabled={!site.sw?.registered} data-testid="keep-offline">Keep the whole snapshot offline</button>
  {#if offline}<p class="muted" role="status" data-testid="offline-status">{offline}</p>{/if}
</section>
<section class="block"><h2>Where the snapshot comes from</h2><Table rows={srcRows} cols={srcCols} caption="Sources of the snapshot" /></section>
<section class="block"><h2>Left out, and why</h2><p class="lede">Counts only: what was left out is not written to the snapshot, not even its name.</p><Table rows={a.left_out} cols={leftCols} caption="Left out" /></section>
<section class="block"><h2>Joins that did not hold</h2><p class="lede">Items the snapshot keeps but could not join to a study entity (or another table), with the reason.</p><Table rows={a.joins} cols={joinCols} caption="Failed joins" /></section>
<section class="block"><h2>Licences</h2><Table rows={a.licences} cols={licCols} caption="Licences" /></section>
<section class="block">
  <h2 id="h-software">Software licences</h2>
  <p>The site is MIT-licensed. It contains code copied or adapted from phoskintime-vis, alignwave, ptmcurve and coi-serviceworker, the PKV Sans font (SIL Open Font License 1.1), the npm packages it bundles and three WebAssembly modules (atlas-core, ptmcurve's posterior, DuckDB-WASM). <a href="./THIRD_PARTY-LICENSES.txt" data-testid="third-party-licences">Third-party licences</a> holds every copyright notice and licence text, and the list of copied files (COPIED.md).</p>
</section>
<section class="block">
  <h2>Viewers</h2>
  <ul>{#each viewers as [k, v] (k)}<li><b>{k.replaceAll('_', '-')}</b> {v.version ?? ''} (commit <code>{v.commit ?? 'not stated'}</code>) {#if v.demo}· demo <a href={v.demo} rel="noopener noreferrer" target="_blank">{v.demo}</a>{/if} {#if v.repository}· <a href={v.repository} rel="noopener noreferrer" target="_blank">source</a>{/if}</li>{/each}</ul>
  <p class="lede">These links leave the atlas; the atlas itself loads nothing from them.</p>
</section>
<section class="block">
  <h2>Similarity index</h2>
  {#if a.similarity}
    <p class="lede">{a.similarity.method}</p>
    <dl class="kv"><dt>resolution R</dt><dd>{a.similarity.resolution}</dd><dt>grid S</dt><dd>{a.similarity.grid}</dd><dt>k</dt><dd>{a.similarity.k}</dd><dt>min overlap</dt><dd>{a.similarity.min_overlap}</dd><dt>instruction set</dt><dd>{a.similarity.isa ?? 'not stated'}</dd><dt>versions</dt><dd>{Object.entries(a.similarity.versions ?? {}).map(([k, v]) => `${k} ${v}`).join(', ')}</dd><dt>left out</dt><dd>{Object.entries(a.similarity.left_out).map(([k, v]) => `${v} ${k.replaceAll('_', ' ')}`).join(', ')}</dd></dl>
  {:else}<p class="empty">This snapshot has no similarity index.</p>{/if}
</section>
<section class="block">
  <h2>Citing this snapshot</h2>
  {#await citation then c}{#if c}<pre class="text" data-testid="citation-cff">{c}</pre>{:else}<p class="empty">The snapshot has no CITATION.cff.</p>{/if}{/await}
</section>
