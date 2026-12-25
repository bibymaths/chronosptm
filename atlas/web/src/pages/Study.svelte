<script lang="ts">
  import type { Atlas } from '../lib/data/atlas'
  import { href } from '../lib/route.svelte'
  import Table, { type Col } from '../lib/ui/Table.svelte'
  import RivalsSection from '../lib/sections/RivalsSection.svelte'
  import MissesSection from '../lib/sections/MissesSection.svelte'

  let { atlas, key }: { atlas: Atlas; key: string } = $props()
  async function load() {
    const [study, conds, meas, ents, runs, forge, ds] = await Promise.all([atlas.study(key), atlas.conditions(), atlas.measurementsOfStudy(key), atlas.entities(), atlas.runs(), atlas.forge().catch(() => ({ releases: [], note: null })), atlas.derivedSources()])
    const fitted = runs.runs.filter((r) => r.study_key === key)
    const sources = ds.sources.filter((s) => s.study_key === key)
    const ids = [...new Set(meas.map((m) => `${m.entity_id}\u0000${m.entity_kind}`))].sort()
    const entities = ids.map((x) => {
      const [id, kind] = x.split('\u0000')
      const e = ents.find((y) => y.entity_id === id && y.entity_kind === kind)
      return { entity_id: id, entity_kind: kind, gene: e?.gene ?? null, n: meas.filter((m) => m.entity_id === id && m.entity_kind === kind).length, nulls: meas.filter((m) => m.entity_id === id && m.entity_kind === kind && m.value === null).length }
    })
    const files = atlas.json.files.filter((f) => f.path.startsWith('export/') || fitted.some((r) => f.path.startsWith(`runs/${r.run_id}/`)) || sources.some((s) => f.path === s.figure || (s.files ?? []).some((x) => x.path === f.path)))
    return {
      study,
      conds: conds.filter((c) => c.study_key === key),
      replicates: [...new Set(meas.map((m) => m.replicate ?? '(none)'))].sort(),
      times: [...new Set(meas.map((m) => m.time))].sort((a, b) => a - b),
      timeUnits: [...new Set(meas.map((m) => m.time_unit ?? 'not stated'))],
      entities,
      fitted,
      forge: forge.releases.filter((r) => r.study_key === key),
      sources,
      files,
    }
  }
  const entCols: Col[] = [{ key: 'entity_id', label: 'entity', href: (r) => (r.entity_kind === 'ptm_site' ? href('site', r.entity_id) : href('protein', r.entity_id)) }, { key: 'entity_kind', label: 'kind of entity' }, { key: 'gene', label: 'gene' }, { key: 'n', label: 'measured values', num: true }, { key: 'nulls', label: 'of them null', num: true }]
  const fileCols: Col[] = [{ key: 'path', label: 'file', href: (r) => atlas.snap.url(r.path) }, { key: 'kind', label: 'kind' }, { key: 'bytes', label: 'bytes', num: true }, { key: 'sha256', label: 'sha256', mono: true }]
  const condCols = (rows: Record<string, unknown>[]): Col[] => Object.keys(rows[0] ?? {}).map((k) => ({ key: k, label: k }))
</script>

{#await load()}
  <p class="muted" role="status">Reading {key}…</p>
{:then d}
  <nav class="crumbs" aria-label="Breadcrumb"><a href="#/">Home</a> › study</nav>
  {#if !d.study}
    <header class="page-head"><h1>{key}</h1></header>
    <p class="empty">No study {key} in this snapshot’s public export.</p>
  {:else}
    {@const s = d.study}
    <header class="page-head"><h1>{s.study_key}</h1><span class="sub">{s.name ?? ''}</span></header>
    <div class="grid2">
      <section class="box" aria-labelledby="h-cite">
        <h2 id="h-cite">Citation and licence</h2>
        <dl class="kv">
          <dt>citation</dt>
          <dd data-testid="study-citation">{#if s.citation}{s.citation}{:else}<span class="muted">no citation was given</span> (the DOI and the source below are what the snapshot holds){/if}</dd>
          <dt>DOI</dt><dd>{#if s.doi}<code>{s.doi}</code>{:else}not stated{/if}</dd>
          <dt>source</dt><dd>{s.source ?? 'not stated'}</dd>
          <dt>licence</dt><dd>{s.license ?? 'not stated'}{s.redistribute === true ? ' (values may be served)' : ''}</dd>
          <dt>disease (DOID)</dt><dd>{s.disease_doid ?? 'not stated'}</dd>
          <dt>condition</dt><dd>{s.condition ?? 'not stated'}</dd>
          <dt>readout</dt><dd>{s.readout ?? 'not stated'}</dd>
        </dl>
      </section>
      <section class="box" aria-labelledby="h-design">
        <h2 id="h-design">Design</h2>
        <dl class="kv">
          <dt>value type</dt><dd>{s.value_type ?? 'not stated'}{s.value_type_declared === false ? ' (not declared by the source)' : ''}{s.input_value_type ? `, from ${s.input_value_type}` : ''}</dd>
          <dt>units</dt><dd>{s.units ?? 'not stated'}</dd>
          <dt>time unit</dt><dd>{s.time_unit ?? 'not stated'} (measurements: {d.timeUnits.join(', ')})</dd>
          <dt>times</dt><dd>{d.times.join(', ')}</dd>
          <dt>baseline time</dt><dd>{s.baseline_time ?? 'not stated'}</dd>
          <dt>replicates</dt><dd>{d.replicates.join(', ')}{s.replicates_kept === true ? ' (kept apart, not averaged)' : ''}</dd>
          <dt>layers</dt><dd>{(s.layers ?? []).join(', ') || 'not stated'}</dd>
          <dt>entities / values</dt><dd>{s.n_entities ?? '?'} / {s.n_measurements ?? '?'}</dd>
          <dt>imputation</dt><dd>{s.impute === true ? `the source imputed values; ${s.imputed_left_out ?? 0} imputed values were left out of the export` : s.impute === false ? 'none' : 'not stated'}</dd>
        </dl>
        {#if d.conds.length}<h3>Conditions</h3><Table rows={d.conds} cols={condCols(d.conds)} caption="Conditions" />{:else}<p class="lede">No conditions table rows: one implicit condition.</p>{/if}
      </section>
    </div>
    <section class="box" aria-labelledby="h-prov">
      <h2 id="h-prov">Provenance</h2>
      <dl class="kv">
        <dt>data origin</dt><dd>{s.data_origin ?? 'not stated'}</dd>
        <dt>digitisation uncertainty (absolute)</dt><dd>{s.digitization_uncertainty_abs ?? 'not stated'}</dd>
        <dt>baseline note</dt><dd>{s.baseline_note ?? 'none'}</dd>
        <dt>stored by ChronosPTM API</dt><dd>{s.stored_by_api ?? 'not stated'}</dd>
      </dl>
      {#if d.forge.length}
        {#each d.forge as f (f.key)}
          <h3>ChronosForge release {f.key}</h3>
          <dl class="kv">{#each Object.entries(f).filter(([k]) => !['steps', 'files', 'software', 'record_sha256', 'study'].includes(k)) as [k, v] (k)}<dt>{k}</dt><dd>{typeof v === 'object' ? JSON.stringify(v) : String(v)}</dd>{/each}</dl>
          <details><summary>steps, software, files and record checksums</summary><pre class="text">{JSON.stringify({ steps: f.steps, software: f.software, files: f.files, record_sha256: f.record_sha256, study: f.study }, null, 1)}</pre></details>
        {/each}
      {:else}<p class="lede">No ChronosForge release record is linked to this study.</p>{/if}
      {#if d.sources.length}<p class="lede">ptmcurve sources: {#each d.sources as x, i}{i ? ', ' : ''}<a href={href('source', x.key)}>{x.key}</a>{/each}</p>{/if}
    </section>
    <section class="block" aria-labelledby="h-ent"><h2 id="h-ent">Entities measured</h2><Table rows={d.entities} cols={entCols} caption="Entities measured in this study" /></section>
    <section class="block" aria-labelledby="h-runs">
      <h2 id="h-runs">Runs fitted to this study</h2>
      {#if d.fitted.length}
        <ul>{#each d.fitted as r (r.run_id)}<li><a href={href('run', r.run_id)}>{r.run_id}</a> — {r.card?.bundle?.model?.model_id ?? r.mechanism.file}{r.rivals?.length ? `; rivals ${r.rivals.join(', ')}` : ''}</li>{/each}</ul>
        <h3>Rival mechanisms</h3>
        <RivalsSection {atlas} runs={d.fitted} />
        <h3>What the models miss (computed by the atlas)</h3>
        <MissesSection {atlas} runs={d.fitted} />
      {:else}<p class="empty">No public run is fitted to this study.</p>{/if}
    </section>
    <section class="block" aria-labelledby="h-files"><h2 id="h-files">Files</h2><p class="lede">The snapshot files of this study, with their sha256 (the export tables hold every public study).</p><Table rows={d.files} cols={fileCols} caption="Files of this study" /></section>
  {/if}
{:catch e}
  <div class="alert" role="alert">{(e as Error).message}</div>
{/await}
