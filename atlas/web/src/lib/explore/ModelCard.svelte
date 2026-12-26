<script lang="ts">
  // The Model card: what the Run page showed, in a drawer of the Explorer. The fit as the run card states it (its
  // status, and its objective only if the card stores one); provenance (who fitted it, when, from which data, under
  // which licence); how the atlas checked its compiled model (parity.json: the points compared, the tolerance, the
  // result); every file of the run as atlas.json lists it, with its sha256, how this visit read it, and a download of the
  // file as stored; and the run's own texts (mechanism, run spec, data licence, the whole run card).
  import type { Atlas } from '../data/atlas'
  import type { FileEntry, RunEntry } from '../data/types'
  import { readWords } from '../data/reads'
  import { licenceWords, SEP } from '../data/sources'
  import { fitWords, fmtDistance } from '../data/words'
  import type { Knobs, Parity } from '../engine/types'
  import { href } from '../route.svelte'
  import { site } from '../state.svelte'
  import Drawer from '../ui/Drawer.svelte'
  import { httpsUrl } from '../ui/links'

  let { atlas, run, parity, knobs, phase, why = null, open = $bindable(false) }: {
    atlas: Atlas
    run: RunEntry
    /** the run's engine/parity.json; null where the snapshot holds none */
    parity: Parity | null
    knobs: Knobs | null
    /** whether this browser runs the model: being opened, runs (the Explorer simulates it), or not (its stored curves) */
    phase: 'opening' | 'runs' | 'unavailable'
    /** why it does not run here, as the Explorer says it */
    why?: string | null
    open?: boolean
  } = $props()
  /** what parity showed, apart from whether this browser runs the model: only a model that ran here is said to be simulated */
  const here = $derived(
    phase === 'runs'
      ? 'this browser runs the compiled model: the Explorer’s curves are simulated by the atlas (sbmlsim-core 0.106.0)'
      : phase === 'opening'
        ? 'the compiled model is being opened in this browser'
        : `this browser does not run it, so the Explorer draws the run’s stored curves${why ? `: ${why.replace(/[.!?]+$/, '')}` : ''}`,
  )

  const card = $derived(run.card ?? {})
  const scalar = (v: unknown): v is string | number | boolean => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'

  // ------------------------------------------------------------ the fit, as the run card states it
  const fit = $derived((card.fit_status ?? null) as Record<string, unknown> | null)
  const fitSays = $derived(fitWords(fit))
  /** ticked only where the card states that it converged, or a status with unconverged false */
  const fitOk = $derived(fit?.converged === true || (fit?.unconverged === false && fit?.converged !== false && typeof fit.status === 'string' && !/not converged/.test(fit.status)))
  const fitStored = $derived(Object.entries(fit ?? {}).filter(([, v]) => scalar(v) || v === null))
  const objective = $derived.by(() => {
    const v = fit?.objective ?? card.objective
    return scalar(v) ? String(v) : null
  })

  // ------------------------------------------------------------ provenance
  const producer = $derived((run.producer ?? card.producer ?? {}) as Record<string, unknown>)
  const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
  const registered = $derived(str(card.registered_utc)?.slice(0, 10) ?? null)
  const dataRef = $derived((run.data_ref ?? card.data_ref ?? {}) as Record<string, unknown>)
  const model = $derived((card.bundle?.model ?? {}) as Record<string, unknown>)
  const vis = $derived(atlas.json.viewers?.phoskintime_vis ?? null)
  const licence = $derived(atlas.licence('run', run.run_id) ?? null)
  const description = $derived(
    [
      str(model.description) ?? 'The run card describes no model',
      str(model.model_id) ? `Model ${model.model_id}${str(model.variant) ? `, ${model.variant}` : ''}` : null,
      knobs ? `${knobs.parameters.length} parameters in knobs.json` : null,
    ].filter((x): x is string => !!x).map((x) => (/[.!?]$/.test(x) ? x : `${x}.`)).join(' '),
  )
  const fittedBy = $derived(
    [`PhosKinTime ${str(producer.phoskintime_version) ?? '(version not stated)'}`, str(producer.bundle_writer_version) ? `bundle writer ${producer.bundle_writer_version}` : null].filter(Boolean).join(' · '),
  )
  /** PhosKinTime's DOI and repository, as the producer record states them: a link only where it is an absolute https URL
   *  (ui/links.ts), else its text */
  const links = $derived(
    [
      str(producer.doi) ? { href: httpsUrl(`https://doi.org/${producer.doi}`), text: `doi:${producer.doi}` } : null,
      str(producer.repository) ? (httpsUrl(producer.repository) ? { href: httpsUrl(producer.repository), text: 'source' } : { href: null, text: `source ${producer.repository}` }) : null,
    ].filter((x): x is { href: string | null; text: string } => x !== null),
  )
  const bundleUrl = $derived(httpsUrl(run.bundle.url))
  const visDemo = $derived(httpsUrl(vis?.demo))
  const dataWords = $derived(
    [
      scalar(dataRef.n_records) ? ` · ${dataRef.n_records} records` : '',
      str(dataRef.source) ? ` from ${dataRef.source}` : '',
      str(dataRef.api_version) ? ` (API ${dataRef.api_version})` : '',
    ].join(''),
  )

  // ------------------------------------------------------------ the files: every one of runs/<run_id>/, as atlas.json lists it
  const dir = $derived(`runs/${run.run_id}/`)
  const GROUPS: [string, string][] = [
    ['', 'The run'],
    ['petab/v2/', 'PEtab v2 problem'],
    ['petab/v1/', 'PEtab v1 problem'],
    ['engine/', 'The engine: the fitted model compiled and checked by the atlas'],
  ]
  const groupOf = (rel: string) => {
    const m = GROUPS.slice(1).find(([p]) => rel.startsWith(p))
    return m ? m[0] : rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/') + 1) : ''
  }
  const files = $derived(atlas.json.files.filter((f) => f.path.startsWith(dir)))
  const groups = $derived.by(() => {
    const by = new Map<string, FileEntry[]>()
    for (const f of files) {
      const g = groupOf(f.path.slice(dir.length))
      by.set(g, [...(by.get(g) ?? []), f])
    }
    const known = GROUPS.map(([p]) => p)
    return [...known.filter((p) => by.has(p)), ...[...by.keys()].filter((p) => !known.includes(p)).sort()].map((p) => ({ prefix: p, label: GROUPS.find(([q]) => q === p)?.[1] ?? p, files: by.get(p)! }))
  })
  const size = (n: number) => (n < 1000 ? `${n} B` : n < 1e6 ? `${(n / 1e3).toFixed(1)} kB` : `${(n / 1e6).toFixed(1)} MB`)
  const base = (p: string) => p.split('/').pop()!
  /** the names two files of the run share (petab/v1 and v2 problem.yaml): downloaded with their folder in the name */
  const shared = $derived(new Set(files.map((f) => base(f.path)).filter((n, i, all) => all.indexOf(n) !== i)))
  const saveAs = (rel: string) => (shared.has(base(rel)) ? rel.replaceAll('/', '_') : base(rel))

  // ------------------------------------------------------------ the run's texts, read (and checked) when opened
  /** by path: null while it is read */
  let texts = $state<Record<string, string | null>>({})
  function read(path: string) {
    if (path in texts || !atlas.snap.has(path)) return
    texts[path] = null
    atlas.snap.text(path).then(
      (t) => (texts[path] = t),
      (e) => (texts[path] = `This file could not be read: ${(e as Error).message}`),
    )
  }
  const TEXTS = $derived([
    { id: 'mechanism', path: run.mechanism?.path, file: run.mechanism?.file, what: 'the mechanism' },
    { id: 'spec', path: `${dir}run_spec.toml`, file: 'run_spec.toml', what: 'the run spec' },
    { id: 'licence', path: `${dir}DATA_LICENSE.md`, file: 'DATA_LICENSE.md', what: 'the data licence' },
  ].filter((t): t is { id: string; path: string; file: string; what: string } => !!t.path && !!t.file && atlas.snap.has(t.path)))
</script>

<Drawer bind:open title="Model card" sub={run.run_id} close="Close the model card" testid="model-card-drawer">
  <p class="desc">{description}</p>
  <div class="badges">
    <span class="badge" class:ok={fitOk}>{fitOk ? '✓ ' : ''}{fitSays}</span>
    <span class="badge" class:ok={parity?.reproduces === true}>{parity?.reproduces === true ? '✓ reproduces the stored curves' : parity ? 'stored curves only: not reproduced' : 'stored curves only: never checked'}</span>
  </div>

  <section data-testid="card-fit" aria-labelledby="mc-fit">
    <h3 id="mc-fit">Fit</h3>
    <dl class="kv">
      <dt>status</dt>
      <dd data-testid="fit-words">{fitSays}</dd>
      <dt>objective</dt>
      <dd>{#if objective !== null}{objective} (as the run card states it){:else}not stated: the run card (RUN_CARD.json) states no objective{/if}</dd>
      {#if fitStored.length}
        <dt>as stored</dt>
        <dd>{fitStored.map(([k, v]) => `${k.replaceAll('_', ' ')} ${v === null ? 'not stated' : v}`).join(' · ')}</dd>
      {/if}
    </dl>
  </section>

  <section data-testid="card-provenance" aria-labelledby="mc-prov">
    <h3 id="mc-prov">Provenance</h3>
    <dl class="kv">
      <dt>fitted by</dt>
      <dd>
        {fittedBy}
        {#if str(producer.git_commit)}<br />commit <span class="sha">{producer.git_commit}</span>{producer.git_dirty === true ? ' (with uncommitted changes)' : ''}{/if}
        {#if links.length}<br />{/if}
        {#each links as l, i (l.text)}{#if i}{SEP}{/if}{#if l.href}<a href={l.href} rel="noopener noreferrer" target="_blank">{l.text}</a>{:else}{l.text}{/if}{/each}
      </dd>
      <dt>registered</dt>
      <dd>{registered ?? 'not stated'}{scalar(card.card_version) ? ` · run card version ${card.card_version}` : ''}</dd>
      <dt>data</dt>
      <dd>
        <a href={href('study', run.study_key)}>{run.study_key}</a>{dataWords}
        {#if str(dataRef.records_sha256)}<br />records sha256 <span class="sha">{dataRef.records_sha256}</span>{/if}
      </dd>
      <dt>licence</dt>
      <dd>run {run.run_id}: {licenceWords(licence) ?? 'atlas.json holds no licence record of it'}{#if licence?.doi}{SEP}<a href="https://doi.org/{licence.doi}" rel="noopener noreferrer" target="_blank">doi:{licence.doi}</a>{/if}</dd>
      <dt>mechanism</dt>
      <dd>{run.mechanism?.file ?? 'not stated'}{#if run.mechanism?.sha256}<br />sha256 <span class="sha">{run.mechanism.sha256}</span>{/if}</dd>
    </dl>
  </section>

  <section data-testid="card-parity" aria-labelledby="mc-parity">
    <h3 id="mc-parity">How the model was checked</h3>
    {#if parity}
      <p class="how">The fitted SBML compiled by the atlas and simulated at every stored time, compared with the run’s stored trajectories: computed by the atlas (parity of the engine), engine/parity.json.</p>
      <dl class="kv">
        <dt>result</dt>
        <dd data-testid="parity-result">{parity.reproduces ? 'the compiled model reproduces the run’s stored trajectories within the tolerance below' : `the compiled model does not reproduce them: ${parity.reason ?? 'parity.json gives no reason'}`}</dd>
        <dt>in this browser</dt>
        <dd data-testid="parity-here">{here}</dd>
        <dt>points</dt>
        <dd>{parity.n_compared} points compared, {parity.n_failed} outside the tolerance, {parity.n_missing} missing, {parity.n_unmatched} series not matched</dd>
        <dt>tolerance</dt>
        <dd><code data-testid="parity-rule">{parity.rule ?? 'parity.json states no rule'}</code> · factor {parity.factor}, atol {parity.atol}, rtol {parity.rtol}{parity.tolerances ? ` (${parity.tolerances})` : ''}</dd>
        <dt>largest difference</dt>
        <dd>
          {fmtDistance(parity.max_abs_diff)}{parity.worst ? ` at ${[parity.worst.layer, parity.worst.protein, parity.worst.psite].filter(Boolean).join(' ')}, t = ${parity.worst.time} ${knobs?.time_unit ?? '(time unit not stated)'} (bound ${fmtDistance(parity.worst.bound)})` : ''}
        </dd>
        <dt>engine</dt>
        <dd>{parity.engine}{parity.compiler ? `, compiled by ${parity.compiler}` : ''}</dd>
        <dt>compared</dt>
        <dd>{parity.compared}</dd>
        {#if parity.unmatched.length}
          <dt>not matched</dt>
          <dd><ul class="plain">{#each parity.unmatched as u, i (i)}<li>{[u.layer, u.protein, u.psite].filter(Boolean).join(' ')} ({u.n}): {u.why}</li>{/each}</ul></dd>
        {/if}
      </dl>
    {:else}
      <p class="muted">Never checked: the snapshot holds no {run.engine ? `${run.engine}/parity.json` : 'engine'} for this run, so its model is not run here and the Explorer draws its stored trajectories.</p>
    {/if}
  </section>

  <section data-testid="card-bundle" aria-labelledby="mc-bundle">
    <h3 id="mc-bundle">Bundle</h3>
    <dl class="kv">
      <dt>file</dt>
      <dd>{run.bundle.file} · {size(run.bundle.bytes)}{run.bundle.embedded ? '' : ', not in the snapshot (larger than its embed limit)'}</dd>
      <dt>bundle id</dt>
      <dd><code>{run.bundle.bundle_id ?? 'not stated'}</code> · schema {run.bundle.bundle_schema ?? 'not stated'}</dd>
      {#if run.sbml?.length}
        <dt>SBML inside</dt>
        <dd>{run.sbml.map((s) => s.inside_bundle).join(', ')}</dd>
      {/if}
    </dl>
    {#if !run.bundle.embedded && run.bundle.url}
      <p class="how" data-testid="file-row-released">The bundle is the registry’s released file: {#if bundleUrl}<a href={bundleUrl} rel="noopener noreferrer">{run.bundle.file}</a>{:else}{run.bundle.file} ({run.bundle.url}){/if}, sha256 <span class="sha">{run.bundle.sha256}</span>.</p>
    {/if}
    {#if vis?.demo}<p class="how">To see the bundle’s own panels: download it and open it in {#if visDemo}<a href={visDemo} rel="noopener noreferrer" target="_blank">phoskintime-vis {vis.version ?? ''}</a>{:else}phoskintime-vis {vis.version ?? ''} ({vis.demo}){/if} (Open bundle).</p>{/if}
  </section>

  <section data-testid="card-files" aria-labelledby="mc-files">
    <h3 id="mc-files">Files</h3>
    <p class="how">Every file of the run as atlas.json lists it, with its sha256. The page reads a file only after it matched that sha256; a download is the file as stored: check it with <code>sha256sum</code>. Licence: {atlas.fileLicence(`${dir}RUN_CARD.json`)}.</p>
    {#each groups as g (g.prefix)}
      <h4>{g.label}</h4>
      <ul class="files">
        {#each g.files as f (f.path)}
          {@const rel = f.path.slice(dir.length)}
          <li data-testid="file-row" data-path={f.path}>
            <div class="frow">
              <span class="fname">{rel}</span>
              <span class="kind">{f.kind}</span>
              <span class="size">{size(f.bytes)}</span>
              <a class="dl" href={atlas.snap.url(f.path)} download={saveAs(rel)} aria-label="Download {rel}">Download</a>
            </div>
            <div class="sha"><span class="label">sha256</span> {f.sha256}</div>
            <div class="read" data-testid="file-read">{readWords(site.events, f.path)}</div>
          </li>
        {/each}
      </ul>
    {/each}
  </section>

  <section data-testid="card-texts" aria-labelledby="mc-texts">
    <h3 id="mc-texts">The run’s texts</h3>
    {#each TEXTS as t (t.id)}
      <details ontoggle={(e) => e.currentTarget.open && read(t.path)}>
        <summary><span>{t.file}</span> <span class="muted">{t.what}</span></summary>
        {#if typeof texts[t.path] === 'string'}<pre class="text" data-testid="text-{t.id}">{texts[t.path]}</pre>{:else}<p class="muted" role="status">Reading {t.file}…</p>{/if}
      </details>
    {/each}
    <details>
      <summary><span>RUN_CARD.json</span> <span class="muted">the whole run card, as runs.json holds it</span></summary>
      <pre class="text">{JSON.stringify(card, null, 1)}</pre>
    </details>
  </section>
</Drawer>

<style>
  .desc { margin: 0; color: var(--atlas-ink-2); }
  .badges { display: flex; flex-wrap: wrap; gap: 8px; }
  .badge { display: inline-flex; align-items: center; font-size: 11.5px; font-weight: 700; border-radius: 999px; padding: 2px 9px; white-space: nowrap; background: var(--atlas-change-soft); color: var(--atlas-ink); }
  .badge.ok { background: var(--atlas-accent-soft); color: var(--atlas-accent); }
  section { display: flex; flex-direction: column; gap: 6px; }
  h3 { margin: 0; font-size: 11px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: var(--atlas-ink-3); }
  h4 { margin: 6px 0 0; font-size: var(--pkv-text-sm); color: var(--atlas-ink); }
  .how { margin: 0; font-size: var(--pkv-text-xs); line-height: 1.4; color: var(--atlas-ink-2); }
  .kv { grid-template-columns: 9em 1fr; }
  .kv dt { color: var(--atlas-ink-3); font-weight: 400; }
  .plain { margin: 0; padding-left: 16px; }
  .files { margin: 0; padding: 0; list-style: none; }
  .files li { padding: 6px 0; border-top: 1px solid var(--atlas-border); }
  .frow { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: 2px 10px; align-items: baseline; }
  .fname { font-weight: 700; overflow-wrap: anywhere; }
  .kind { grid-column: 1; grid-row: 2; color: var(--atlas-ink-2); font-size: var(--pkv-text-xs); }
  .size { color: var(--atlas-ink-3); font-variant-numeric: tabular-nums; font-size: var(--pkv-text-xs); }
  .dl { font-weight: 700; color: var(--atlas-accent); }
  .sha { color: var(--atlas-ink-2); margin-top: 2px; }
  .sha .label { color: var(--atlas-ink-3); font-family: var(--pkv-font); }
  .read { color: var(--atlas-ink-3); font-size: var(--pkv-text-xs); }
  details summary { cursor: pointer; }
  details pre { margin: 6px 0 0; }
</style>
