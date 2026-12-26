<script lang="ts">
  // Data sources: one drawer per page (the Explorer's, Home's, a study's), from the snapshot's own records. What the
  // page shows comes from (the licence records of its studies, runs and networks, as atlas.json states them, with their
  // DOIs, and for a similar curve's source the files it was read from); where the snapshot comes from (atlas.json sources); how to cite it and the site's licences (what a page
  // footer carries, and the Explorer has none); and the files this visit read, each with its sha256 and how it was read.
  // A page's own records (Home's "left out, and why", a study's provenance) come after, as `children`.
  import type { Snippet } from 'svelte'
  import { P, type Atlas } from '../data/atlas'
  import type { DerivedSource, Study } from '../data/types'
  import { readsOf } from '../data/reads'
  import { citationWords, licenceWords, SEP, sourceHead, sourceLine } from '../data/sources'
  import { site } from '../state.svelte'
  import Drawer from './Drawer.svelte'
  import { httpsUrl } from './links'
  import { badRead } from './readStyle'

  let { atlas, open = $bindable(false), sub = null, studies = [], runs = [], networks = true, curveSources = [], similar = [], children }: {
    atlas: Atlas
    open?: boolean
    /** what the drawer is of, beside its title ("model run-1") */
    sub?: string | null
    /** the study keys and run ids whose records the page shows */
    studies?: string[]
    runs?: string[]
    /** the networks' records too (the page shows their edges' evidence) */
    networks?: boolean
    /** the derived (ptmcurve) sources whose curves the page draws (derived/sources.json) */
    curveSources?: DerivedSource[]
    /** the sources of the similar curves drawn, each with the snapshot's files their curves are in (also in `studies`
     *  or `runs`) */
    similar?: { scope: string; key: string; files: string[] }[]
    children?: Snippet
  } = $props()

  const a = $derived(atlas.json)
  const records = $derived([
    ...studies.map((key) => ({ scope: 'study', key })),
    ...runs.map((key) => ({ scope: 'run', key })),
    ...(networks ? a.licences.filter((l) => l.scope === 'network').map((l) => ({ scope: 'network', key: l.key })) : []),
  ].map(({ scope, key }) => {
    const record = atlas.licence(scope, key) ?? null
    return { scope, key, words: licenceWords(record), doi: record?.doi ?? null, similar: similar.find((x) => x.scope === scope && x.key === key)?.files ?? [] }
  }))
  /** each derived source drawn, under its study's licence record (the cards draw a study's bundles only) */
  const derivedRecords = $derived(
    curveSources.map((d) => {
      const key = d.study_key ?? d.key
      const record = atlas.licence('study', key) ?? null
      return { key: d.key, from: `study ${key}`, words: licenceWords(record), doi: record?.doi ?? null, files: d.files ?? [] }
    }),
  )
  /** the studies' citations as the export gives them (read when the drawer opens): an Error where the file could not
   *  be read, 'absent' where the snapshot has none */
  let cited = $state.raw<Study[] | Error | 'absent' | null>(null)
  $effect(() => {
    if (!open || cited !== null || !studies.length) return
    if (!atlas.snap.has(P.studies)) cited = 'absent'
    else atlas.studies().then((s) => (cited = s), (e) => (cited = e instanceof Error ? e : new Error(String(e))))
  })
  const sources = $derived(Object.entries(a.sources).map(([name, s]) => ({ name, ...sourceLine(name, s) })))
  const reads = $derived(readsOf(site.events))
  const cff = $derived(atlas.snap.has('CITATION.cff'))
</script>

<Drawer bind:open title="Data sources" {sub} close="Close data sources" testid="data-sources">
  <section aria-labelledby="ds-shows">
    <h3 id="ds-shows">What this page shows comes from</h3>
    <ul class="records">
      {#each records as r (`${r.scope} ${r.key}`)}
        <li data-testid="licence-record">
          <b>{r.scope} {r.key}</b>: {r.words ?? 'atlas.json holds no licence record of it'}{#if r.doi}{SEP}<a href="https://doi.org/{r.doi}" rel="noopener noreferrer" target="_blank">doi:{r.doi}</a>{/if}
          {#if r.scope === 'study' && citationWords(cited, r.key)}<br /><span class="cite">{citationWords(cited, r.key)}</span>{/if}
          {#each r.similar as path (path)}<br /><span class="what">similar curve from {path}{SEP}sha256</span> <span class="sha">{atlas.snap.entry(path)?.sha256 ?? 'not listed in atlas.json'}</span>{/each}
        </li>
      {/each}
      {#each derivedRecords as r (r.key)}
        <li data-testid="derived-record">
          <b>derived (ptmcurve) {r.key}</b>: from {r.from}: {r.words ?? 'atlas.json holds no licence record of it'}{#if r.doi}{SEP}<a href="https://doi.org/{r.doi}" rel="noopener noreferrer" target="_blank">doi:{r.doi}</a>{/if}
          {#each r.files as f (f.path)}<br /><span class="what">ptmcurve input {f.path}{SEP}sha256</span> <span class="sha">{f.sha256}</span>{/each}
        </li>
      {/each}
    </ul>
  </section>

  <section aria-labelledby="ds-from">
    <h3 id="ds-from">Where the snapshot comes from</h3>
    <p class="how">Snapshot <code>{a.snapshot}</code>, format {a.format}{a.invented === true ? ', every input invented' : ''}: {a.files.length} files, {(a.bytes / 1e6).toFixed(2)} MB, each listed in atlas.json with its sha256.</p>
    <ul class="records">
      {#each sources as s (s.name)}
        <li data-testid="source">
          <b>{s.name}</b>{sourceHead(s)}{#each s.parts as p, i (i)}{SEP}{p.text}{#if p.mono}<span class="sha">{p.mono}</span>{/if}{/each}{#if s.repository}{SEP}{#if httpsUrl(s.repository)}<a href={httpsUrl(s.repository)} rel="noopener noreferrer" target="_blank">source</a>{:else}source {s.repository}{/if}{/if}
          {#if s.what}<br /><span class="what">{s.what}</span>{/if}
        </li>
      {/each}
    </ul>
  </section>

  <section aria-labelledby="ds-cite">
    <h3 id="ds-cite">Cite and licences</h3>
    <p>
      {#if cff}Cite this snapshot with its <a href={atlas.snap.url('CITATION.cff')} download="CITATION.cff">CITATION.cff</a>, and every study whose data you use (above).{:else}The snapshot has no CITATION.cff: cite every study whose data you use (above).{/if}
      Each study, run and network keeps its own licence.
    </p>
    <p>The site is MIT-licensed (chronosptm atlas {__APP_VERSION__}). <a href="./THIRD_PARTY-LICENSES.txt">Third-party licences</a> holds every copyright notice and licence text of the code, fonts and modules it carries.</p>
  </section>

  {@render children?.()}

  <section aria-labelledby="ds-read">
    <h3 id="ds-read">Files this visit has read</h3>
    <p class="how">Each file is checked against the sha256 atlas.json lists once, when it is downloaded; a copy from this browser’s store is not hashed again.</p>
    {#if reads.length}
      <ul class="reads">
        {#each reads as r (r.path)}
          <li data-testid="read-row">
            <span class="path">{r.path}</span>
            <span class="sha">{atlas.snap.entry(r.path)?.sha256 ?? 'not listed in atlas.json'}</span>
            <span class="read" class:bad={badRead(r.kind)} data-testid="file-read">{r.words}</span>
          </li>
        {/each}
      </ul>
    {:else}
      <p class="muted">None yet.</p>
    {/if}
  </section>
</Drawer>

<style>
  section { display: flex; flex-direction: column; gap: 6px; }
  section :global(p) { margin: 0; }
  h3 { margin: 0; font-size: 11px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: var(--atlas-ink-3); }
  .how { color: var(--atlas-ink-2); font-size: var(--pkv-text-xs); line-height: 1.4; }
  .records, .reads { margin: 0; padding: 0; list-style: none; }
  .records li, .reads li { padding: 5px 0; border-top: 1px solid var(--atlas-border); overflow-wrap: anywhere; }
  .cite, .what { color: var(--atlas-ink-2); font-size: var(--pkv-text-xs); }
  .reads li { display: flex; flex-direction: column; gap: 1px; }
  .path { font-weight: 700; }
  .reads .sha { color: var(--atlas-ink-2); }
  .read { color: var(--atlas-ink-3); font-size: var(--pkv-text-xs); }
  .read.bad { color: var(--pkv-bad-ink); }
</style>
