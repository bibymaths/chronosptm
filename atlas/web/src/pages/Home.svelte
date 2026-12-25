<script lang="ts">
  import type { Atlas } from '../lib/data/atlas'
  import { search, type Hit } from '../lib/search'
  import { hrefOf, href } from '../lib/route.svelte'
  import type { SearchEntry } from '../lib/data/types'

  let { atlas }: { atlas: Atlas } = $props()
  let q = $state('')
  let entries = $state.raw<SearchEntry[]>([])
  let err = $state<string | null>(null)
  $effect(() => {
    atlas.search().then((e) => (entries = e), (e) => (err = (e as Error).message))
  })
  const hits = $derived<Hit[]>(search(entries, q, 60))
  const a = $derived(atlas.json)
  const SECTION_WORDS: Record<string, string> = { export: 'Public export (measured values)', derived: 'ptmcurve curves (derived)', network: 'Networks (ptmweave)', runs: 'Model runs (phoskintime-models, KinOpt, TFOpt)', forge: 'ChronosForge releases', similarity: 'Similar curves' }
  const counts = (s: Record<string, unknown>) => Object.entries(s).filter(([k, v]) => k !== 'note' && typeof v === 'number') as [string, number][]
  const empty = (s: Record<string, unknown>) => counts(s).every(([, v]) => v === 0)
</script>

<header class="page-head">
  <h1>chronosptm atlas</h1>
  <span class="sub">snapshot <code>{a.snapshot}</code> · {a.files.length} files · {(a.bytes / 1e6).toFixed(1)} MB · read and checked in your browser</span>
</header>
<p class="lede">Public PTM time-course studies with their measured values, ptmcurve’s curves, the networks around each site and the model runs fitted to them. Every value names its kind: <b>measured</b>, <b>derived (ptmcurve)</b>, <b>model (&lt;run&gt;)</b>, or <b>computed by the atlas</b>; every file is checked against its sha256 in atlas.json before it is used.</p>

<section class="block" aria-labelledby="search-h">
  <h2 id="search-h">Search</h2>
  <label for="search" class="lede">Gene, UniProt accession, canonical site (ACC-S-15-phospho), study, DOI, kinase, TF or run</label>
  <input id="search" type="search" bind:value={q} placeholder="e.g. GENEP1, P10001-S-5-phospho, 10.0000/…" autocomplete="off" data-testid="search" />
  {#if err}<div class="alert" role="alert">{err}</div>{/if}
  {#if q.trim()}
    <p class="muted" role="status" aria-live="polite">{hits.length} match{hits.length === 1 ? '' : 'es'}</p>
    <ul class="hits" data-testid="hits">
      {#each hits as h (h.page)}<li><span class="chip">{h.kind}</span> <a href={hrefOf(h.page)}>{h.label}</a></li>{/each}
    </ul>
  {/if}
</section>

<section class="block" aria-labelledby="sum-h">
  <h2 id="sum-h">What this snapshot holds</h2>
  <div class="cards">
    {#each Object.entries(a.sections) as [key, s] (key)}
      <div class="box" data-section={key}>
        <h3>{SECTION_WORDS[key] ?? key}</h3>
        {#if empty(s)}
          <p class="empty">{s.note ?? 'This section is empty and atlas.json gives no sentence for it.'}</p>
        {:else}
          <dl class="kv">{#each counts(s) as [k, v] (k)}<dt>{k.replaceAll('_', ' ')}</dt><dd>{v.toLocaleString('en')}</dd>{/each}</dl>
          {#if s.note}<p class="lede">{s.note}</p>{/if}
        {/if}
      </div>
    {/each}
    <div class="box" data-section="similarity">
      <h3>{SECTION_WORDS.similarity}</h3>
      {#if a.similarity}
        <dl class="kv">{#each a.similarity.pools as p (p.pool)}<dt>{p.kind}, {p.value_type}</dt><dd>{p.rows} curves, {p.scaled ? 'in noise units' : 'unscaled'}</dd>{/each}</dl>
        <p class="lede">Left out: {Object.entries(a.similarity.left_out).map(([k, v]) => `${v} ${k.replaceAll('_', ' ')}`).join(', ')}.</p>
      {:else}
        <p class="empty">This snapshot has no similarity index (atlas.json “similarity” is null).</p>
      {/if}
    </div>
  </div>
  <p class="lede"><a href={href('about')}>About this snapshot</a> (what was left out and why, failed joins, licences) · <a href={href('files')}>every file with its sha256</a> · <a href={href('sql')}>SQL over the tables</a></p>
</section>

<style>
  #search { width: min(640px, 100%); font-size: 1rem; padding: 10px 12px; border: 1px solid var(--pkv-border-strong); border-radius: var(--pkv-radius); background: var(--pkv-surface); color: var(--pkv-ink); display: block; margin: 4px 0 8px; }
  .hits { list-style: none; padding: 0; margin: 0; columns: 2 320px; }
  .hits li { padding: 3px 0; break-inside: avoid; }
  .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: var(--pkv-space-3); }
  .cards h3 { margin: 0 0 6px; font-size: var(--pkv-text-md); }
</style>
