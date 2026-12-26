<script lang="ts">
  // Home (#/, v3 screens 02 and 03): the search over the snapshot's studies, models and entities (lib/search.ts: an
  // entity opens the Explorer of the model that fits it, at that entity); what the snapshot holds; its studies; how to
  // cite it (its CITATION.cff, lib/cite.ts); its Data sources drawer (where it comes from, every licence record it
  // holds, what was left out and why, and whether this browser is cross-origin isolated); and the footer.
  import type { Atlas } from '../lib/data/atlas'
  import type { Entity, LicenceRecord, RunEntry, Study } from '../lib/data/types'
  import { find, ranked, searchIndex, type Group, type SearchIndex } from '../lib/search'
  import { bibtex, citation, parseCff, type Cff } from '../lib/cite'
  import { href } from '../lib/route.svelte'
  import { site } from '../lib/state.svelte'
  import { app } from '../vendor/pkv/lib/ui/state.svelte'
  import DataSources from '../lib/ui/DataSources.svelte'

  let { atlas }: { atlas: Atlas } = $props()
  const a = $derived(atlas.json)

  // ---------------------------------------------------------------- what the page reads (each file checked first)
  let studies = $state.raw<Study[] | null>(null)
  let runs = $state.raw<RunEntry[] | null>(null)
  let entities = $state.raw<Entity[] | null>(null)
  let index = $state.raw<SearchIndex | null>(null)
  let searchFailed = $state(false)
  /** CITATION.cff as read: undefined while it is read, null when the snapshot has none */
  let cff = $state.raw<Cff | null | undefined>(undefined)
  let errors = $state<string[]>([])
  const failed = (what: string) => (e: unknown) => (errors = [...errors, `${what}: ${(e as Error).message}`])
  $effect(() => {
    atlas.studies().then((s) => (studies = s), failed('The studies could not be read'))
    atlas.runs().then((r) => (runs = r.runs), failed('The models could not be read'))
    atlas.entities().then((e) => (entities = e), failed('The entities could not be read'))
    searchIndex(atlas).then((i) => (index = i), (e) => ((searchFailed = true), failed('The search could not be read')(e)))
    if (atlas.snap.has('CITATION.cff')) atlas.snap.text('CITATION.cff').then((t) => (cff = parseCff(t)), (e) => ((cff = null), failed('CITATION.cff could not be read')(e)))
    else cff = null
  })

  // ---------------------------------------------------------------- search
  let q = $state('')
  /** the results are shown (typing, a click in the box or the down arrow shows them; Escape, a click outside or the
   *  focus leaving hides them) */
  let shown = $state(false)
  let box: HTMLElement | undefined = $state()
  let input: HTMLInputElement | undefined = $state()
  const showing = $derived(shown && q.trim() !== '')
  const groups = $derived(index && showing ? find(index, q) : [])
  const total = $derived(groups.reduce((n, g) => n + g.total, 0))
  const HEAD: Record<Group, string> = { entity: 'Entities · opens the Explorer of a model that fits it', model: 'Models', study: 'Studies' }
  const links = () => [...(box?.querySelectorAll<HTMLAnchorElement>('.results a') ?? [])]
  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'Escape' && showing) {
      e.preventDefault()
      shown = false
      input?.focus()
      return
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    if (!showing && document.activeElement === input && q.trim()) {
      e.preventDefault()
      shown = true
      return
    }
    const all = links()
    const at = all.indexOf(document.activeElement as HTMLAnchorElement)
    if (!all.length || (at < 0 && document.activeElement !== input)) return
    e.preventDefault()
    if (e.key === 'ArrowDown') all[Math.min(all.length - 1, at + 1)].focus()
    else if (at <= 0) input?.focus()
    else all[at - 1].focus()
  }
  /** a press outside the box and its results hides them; so does the focus leaving them (Tab) */
  function outside(e: PointerEvent) {
    if (box && !box.contains(e.target as Node)) shown = false
  }
  function onfocusout(e: FocusEvent) {
    if (e.relatedTarget instanceof Node && box && !box.contains(e.relatedTarget)) shown = false
  }
  /** Enter in the box opens the best result that leads somewhere, whatever its group (an exact id first) */
  function onsubmit(e: SubmitEvent) {
    e.preventDefault()
    const first = ranked(groups).find((h) => h.item.href)
    if (first?.item.href) location.hash = first.item.href
  }
  const fits = (labels: string[]) => (labels.length > 3 ? `${labels.slice(0, 3).join(', ')} and ${labels.length - 3} more` : labels.join(', '))

  // ---------------------------------------------------------------- what the snapshot holds
  const num = (v: unknown) => (typeof v === 'number' ? v.toLocaleString('en') : 'not stated')
  const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`
  /** what the one live region says (it stays mounted, so a screen reader hears each change): empty while the results
   *  are hidden */
  const live = $derived(!showing ? '' : searchFailed ? 'The search could not be read.' : !index ? 'Reading the search…' : total === 0 ? `No study, model or entity matches “${q.trim()}”.` : plural(total, 'result', 'results'))
  const KIND_WORDS: Record<string, [string, string]> = { ptm_site: ['site', 'sites'], transcript: ['mRNA', 'mRNA'], protein: ['protein', 'proteins'] }
  const entityKinds = $derived.by(() => {
    if (!entities) return null
    const n = new Map<string, number>()
    for (const e of entities) n.set(e.entity_kind, (n.get(e.entity_kind) ?? 0) + 1)
    return [...n].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).map(([k, c]) => plural(c, ...(KIND_WORDS[k] ?? [k.replaceAll('_', ' '), k.replaceAll('_', ' ')]))).join(', ')
  })
  const modelsOf = (key: string) => runs?.filter((r) => r.study_key === key).length ?? 0
  const withModel = $derived(studies && runs ? studies.filter((s) => modelsOf(s.study_key) > 0).length : null)
  /** the PhosKinTime versions the models were fitted with, as their bundles state them */
  const fittedWith = $derived([...new Set((runs ?? []).map((r) => r.producer?.phoskintime_version).filter((v): v is string => typeof v === 'string'))].sort())
  const section = (key: string) => a.sections[key] ?? null
  const count = (key: string, field: string) => section(key)?.[field]
  /** the rest of what the snapshot holds, each in words with its kind; an empty section by its own sentence */
  const also = $derived.by(() => {
    const out: string[] = []
    /** a count in words; one atlas.json does not state is said to be so, never 0 */
    const c = (s: Record<string, unknown>, k: string, one: string, many: string) => (typeof s[k] === 'number' ? plural(s[k] as number, one, many) : `${many} not stated`)
    for (const [key, s] of Object.entries(a.sections)) {
      if (key === 'export' || key === 'runs') continue
      const counts = Object.entries(s).filter(([k, v]) => k !== 'note' && typeof v === 'number') as [string, number][]
      if (counts.every(([, v]) => v === 0)) {
        if (s.note) out.push(String(s.note))
        continue
      }
      if (key === 'derived') out.push(`${c(s, 'curves', 'curve', 'curves')} derived by ptmcurve, from ${c(s, 'sources', 'source', 'sources')}`)
      else if (key === 'network') out.push(`${c(s, 'networks', 'network', 'networks')} (ptmweave): ${c(s, 'nodes', 'node', 'nodes')}, ${c(s, 'edges', 'edge', 'edges')}`)
      else if (key === 'forge') out.push(c(s, 'releases', 'ChronosForge release record', 'ChronosForge release records'))
      else out.push(`${key}: ${counts.map(([k, v]) => `${v.toLocaleString('en')} ${k.replaceAll('_', ' ')}`).join(', ')}`)
    }
    if (a.similarity) {
      // the curves of the index by kind: measured, derived (ptmcurve) and model; only the index is the atlas's
      const rows = new Map<string, number>()
      for (const p of a.similarity.pools) rows.set(p.kind, (rows.get(p.kind) ?? 0) + p.rows)
      const order = ['measured', 'derived', 'model']
      const named = [...rows].filter(([, n]) => n > 0).sort(([x], [y]) => (order.indexOf(x) + 1 || 99) - (order.indexOf(y) + 1 || 99) || x.localeCompare(y))
      const kinds = named.map(([k, n]) => `${n.toLocaleString('en')} ${k === 'derived' ? 'derived (ptmcurve)' : k}`)
      const all = named.reduce((t, [, n]) => t + n, 0)
      if (kinds.length) out.push(`${kinds.length > 1 ? `${kinds.slice(0, -1).join(', ')} and ${kinds.at(-1)}` : kinds[0]} ${all === 1 ? 'curve' : 'curves'} in the similarity index (computed by the atlas)`)
    }
    return out
  })

  // ---------------------------------------------------------------- studies
  function line(s: Study): string {
    return [
      s.condition,
      s.value_type ? `${s.value_type.replaceAll('_', ' ')}${s.units ? ` (${s.units})` : ''}` : null,
      s.layers?.length ? s.layers.map((l) => l.replaceAll('_', ' ')).join(', ') : null,
      typeof s.n_entities === 'number' ? plural(s.n_entities, 'entity', 'entities') : null,
      typeof s.n_measurements === 'number' ? plural(s.n_measurements, 'measured value', 'measured values') : null,
    ].filter((x): x is string => !!x).join(' · ')
  }

  // ---------------------------------------------------------------- cite this snapshot
  const cited = $derived(cff ? citation(cff) : '')
  const cffUrl = $derived(atlas.snap.has('CITATION.cff') ? atlas.snap.url('CITATION.cff') : null)
  const dois = $derived((cff?.identifiers ?? []).filter((i) => i.type === 'doi' && i.value))
  let citeEl: HTMLElement | undefined = $state()
  function copy(text: string, what: string) {
    const written = navigator.clipboard?.writeText(text) ?? Promise.reject(new Error('this browser gives the page no clipboard'))
    written.then(
      () => (app.toast = `${what} copied`),
      (e) => (app.toast = `${what} could not be copied: ${(e as Error).message}`),
    )
  }
  function toCite() {
    citeEl?.scrollIntoView({ block: 'start' })
    citeEl?.focus({ preventScroll: true })
  }

  // ---------------------------------------------------------------- data sources
  let sources = $state(false)
  /** the licence records the drawer's own list leaves out (it lists the studies', the runs' and the networks') */
  const otherRecords = $derived<LicenceRecord[]>(a.licences.filter((l) => !['study', 'run', 'network'].includes(l.scope)))
</script>

<svelte:window onpointerdown={outside} />

<div class="home">
  <header class="hero">
    <h1>Public PTM time courses, and the models fitted to them</h1>
    <p>Measured values from public studies, the curves ptmcurve derived from them, and PhosKinTime models you can open and move.</p>
    <p class="sub">Snapshot <code>{a.snapshot}</code> · {a.files.length} files, {(a.bytes / 1e6).toFixed(1)} MB · each file checked against its sha256 in your browser when it is downloaded</p>
  </header>

  {#each errors as e, i (i)}<div class="alert" role="alert">{e}</div>{/each}

  <!-- svelte-ignore a11y_no_static_element_interactions (the box and its results share the arrow keys and Escape; the input and the links take the keyboard) -->
  <div class="search" bind:this={box} {onkeydown} {onfocusout}>
    <form role="search" {onsubmit}>
      <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.6-3.6" /></svg>
      <input id="search" bind:this={input} type="search" bind:value={q} oninput={() => (shown = true)} onclick={() => (shown = true)} placeholder="Search studies, models and entities" aria-label="Search studies, models and entities" aria-controls={showing ? 'search-results' : undefined} autocomplete="off" spellcheck="false" data-testid="search" />
      <kbd aria-hidden="true">/</kbd>
    </form>
    {#if showing}
      <div id="search-results" class="results" role="region" aria-label="Search results" data-testid="search-results">
        {#if searchFailed}
          <p class="state">The search could not be read (see above).</p>
        {:else if !index}
          <p class="state">Reading the search…</p>
        {:else if total === 0}
          <p class="state">No study, model or entity matches “{q.trim()}”.</p>
        {:else}
          {#each groups as g (g.group)}
            {#if g.hits.length}
              <section data-testid="hits-{g.group}" aria-labelledby="hits-{g.group}-h">
                <h3 class="mh" id="hits-{g.group}-h">{HEAD[g.group]}</h3>
                <ul>
                  {#each g.hits as h (h.item.id)}
                    <li data-testid="hit">
                      {#if h.item.href}
                        <a class="r" href={h.item.href}>
                          <b>{h.item.label}</b>
                          {#if g.group === 'model'}
                            <span class="kind">{h.item.what} · fits {h.fits.length ? fits(h.fits.map((f) => f.label)) : plural(h.item.holds.length, 'entity', 'entities')}</span>
                          {:else if h.item.what}<span class="kind">{h.item.what}</span>{/if}
                          {#if g.group === 'entity'}<span class="go">Explore in {h.item.model} →</span>{/if}
                        </a>
                      {:else}
                        <span class="r none"><b>{h.item.label}</b> {#if h.item.what}<span class="kind">{h.item.what}</span>{/if} <span class="go">{h.item.nowhere}</span></span>
                      {/if}
                    </li>
                  {/each}
                </ul>
                {#if g.total > g.hits.length}<p class="more">{g.total - g.hits.length} more: type more of the name</p>{/if}
              </section>
            {/if}
          {/each}
        {/if}
      </div>
    {/if}
    <p class="visually-hidden" role="status" data-testid="search-status">{live}</p>
  </div>

  <section class="block" aria-labelledby="h-holds">
    <div class="head">
      <h2 id="h-holds">What this snapshot holds</h2>
      <button type="button" aria-haspopup="dialog" onclick={() => (sources = true)} data-testid="data-sources-open">Data sources</button>
    </div>
    <div class="tiles">
      <div class="tile" data-testid="count">
        <b data-count="studies">{num(count('export', 'studies'))}</b> <span>studies</span>
        {#if withModel !== null}<small>{withModel} with a model</small>{/if}
      </div>
      <div class="tile" data-testid="count">
        <b data-count="models">{num(count('runs', 'runs'))}</b> <span>models</span>
        {#if fittedWith.length}<small>fitted with PhosKinTime {fittedWith.join(', ')}</small>{/if}
      </div>
      <div class="tile" data-testid="count">
        <b data-count="entities">{num(count('export', 'entities'))}</b> <span>entities</span>
        {#if entityKinds}<small>{entityKinds}</small>{/if}
      </div>
      <div class="tile" data-testid="count">
        <b data-count="measured">{num(count('export', 'measurements'))}</b> <span>measured values</span>
        <small>from ChronosPTM’s public export</small>
      </div>
    </div>
    {#if section('export')?.note || section('runs')?.note}<p class="lede">{[section('export')?.note, section('runs')?.note].filter(Boolean).join(' ')}</p>{/if}
    {#if also.length}<p class="lede also" data-testid="also">Also in this snapshot: {also.join(' · ')}.</p>{/if}
  </section>

  <section class="block" aria-labelledby="h-studies">
    <h2 id="h-studies">Studies</h2>
    {#if !studies}
      {#if !errors.length}<p class="muted" role="status">Reading the studies…</p>{/if}
    {:else if !studies.length}
      <p class="empty">{section('export')?.note ?? 'This snapshot holds no study.'}</p>
    {:else}
      <div class="scards">
        {#each studies as s (s.study_key)}
          {@const m = modelsOf(s.study_key)}
          <article class="scard" data-testid="study-card" aria-labelledby="study-{s.study_key}">
            <div class="k">{s.study_key}</div>
            <h3 id="study-{s.study_key}">{s.name ?? s.study_key}</h3>
            {#if line(s)}<p class="line">{line(s)}</p>{/if}
            <div class="foot">
              <span class="chip">{s.license ?? 'licence not stated'}</span>
              <span class="muted">{m ? plural(m, 'model', 'models') : 'no model'}</span>
              <a class="button" href={href('study', s.study_key)}>Open study <span aria-hidden="true">→</span></a>
            </div>
          </article>
        {/each}
      </div>
    {/if}
  </section>

  <section class="block" id="cite" tabindex="-1" bind:this={citeEl} aria-labelledby="h-cite">
    <h2 id="h-cite">Cite this snapshot</h2>
    <div class="box cite" data-testid="cite">
      {#if cff === undefined}
        <p class="muted" role="status">Reading CITATION.cff…</p>
      {:else if cff}
        <div class="row">
          <p class="citation" data-testid="citation">{cited}</p>
          <div class="actions">
            <button type="button" onclick={() => copy(cited, 'The citation')}>Copy citation</button>
            {#if cffUrl}<a class="button" href={cffUrl} download="CITATION.cff">CITATION.cff</a>{/if}
            <button type="button" onclick={() => copy(bibtex(cff!), 'BibTeX')}>Copy BibTeX</button>
          </div>
        </div>
        <p class="how">
          Cite the snapshot and every study whose data you use{#if dois.length}:
            {#each dois as d, i (d.value)}{i ? ', ' : ''}<a href="https://doi.org/{d.value}" rel="noopener noreferrer" target="_blank">doi:{d.value}</a>{d.description ? ` (${d.description})` : ''}{/each}{/if}.
          The snapshot is a compilation: each study, run, network and figure keeps its own licence (Data sources){cff.license ? `; the snapshot’s CITATION.cff states ${cff.license}` : ''}.
        </p>
      {:else}
        <p class="empty">The snapshot has no CITATION.cff: cite every study whose data you use (Data sources lists them).</p>
      {/if}
    </div>
  </section>
</div>

<footer class="foot-bar" data-testid="site-footer">
  <span>chronosptm atlas {__APP_VERSION__} · snapshot <code>{a.snapshot}</code></span>
  <span class="grow"></span>
  <button type="button" class="link" onclick={toCite}>Cite this snapshot</button>
  {#if cffUrl}<a href={cffUrl} download="CITATION.cff">CITATION.cff</a>{/if}
  <button type="button" class="link" aria-haspopup="dialog" onclick={() => (sources = true)}>Data sources</button>
  <span>Licences: the site MIT · <a href="./THIRD_PARTY-LICENSES.txt">Third-party licences</a> · each study, run and network its own (Data sources)</span>
</footer>

<DataSources {atlas} bind:open={sources} sub="snapshot {a.snapshot}" studies={(studies ?? []).map((s) => s.study_key)} runs={(runs ?? []).map((r) => r.run_id)}>
  {#if otherRecords.length}
    <section class="ds" aria-labelledby="ds-other">
      <h3 id="ds-other">The other licence records</h3>
      <ul class="records">
        {#each otherRecords as r (`${r.scope} ${r.key}`)}
          <li data-testid="licence-record">
            <b>{r.scope} {r.key}</b>: licence {r.license ?? 'not stated'}{r.attribution ? `; attribution: ${r.attribution}` : ''}{#if r.doi}; <a href="https://doi.org/{r.doi}" rel="noopener noreferrer" target="_blank">doi:{r.doi}</a>{/if}
          </li>
        {/each}
      </ul>
    </section>
  {/if}
  <section class="ds" aria-labelledby="ds-left" data-testid="left-out">
    <h3 id="ds-left">Left out, and why</h3>
    <p class="how">Counts only: what was left out is not written to the snapshot, not even its name.</p>
    {#if a.left_out.length}
      <table class="left">
        <thead><tr><th scope="col">section</th><th scope="col" class="n">count</th><th scope="col">reason</th></tr></thead>
        <tbody>
          {#each a.left_out as x, i (i)}
            <tr data-testid="left-out-row"><td>{x.section}</td><td class="n">{x.count.toLocaleString('en')}</td><td>{x.reason}</td></tr>
          {/each}
        </tbody>
      </table>
    {:else}
      <p class="muted">Nothing was left out.</p>
    {/if}
  </section>
  <section class="ds" aria-labelledby="ds-browser">
    <h3 id="ds-browser">This browser</h3>
    <dl class="kv">
      <dt>cross-origin isolated</dt><dd data-testid="coi">{site.caps ? (site.caps.crossOriginIsolated ? 'yes' : 'no') : '…'}</dd>
      <dt>service worker</dt><dd data-testid="sw">{site.sw ? (site.sw.registered ? `registered${site.sw.coi ? ', adds COOP/COEP' : ', without COOP/COEP (?coi=0)'}` : `not registered: ${site.sw.error ?? 'unknown'}`) : 'not used (development build)'}</dd>
    </dl>
  </section>
</DataSources>

<style>
  .home { max-width: 1180px; margin: 0 auto; }
  .hero h1 { font-size: 1.65rem; margin: 6px 0 6px; letter-spacing: -0.01em; }
  .hero p { margin: 0; color: var(--atlas-ink-2); }
  .hero .sub { margin-top: 4px; font-size: var(--pkv-text-sm); color: var(--atlas-ink-3); }

  /* the search: a box under the heading; its results open below it, over the page */
  .search { position: relative; max-width: 680px; margin: var(--pkv-space-4) 0 var(--pkv-space-5); }
  .search form { display: flex; align-items: center; gap: 8px; background: var(--atlas-surface); border-radius: 11px; padding: 0 12px; box-shadow: inset 0 0 0 1px var(--atlas-border-strong); }
  .search form:focus-within { box-shadow: inset 0 0 0 2px var(--atlas-accent); }
  .icon { width: 18px; height: 18px; flex: none; fill: none; stroke: var(--atlas-ink-3); stroke-width: 2; stroke-linecap: round; }
  #search { flex: 1; min-width: 0; border: 0; background: transparent; color: var(--atlas-ink); font-size: 1rem; padding: 11px 0; outline: none; }
  kbd { font: inherit; font-size: var(--pkv-text-xs); color: var(--atlas-ink-3); background: var(--atlas-surface-2); border-radius: 5px; padding: 0 6px; box-shadow: inset 0 0 0 1px var(--atlas-border); }
  .results { position: absolute; z-index: 20; left: 0; right: 0; top: calc(100% + 6px); background: var(--atlas-surface); border: 1px solid var(--atlas-border-strong); border-radius: 12px; box-shadow: 0 10px 30px color-mix(in srgb, var(--atlas-ink) 18%, transparent); padding: 8px; }
  .results ul { list-style: none; margin: 0; padding: 0; }
  .mh { margin: 0; padding: 6px 8px 4px; font-size: 11px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: var(--atlas-ink-3); }
  .r { display: flex; align-items: baseline; gap: 10px; padding: 7px 8px; border-radius: 8px; font-size: var(--pkv-text-sm); color: var(--atlas-ink); text-decoration: none; min-width: 0; }
  a.r:hover, a.r:focus-visible { background: var(--atlas-accent-soft); outline: none; }
  .r b { flex: none; }
  .r .kind { font-size: var(--pkv-text-xs); color: var(--atlas-ink-3); min-width: 0; overflow-wrap: anywhere; }
  .r .go { margin-left: auto; flex: none; font-size: var(--pkv-text-xs); color: var(--atlas-accent); font-weight: 700; white-space: nowrap; }
  .r.none .go { color: var(--atlas-ink-3); font-weight: 400; white-space: normal; text-align: right; flex: 0 1 auto; }
  .state, .more { margin: 0; padding: 6px 8px; font-size: var(--pkv-text-sm); color: var(--atlas-ink-2); }
  .more { font-size: var(--pkv-text-xs); color: var(--atlas-ink-3); }

  .head { display: flex; align-items: center; gap: var(--pkv-space-3); margin: 0 0 var(--pkv-space-2); }
  .head h2 { font-size: 1.1rem; margin: 0; }
  .head button { margin-left: auto; }
  .tiles { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin: 0 0 var(--pkv-space-2); }
  .tile { background: var(--atlas-surface); border: 1px solid var(--atlas-border); border-radius: 12px; padding: 12px 16px; min-width: 0; }
  .tile b { display: block; font-size: 1.6rem; font-variant-numeric: tabular-nums; letter-spacing: -0.01em; }
  .tile span { color: var(--atlas-ink-2); font-size: var(--pkv-text-sm); }
  .tile small { display: block; color: var(--atlas-ink-3); font-size: var(--pkv-text-xs); margin-top: 2px; }
  .also { margin-top: var(--pkv-space-2); }

  .scards { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
  .scard { background: var(--atlas-surface); border: 1px solid var(--atlas-border); border-radius: 12px; padding: 13px 16px; display: flex; flex-direction: column; gap: 6px; min-width: 0; }
  .scard .k { font-size: var(--pkv-text-xs); color: var(--atlas-ink-3); overflow-wrap: anywhere; }
  .scard h3 { margin: 0; font-size: 1rem; overflow-wrap: anywhere; }
  .scard .line { margin: 0; color: var(--atlas-ink-2); font-size: var(--pkv-text-sm); }
  .scard .foot { display: flex; align-items: center; gap: 8px; margin-top: 2px; }
  .scard .foot .muted { font-size: var(--pkv-text-sm); }
  .scard .foot .button { margin-left: auto; }

  #cite:focus { outline: none; }
  .cite { display: flex; flex-direction: column; gap: 8px; }
  .cite .row { display: flex; align-items: center; gap: var(--pkv-space-4); }
  .citation { margin: 0; flex: 1; min-width: 0; color: var(--atlas-ink-2); font-size: var(--pkv-text-sm); overflow-wrap: anywhere; }
  .cite .actions { display: flex; gap: 8px; flex: none; }
  .how { margin: 0; color: var(--atlas-ink-3); font-size: var(--pkv-text-xs); line-height: 1.45; overflow-wrap: anywhere; }
  .how a, .foot-bar span a { text-decoration: underline; text-underline-offset: 2px; }

  /* in the content's column, as wide as it */
  .foot-bar { max-width: 1180px; margin-left: auto; margin-right: auto; display: flex; flex-wrap: wrap; align-items: center; gap: 6px 16px; margin-top: var(--pkv-space-5); padding-top: var(--pkv-space-3); border-top: 1px solid var(--atlas-border); color: var(--atlas-ink-2); font-size: var(--pkv-text-sm); }
  .foot-bar .grow { flex: 1; }
  /* its links and buttons that stand alone read alike: accent, bold, underlined on hover */
  .foot-bar .link, .foot-bar > a { padding: 0; background: transparent; color: var(--atlas-accent); font-weight: 700; border-radius: 4px; text-decoration: none; }
  .foot-bar .link:hover, .foot-bar > a:hover { box-shadow: none; text-decoration: underline; text-underline-offset: 2px; }

  /* Home's own sections of its Data sources drawer, as the drawer's own look */
  .ds { display: flex; flex-direction: column; gap: 6px; }
  .ds h3 { margin: 0; font-size: 11px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: var(--atlas-ink-3); }
  .ds .records { margin: 0; padding: 0; list-style: none; }
  .ds .records li { padding: 5px 0; border-top: 1px solid var(--atlas-border); overflow-wrap: anywhere; }
  .left { border-collapse: collapse; width: 100%; font-size: var(--pkv-text-xs); }
  .left th, .left td { text-align: left; vertical-align: top; padding: 4px 6px 4px 0; border-top: 1px solid var(--atlas-border); }
  .left th { color: var(--atlas-ink-2); font-weight: 700; }
  .left .n { text-align: right; padding-right: 10px; font-variant-numeric: tabular-nums; }
</style>
