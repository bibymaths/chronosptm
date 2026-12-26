<script lang="ts">
  // The Study page (#/study/<key>, v3 screen 04): the study's citation, licence and design (export/studies.parquet, its
  // conditions and its measured values); its models (runs.json), each with its distance to measured (computed by the
  // atlas, runs/distances.json; null is "no distance", never 0) and "Explore the model" when the atlas can run it (the
  // snapshot holds its engine's files and parity reproduced: explore/runnable.ts), else "stored curves only" with the
  // reason, a link to the same Explorer; the entities it measured (measured values only;
  // lib/study.ts); its files, each with its sha256 and a download; and its Data sources drawer: the study's provenance,
  // the files the page's values come from, and the ChronosForge record the gather configuration linked to it.
  import type { Atlas } from '../lib/data/atlas'
  import { P } from '../lib/data/atlas'
  import type { FileEntry, ForgeRelease, Row, RunEntry, Study } from '../lib/data/types'
  import { href } from '../lib/route.svelte'
  import { modelIndex } from '../lib/search'
  import { entityModels, fmtSize, kindWords, linkedReleases, measuredEntities, replicateWords, studyFiles, unitsApart } from '../lib/study'
  import { DISTANCE_WORDS, distanceLine, fitWords } from '../lib/data/words'
  import type { Parity } from '../lib/engine/types'
  import { exploreChoice } from '../lib/explore/runnable'
  import DataSources from '../lib/ui/DataSources.svelte'

  let { atlas, key }: { atlas: Atlas; key: string } = $props()

  /** A file the page reads beside the study's own tables: what it holds, null where the snapshot has none, or why it
   *  could not be read (said in words where its values would be). */
  function optional<T>(path: string, read: () => Promise<T>): Promise<T | null | Error> {
    return atlas.snap.has(path) ? read().catch((e: unknown) => (e instanceof Error ? e : new Error(String(e)))) : Promise.resolve(null)
  }
  function ok<T>(v: T | null | Error): T | null {
    return v instanceof Error ? null : v
  }

  async function load() {
    const [study, conds, meas, ents, runs] = await Promise.all([atlas.study(key), atlas.conditions(), atlas.measurementsOfStudy(key), atlas.entities(), atlas.runs()])
    const models = runs.runs.filter((r) => r.study_key === key)
    const [distances, forge, derived, idx, parities] = await Promise.all([
      models.length ? optional(P.distances, () => atlas.distances()) : Promise.resolve(null),
      optional(P.forge, () => atlas.forge()),
      optional(P.derivedSources, () => atlas.derivedSources()),
      models.length ? modelIndex(atlas).catch(() => null) : Promise.resolve(null),
      // each model's engine/parity.json, where it has one: whether the Explorer runs it
      Promise.all(models.map((r) => (r.engine ? optional(`${r.engine}/parity.json`, () => atlas.snap.json<Parity>(`${r.engine}/parity.json`)) : Promise.resolve(null)))),
    ])
    const sources = ok(derived)?.sources.filter((s) => s.study_key === key) ?? []
    const releases = linkedReleases(ok(forge)?.releases ?? [], key)
    return {
      study,
      conditions: conds.filter((c) => c.study_key === key),
      /** the conditions the measured values name, where the conditions table has no row */
      named: [...new Set(meas.map((m) => m.condition).filter((c): c is string => typeof c === 'string' && c !== ''))].sort(),
      replicates: [...new Set(meas.map((m) => m.replicate ?? '(none)'))].sort(),
      times: [...new Set(meas.map((m) => m.time))].sort((a, b) => a - b),
      timeUnits: [...new Set(meas.map((m) => m.time_unit ?? 'not stated'))],
      entities: measuredEntities(meas, ents),
      models,
      /** by model: the primary Explore, or its stored curves and why */
      choices: models.map((r, i) => exploreChoice(r, (p) => atlas.snap.has(p), parities[i])),
      distances,
      forge,
      releases,
      derived,
      sources,
      /** the model each entity opens; null where that could not be read (then no entity is said to have none) */
      best: models.length === 0 ? new Map<string, string>() : idx ? entityModels(idx, key) : null,
      files: studyFiles(atlas.json.files, { runs: models.map((r) => r.run_id), sources, forge: releases.length > 0 }),
    }
  }

  // ---------------------------------------------------------------- words for what the study's record states
  const PLURAL: Record<string, string> = { ptm_site: 'sites', transcript: 'mRNA', protein: 'proteins' }
  const layers = (s: Study) => (s.layers?.length ? s.layers.map((l) => PLURAL[l] ?? l.replaceAll('_', ' ')).join(', ') : 'not stated')
  const rowWords = (r: Row) => Object.entries(r).filter(([k, v]) => k !== 'study_key' && v !== null && v !== undefined).map(([k, v]) => `${k} ${String(v)}`).join(', ')
  function valueWords(s: Study): string {
    const type = `${s.value_type ?? 'value type not stated'}${s.value_type_declared === false ? ' (not declared by the source)' : ''}${s.input_value_type ? `, from ${s.input_value_type}` : ''}`
    return `${type} · units ${s.units ?? 'not stated'} · baseline time ${s.baseline_time ?? 'not stated'}`
  }
  const imputation = (s: Study) => (s.impute === true ? `the source imputed values; ${s.imputed_left_out ?? 'an unstated number of'} imputed values were left out of the export` : s.impute === false ? 'none' : 'not stated')

  // ---------------------------------------------------------------- a model, as runs.json states it
  const whyNot = (c: ReturnType<typeof exploreChoice>) => ('why' in c ? c.why : '')
  const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
  function described(r: RunEntry): string {
    const m = (r.card?.bundle?.model ?? {}) as Record<string, unknown>
    return [str(m.model_id) ? `Model ${m.model_id}${str(m.variant) ? `, ${m.variant}` : ''}` : 'The run card names no model', r.mechanism?.file ?? 'mechanism not stated'].join(' · ')
  }
  function fitted(r: RunEntry): string {
    const version = str(r.producer?.phoskintime_version) ?? str(r.card?.producer?.phoskintime_version)
    const registered = str(r.card?.registered_utc)?.slice(0, 10) ?? null
    return [`PhosKinTime ${version ?? '(version not stated)'}`, registered ? `registered ${registered}` : null, fitWords(r.card?.fit_status)].filter(Boolean).join(' · ')
  }

  // ---------------------------------------------------------------- a ChronosForge release, as its record states it
  /** a stored value in words: nothing stored is "not stated"; an object as `key value` pairs */
  const words = (v: unknown): string =>
    v === null || v === undefined
      ? 'not stated'
      : Array.isArray(v)
        ? v.map(words).join('; ')
        : typeof v === 'object'
          ? Object.entries(v as Record<string, unknown>).map(([k, x]) => `${k} ${typeof x === 'object' && x !== null ? `(${words(x)})` : words(x)}`).join(', ')
          : String(v)
  const label = (k: string) => k.replaceAll('_', ' ')
  /** what a release states besides its key, study, software, steps, files, record checksums and note, as stored */
  const OWN = ['key', 'study_key', 'study', 'software', 'steps', 'files', 'record_sha256', 'note']
  const rest = (f: ForgeRelease) => Object.entries(f).filter(([k]) => !OWN.includes(k))
  const entries = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.entries(v as Record<string, unknown>) : [])
  const list = (v: unknown) => (Array.isArray(v) ? (v as Record<string, unknown>[]) : [])
  const STEP_OWN = ['step', 'engine', 'profile', 'status', 'commands']

  // ---------------------------------------------------------------- the page
  let sources = $state(false)
  /** the entities shown before "Show all" */
  const FIRST = 10
  let allEntities = $state(false)
  /** the files the page's values come from, each listed in atlas.json with its sha256 */
  function valueFiles(models: number): { what: string; path: string }[] {
    return [
      { what: 'citation, licence, design and provenance', path: P.studies },
      { what: 'conditions', path: P.conditions },
      { what: 'time points, replicates and the entities measured', path: P.measurements },
      { what: 'the entities’ names', path: P.entities },
      { what: 'the models', path: P.runs },
      ...(models ? [{ what: 'distance to measured (computed by the atlas)', path: P.distances }] : []),
      { what: 'the ChronosForge record', path: P.forge },
      { what: 'the ptmcurve sources', path: P.derivedSources },
    ].filter((x) => atlas.snap.has(x.path))
  }
</script>

{#snippet file(f: FileEntry, base: string)}
  <li data-testid="file-row" data-path={f.path}>
    <div class="frow">
      <a href={atlas.snap.url(f.path)} download={f.path.split('/').pop()}>{f.path.slice(base.length)}</a>
      <span class="kind">{f.kind}</span>
      <span class="size">{fmtSize(f.bytes)}</span>
    </div>
    <div class="shaline"><span class="label">sha256</span> <span class="fsha">{f.sha256}</span></div>
  </li>
{/snippet}

{#snippet release(f: ForgeRelease, licence: string | null, i: number)}
  <article class="rel" data-testid="forge-release" aria-labelledby="forge-{i}">
    <h4 id="forge-{i}">release {f.key}</h4>
    <p class="how" data-testid="forge-licence">Its licence is the study’s: {licence ?? 'not stated'}. ChronosForge’s study record has no licence; the gather configuration links this release to {key}.</p>
    <dl class="kv">
      {#each rest(f) as [k, v] (k)}<dt>{label(k)}</dt><dd>{words(v)}</dd>{/each}
      {#if f.study}<dt>study record</dt><dd>{words(f.study)}</dd>{/if}
      {#if entries(f.software).length}
        <dt>software</dt>
        <dd><ul class="plain">{#each entries(f.software) as [k, v] (k)}<li>{k} {typeof v === 'object' && v !== null ? `(${words(v)})` : words(v)}</li>{/each}</ul></dd>
      {/if}
      {#if entries(f.record_sha256).length}
        <dt>record sha256</dt>
        <dd><ul class="plain">{#each entries(f.record_sha256) as [k, v] (k)}<li>{k} <span class="sha">{words(v)}</span></li>{/each}</ul></dd>
      {/if}
    </dl>
    {#if list(f.steps).length}
      <h5>Steps</h5>
      <ul class="steps">
        {#each list(f.steps) as st, j (j)}
          <li>
            <b>{words(st.step)}</b> · {words(st.engine)}{st.profile !== undefined ? ` · profile ${words(st.profile)}` : ''} · {words(st.status)}
            {#each list(st.commands) as c, n (n)}<code class="cmd">{String(c)}</code>{/each}
            {#each Object.entries(st).filter(([k]) => !STEP_OWN.includes(k)) as [k, v] (k)}<span class="more">{label(k)}: {words(v)}</span>{/each}
          </li>
        {/each}
      </ul>
    {/if}
    {#if list(f.files).length}
      <h5>Files of the release <span class="muted">(as its record lists them; not in this snapshot)</span></h5>
      <ul class="steps">
        {#each list(f.files) as x, j (j)}
          <li><b>{words(x.path)}</b> · {words(x.category)} · {typeof x.size_bytes === 'number' ? fmtSize(x.size_bytes) : 'size not stated'}<span class="more">sha256 <span class="sha">{words(x.sha256)}</span></span></li>
        {/each}
      </ul>
    {/if}
    {#if f.note}<p class="how">note: {String(f.note)}</p>{/if}
  </article>
{/snippet}

{#await load()}
  <p class="muted" role="status">Reading {key}…</p>
{:then d}
  <div class="study">
    <nav class="crumbs" aria-label="Breadcrumb"><a href="#/">Home</a> › study</nav>
    {#if !d.study}
      <header class="page-head"><h1>{key}</h1></header>
      <p class="empty">No study {key} in this snapshot’s public export.</p>
    {:else}
      {@const s = d.study}
      {@const apart = unitsApart(s?.time_unit ?? null, d.timeUnits)}
      <header class="head">
        <div class="title">
          <h1>{s.study_key}</h1>
          {#if s.name}<p class="sub">{s.name}</p>{/if}
        </div>
        <button type="button" aria-haspopup="dialog" onclick={() => (sources = true)} data-testid="data-sources-open">Data sources</button>
      </header>

      <div class="two">
        <section class="box" aria-labelledby="h-cite">
          <h2 id="h-cite">Citation and licence</h2>
          <dl class="kv">
            <dt>citation</dt>
            <dd data-testid="study-citation">{#if s.citation}{s.citation}{:else}<span class="muted">no citation was given</span> (the DOI and the source below are what the snapshot holds){/if}</dd>
            <dt>DOI</dt><dd>{#if s.doi}<a href="https://doi.org/{s.doi}" rel="noopener noreferrer" target="_blank">{s.doi}</a>{:else}not stated{/if}</dd>
            <dt>licence</dt><dd>{s.license ?? 'not stated'}{s.redistribute === true ? ' (values may be served)' : ''}</dd>
            <dt>source</dt><dd>{s.source ?? 'not stated'}</dd>
          </dl>
        </section>
        <section class="box" aria-labelledby="h-design">
          <h2 id="h-design">Design</h2>
          <dl class="kv">
            <dt>conditions</dt>
            <dd>{#if d.conditions.length}{d.conditions.map(rowWords).join(' · ')}{:else if d.named.length}{d.named.join(' · ')} (as the measured values name them){:else}one implicit condition (the conditions table has no row for this study){/if}</dd>
            <dt>time points</dt>
            <dd>{#if d.times.length}{d.times.join(', ')} {s.time_unit ?? '(time unit not stated)'}{s.time_unit_declared === false ? ' (time unit not declared by the source)' : ''}{apart === null ? '' : ` (the measured values: ${apart})`}{:else}none: the export holds no measured value of this study{/if}</dd>
            <dt>layers</dt><dd>{layers(s)}</dd>
            <dt>replicates</dt><dd>{replicateWords(d.replicates)}{s.replicates_kept === true ? ' · kept apart, not averaged' : ''}</dd>
            <dt>values</dt><dd>{valueWords(s)}</dd>
            <dt>imputation</dt><dd>{imputation(s)}</dd>
            <dt>disease (DOID)</dt><dd>{s.disease_doid ?? 'not stated'}</dd>
            <dt>condition</dt><dd>{s.condition ?? 'not stated'}</dd>
            <dt>readout</dt><dd>{s.readout ?? 'not stated'}</dd>
          </dl>
        </section>
      </div>

      <section class="block" aria-labelledby="h-models" data-testid="models">
        <h2 id="h-models">Models <span class="count">· {d.models.length} fitted to this study</span></h2>
        {#if d.models.length}
          <p class="how">
            {DISTANCE_WORDS}, from the run’s stored trajectories (runs/distances.json{d.distances instanceof Error ? `, which could not be read: ${d.distances.message}` : ''}); the points compared in brackets; the smaller, the closer.
            “Explore the model” runs it in your browser where the snapshot holds its engine’s files and the atlas’s compiled model reproduced the run’s stored trajectories (engine/parity.json); otherwise its stored curves open in the Explorer.
          </p>
          <div class="mcards">
            {#each d.models as r, i (r.run_id)}
              <article class="mcard" data-testid="model" aria-labelledby="model-{i}">
                <h3 id="model-{i}">{r.run_id}</h3>
                <p class="line">{described(r)}</p>
                <p class="line soft">{fitted(r)}</p>
                <p class="line" data-testid="model-distance">{distanceLine(d.distances, r.run_id)}</p>
                {#if r.entities}<p class="line soft">fits {r.entities.length} measured entity {r.entities.length === 1 ? 'id' : 'ids'}</p>{/if}
                <div class="act">
                  {#if d.choices[i].runs}
                    <a class="button primary" href={href('model', r.run_id)} aria-describedby="model-{i}" data-testid="explore">Explore the model <span aria-hidden="true">→</span></a>
                  {:else}
                    <p class="stored" data-testid="stored-only"><b>stored curves only</b>: {whyNot(d.choices[i])}. <a href={href('model', r.run_id)} aria-describedby="model-{i}">Its stored curves</a></p>
                  {/if}
                </div>
              </article>
            {/each}
          </div>
        {:else}
          <p class="empty">No public model is fitted to this study.</p>
        {/if}
      </section>

      <div class="two">
        <section class="box" aria-labelledby="h-ent" data-testid="entities">
          <h2 id="h-ent">Entities measured <span class="count">· {d.entities.length}</span></h2>
          <p class="how">measured values only (export/measurements.parquet): no derived (ptmcurve) or model curve is counted. An entity opens the Explorer of this study’s best model that fits it.</p>
          {#if d.entities.length}
            <table class="tbl">
              <thead><tr><th scope="col">entity</th><th scope="col">kind</th><th scope="col" class="n">values</th><th scope="col" class="n">missing (null)</th></tr></thead>
              <tbody>
                {#each allEntities ? d.entities : d.entities.slice(0, FIRST) as e (`${e.entity_id} ${e.entity_kind}`)}
                  {@const m = d.best?.get(e.entity_id)}
                  <tr data-testid="entity-row" data-entity={e.entity_id} data-kind={e.entity_kind}>
                    <td>
                      {#if m}<a href={href('model', m, { entity: e.entity_id })}>{e.label}</a>{:else}<span>{e.label}</span>{#if d.best}<span class="none">&nbsp;· no model of this study fits it</span>{/if}{/if}
                      {#if e.label !== e.entity_id}<small class="id">{e.entity_id}</small>{/if}
                    </td>
                    <td class="soft">{kindWords(e.entity_kind)}</td>
                    <td class="n">{e.values}</td>
                    <td class="n" class:zero={e.missing === 0}>{e.missing}</td>
                  </tr>
                {/each}
              </tbody>
            </table>
            {#if d.entities.length > FIRST && !allEntities}<button type="button" class="link" data-testid="show-all" onclick={() => (allEntities = true)}>Show all {d.entities.length} entities</button>{/if}
          {:else}
            <p class="empty">The export holds no measured value of this study.</p>
          {/if}
        </section>

        <section class="box" aria-labelledby="h-files" data-testid="files">
          <h2 id="h-files">Files</h2>
          <p class="how">Each as atlas.json lists it, with its sha256; a download is the file as stored (check it with <code>sha256sum</code>). The tables hold every public study’s values, not only this study’s.</p>
          <div role="region" aria-label="Files of this study">
            <ul class="files">
              {#each d.files.shared as f (f.path)}{@render file(f, '')}{/each}
            </ul>
            {#each d.files.models as g (g.run_id)}
              <details class="mfiles" data-testid="model-files-{g.run_id}">
                <summary>Files of {g.run_id} <span class="muted">· {g.files.length} · also in its Model card</span></summary>
                <ul class="files">
                  {#each g.files as f (f.path)}{@render file(f, `runs/${g.run_id}/`)}{/each}
                </ul>
              </details>
            {/each}
          </div>
        </section>
      </div>

      <DataSources {atlas} bind:open={sources} sub="study {key}" studies={[key]} runs={d.models.map((r) => r.run_id)} networks={false}>
        <section class="ds" aria-labelledby="ds-prov" data-testid="provenance">
          <h3 id="ds-prov">Provenance of {key}</h3>
          <dl class="kv">
            <dt>data origin</dt><dd data-testid="prov-origin">{s.data_origin ?? 'not stated'}</dd>
            <dt>digitisation uncertainty (absolute)</dt><dd>{s.digitization_uncertainty_abs ?? 'not stated'}</dd>
            <dt>baseline note</dt><dd>{s.baseline_note ?? 'none'}</dd>
            <dt>stored by ChronosPTM API</dt><dd data-testid="prov-api">{s.stored_by_api ?? 'not stated'}</dd>
            <dt>derived (ptmcurve)</dt>
            <dd>
              {#if d.derived instanceof Error}derived/sources.json could not be read: {d.derived.message}
              {:else if d.sources.length}{#each d.sources as x, i (x.key)}{i ? '; ' : ''}source {x.key}{x.ptmcurve_version ? `, ptmcurve ${x.ptmcurve_version}` : ''}, from a ptmcurve {x.origin === 'gallery' ? 'gallery page' : 'bundle'}{/each}
              {:else}no ptmcurve source of this study{/if}
            </dd>
          </dl>
          <h4>Where the page’s values come from</h4>
          <p class="how">Each file is listed in atlas.json with its sha256, and read only after it matched it.</p>
          <ul class="from">
            {#each valueFiles(d.models.length) as x (x.path)}
              <li data-testid="value-file">{x.what}: <b>{x.path}</b><br /><span class="label">sha256</span> <span class="sha">{atlas.snap.entry(x.path)?.sha256 ?? 'not listed in atlas.json'}</span></li>
            {/each}
          </ul>
        </section>
        <section class="ds" aria-labelledby="ds-forge" data-testid="forge">
          <h3 id="ds-forge">ChronosForge record</h3>
          {#if d.forge instanceof Error}
            <p class="bad">forge/releases.json could not be read: {d.forge.message}</p>
          {:else if !d.releases.length}
            <p data-testid="forge-none">no ChronosForge release is linked to this study</p>
            <p class="how">ChronosForge’s study record has no licence: a release is in the snapshot only when the gather configuration links it to a study, under that study’s licence.</p>
          {:else}
            {#each d.releases as f, i (f.key)}{@render release(f, s.license, i)}{/each}
          {/if}
        </section>
      </DataSources>
    {/if}
  </div>
{:catch e}
  <div class="alert" role="alert">{(e as Error).message}</div>
{/await}

<style>
  .study { max-width: 1180px; margin: 0 auto; }
  .head { display: flex; align-items: flex-end; gap: var(--pkv-space-3); margin: 2px 0 var(--pkv-space-3); }
  .head .title { min-width: 0; }
  .head h1 { font-size: 1.4rem; margin: 0; letter-spacing: -0.01em; overflow-wrap: anywhere; }
  .head .sub { margin: 2px 0 0; color: var(--atlas-ink-2); }
  .head button { margin-left: auto; flex: none; }
  .two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--pkv-space-3); align-items: start; }
  .two > .box { margin: 0; min-width: 0; }
  .box h2, .block h2 { font-size: 1.05rem; margin: 0 0 var(--pkv-space-2); }
  .count { color: var(--atlas-ink-3); font-weight: 400; font-size: var(--pkv-text-sm); }
  .kv { grid-template-columns: max-content minmax(0, 1fr); }
  .kv dt { color: var(--atlas-ink-3); font-weight: 400; }
  .kv dd a { color: var(--atlas-accent); text-decoration: underline; text-underline-offset: 2px; }
  .how { margin: 0 0 var(--pkv-space-2); color: var(--atlas-ink-3); font-size: var(--pkv-text-xs); line-height: 1.45; overflow-wrap: anywhere; }
  .soft { color: var(--atlas-ink-2); }

  /* the models: a card each, its button at its foot */
  .block { margin: var(--pkv-space-4) 0; }
  .mcards { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--pkv-space-3); }
  .mcard { display: flex; flex-direction: column; gap: 5px; min-width: 0; background: var(--atlas-surface); border: 1px solid var(--atlas-border); border-radius: 12px; padding: 13px 16px; }
  .mcard h3 { margin: 0; font-size: 1rem; overflow-wrap: anywhere; }
  .mcard .line { margin: 0; font-size: var(--pkv-text-sm); overflow-wrap: anywhere; }
  .act { margin-top: auto; padding-top: 6px; }
  /* the primary tonal button: filled with the accent */
  a.button.primary { display: inline-block; padding: 6px 14px; background: var(--atlas-accent); color: var(--atlas-accent-ink); }
  a.button.primary:hover { background: var(--atlas-accent); box-shadow: inset 0 0 0 2px var(--atlas-accent-ink); }
  .stored { margin: 0; font-size: var(--pkv-text-sm); color: var(--atlas-ink-2); }
  .stored a { color: var(--atlas-accent); font-weight: 700; }

  /* the entities measured */
  .tbl { width: 100%; border-collapse: collapse; font-size: var(--pkv-text-sm); }
  .tbl th, .tbl td { text-align: left; vertical-align: top; padding: 5px 8px 5px 0; border-top: 1px solid var(--atlas-border); }
  .tbl th { color: var(--atlas-ink-2); font-weight: 600; border-top: 0; }
  .tbl .n { text-align: right; padding-right: 0; font-variant-numeric: tabular-nums; }
  .tbl td.zero { color: var(--atlas-ink-3); }
  .tbl a { color: var(--atlas-accent); font-weight: 600; }
  .tbl .id { display: block; color: var(--atlas-ink-3); font-size: var(--pkv-text-xs); overflow-wrap: anywhere; }
  .none { color: var(--atlas-ink-3); font-size: var(--pkv-text-xs); }
  button.link { margin-top: 6px; padding: 0; background: transparent; color: var(--atlas-accent); }
  button.link:hover { box-shadow: none; text-decoration: underline; text-underline-offset: 2px; }

  /* the files: each with its kind, size and sha256 */
  .files { margin: 0; padding: 0; list-style: none; }
  .files li { padding: 5px 0; border-top: 1px solid var(--atlas-border); font-size: var(--pkv-text-sm); }
  .frow { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: 2px 10px; align-items: baseline; }
  .frow a { color: var(--atlas-accent); font-weight: 600; overflow-wrap: anywhere; }
  .kind { color: var(--atlas-ink-2); font-size: var(--pkv-text-xs); text-align: right; }
  .size { color: var(--atlas-ink-3); font-size: var(--pkv-text-xs); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .shaline { margin-top: 1px; color: var(--atlas-ink-2); font-family: ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace; font-size: 0.72rem; word-break: break-all; }
  .label { color: var(--atlas-ink-3); font-family: var(--pkv-font); font-size: var(--pkv-text-xs); }
  .mfiles { margin-top: 4px; border-top: 1px solid var(--atlas-border); }
  .mfiles summary { cursor: pointer; padding: 6px 0; font-size: var(--pkv-text-sm); font-weight: 600; }
  .mfiles summary .muted { font-weight: 400; }

  /* the study's own sections of its Data sources drawer, as the drawer's own look */
  .ds { display: flex; flex-direction: column; gap: 6px; }
  .ds h3 { margin: 0; font-size: 11px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: var(--atlas-ink-3); }
  .ds h4 { margin: 4px 0 0; font-size: var(--pkv-text-sm); }
  .ds h5 { margin: 4px 0 0; font-size: var(--pkv-text-xs); color: var(--atlas-ink-2); }
  .ds .how { margin: 0; }
  .ds .kv { font-size: var(--pkv-text-xs); }
  .from, .steps, .plain { margin: 0; padding: 0; list-style: none; }
  .from li, .steps li { padding: 5px 0; border-top: 1px solid var(--atlas-border); font-size: var(--pkv-text-xs); overflow-wrap: anywhere; }
  .rel { display: flex; flex-direction: column; gap: 6px; padding-top: 4px; }
  .cmd, .more { display: block; margin-top: 2px; }
  .cmd { font-size: 0.72rem; overflow-wrap: anywhere; }
  .more { color: var(--atlas-ink-2); }
  .bad { margin: 0; color: var(--pkv-bad-ink); }
</style>
