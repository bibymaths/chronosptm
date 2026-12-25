<script lang="ts">
  import type { Atlas } from '../lib/data/atlas'
  import { P } from '../lib/data/atlas'
  import { href } from '../lib/route.svelte'
  import { app } from '../vendor/pkv/lib/ui/state.svelte'
  import type { LoadedBundle } from '../vendor/pkv/lib/model/bundle'
  import type { AtlasProvenance } from '../vendor/pkv/lib/export/settings'
  import { openRunBundle } from '../lib/run/open'
  import RunPanels from '../lib/run/RunPanels.svelte'
  import { PANELS } from '../vendor/pkv/lib/panels/registry'
  import RivalsSection from '../lib/sections/RivalsSection.svelte'
  import MissesSection from '../lib/sections/MissesSection.svelte'
  import { Companion } from '../lib/data/companion'
  import Table, { type Col } from '../lib/ui/Table.svelte'
  import type { RunEntry } from '../lib/data/types'

  let { atlas, id, params = {} }: { atlas: Atlas; id: string; params?: Record<string, string> } = $props()
  let topic = $state('overview')
  let bundle = $state.raw<LoadedBundle | null>(null)
  let bundleError = $state<string | null>(null)

  async function load() {
    const runs = (await atlas.runs()).runs
    const run = runs.find((r) => r.run_id === id)
    if (!run) return null
    const dir = `runs/${id}/`
    const mech = atlas.snap.has(run.mechanism.path) ? await atlas.snap.text(run.mechanism.path) : null
    const spec = atlas.snap.has(`${dir}run_spec.toml`) ? await atlas.snap.text(`${dir}run_spec.toml`) : null
    const lic = atlas.snap.has(`${dir}DATA_LICENSE.md`) ? await atlas.snap.text(`${dir}DATA_LICENSE.md`) : null
    const rivals = (run.rivals ?? []).map((r) => runs.find((x) => x.run_id === r)).filter((x): x is RunEntry => !!x)
    const missingRivals = (run.rivals ?? []).filter((r) => !runs.some((x) => x.run_id === r))
    const prov: AtlasProvenance = await atlas.provenance([`model (${id}), drawn by the viewer’s panels from the bundle’s own tables`], [run.study_key], run.bundle.path ? [run.bundle.path, P.runs] : [P.runs], [atlas.licenceLine('run', id)])
    const companions = []
    for (const c of run.companions ?? []) {
      const path = dir + c
      const listed = atlas.snap.entry(path)
      let tables: string[] = []
      let manifest: Record<string, any> | null = null
      if (listed) {
        const comp = await Companion.open(atlas.snap, path).catch(() => null)
        tables = comp?.tables() ?? []
        manifest = comp?.manifest ?? null
      }
      companions.push({ file: c, path, listed, tables, manifest, tool: c.endsWith('.kinopt.zip') ? 'KinOpt' : c.endsWith('.tfopt.zip') ? 'TFOpt' : 'companion' })
    }
    return { run, mech, spec, lic, rivals, missingRivals, prov, companions }
  }
  const p = load().then((d) => {
    if (d?.run.bundle.embedded && d.run.bundle.path) {
      app.atlasFor = () => d.prov
      app.panelLink = (panel) => `${location.href.split('#')[0]}${href('run', id, { panel })}`
      app.sectionLink = (section, panel) => href('run', id, panel ? { section, panel } : { section })
      openRunBundle(atlas.snap, d.run.bundle.path).then(
        (b) => {
          app.bundles = [b]
          app.activeId = b.meta.bundleId
          bundle = b
        },
        (e) => (bundleError = (e as Error).message),
      )
    }
    return d
  })
  // ?section=<topic> picks a tab, ?panel=<id> also scrolls to that panel (links from the overview and "Copy link")
  function follow(ps: Record<string, string>) {
    const want = ps.panel ? PANELS.find((x) => x.id === ps.panel) : undefined
    if (want) topic = want.topic
    else if (ps.section) topic = ps.section
    if (want || ps.section) setTimeout(() => document.getElementById(want ? `panel-${want.id}` : 'h-panels')?.scrollIntoView({ block: 'start' }), 300)
  }
  $effect(() => {
    const ps = params
    if (bundle) follow(ps)
  })
  $effect(() => () => {
    app.atlasFor = null
    app.panelLink = null
    app.sectionLink = null
  })
  const viewer = $derived(atlas.json.viewers ?? {})
  const cardRows = (card: Record<string, any>) =>
    Object.entries(card)
      .filter(([, v]) => v === null || typeof v !== 'object')
      .map(([k, v]) => ({ field: k, value: v }))
  const cardCols: Col[] = [{ key: 'field', label: 'field' }, { key: 'value', label: 'value' }]
</script>

{#await p}
  <p class="muted" role="status">Reading run {id}…</p>
{:then d}
  <nav class="crumbs" aria-label="Breadcrumb"><a href="#/">Home</a> › {#if d}<a href={href('study', d.run.study_key)}>{d.run.study_key}</a> › {/if}run</nav>
  {#if !d}
    <header class="page-head"><h1>{id}</h1></header>
    <p class="empty">No public run {id} in this snapshot.</p>
  {:else}
    {@const r = d.run}
    <header class="page-head">
      <h1>{r.run_id}</h1>
      <span class="sub">{r.card?.bundle?.model?.model_id ?? 'model'} · fitted to <a href={href('study', r.study_key)}>{r.study_key}</a> · {r.kind ?? r.card?.kind ?? ''} · PhosKinTime {r.producer?.phoskintime_version ?? r.card?.producer?.phoskintime_version ?? 'version not stated'} · bundle schema {r.bundle.bundle_schema ?? 'not stated'}</span>
    </header>
    <div class="grid2">
      <section class="box" aria-labelledby="h-card">
        <h2 id="h-card">Run card</h2>
        <p class="lede">RUN_CARD.json as registered (phoskintime-models){r.card?.fit_status ? `; converged: ${r.card.fit_status.converged}` : ''}.</p>
        <Table rows={cardRows(r.card ?? {})} cols={cardCols} caption="Run card fields" />
        <details><summary>The whole run card (JSON)</summary><pre class="text">{JSON.stringify(r.card, null, 1)}</pre></details>
      </section>
      <section class="box" aria-labelledby="h-bundle">
        <h2 id="h-bundle">Bundle</h2>
        <dl class="kv">
          <dt>file</dt><dd>{r.bundle.file}</dd>
          <dt>bundle id</dt><dd><code>{r.bundle.bundle_id ?? 'not stated'}</code></dd>
          <dt>bytes</dt><dd>{r.bundle.bytes.toLocaleString('en')}</dd>
          <dt>sha256</dt><dd class="sha">{r.bundle.sha256}</dd>
          <dt>licence</dt><dd>{atlas.licenceLine('run', r.run_id)}</dd>
        </dl>
        {#if r.bundle.embedded && r.bundle.path}
          <p><a href={atlas.snap.url(r.bundle.path)} download={r.bundle.file} data-testid="bundle-download">Download {r.bundle.file}</a></p>
        {:else if r.bundle.url}
          <p>The bundle is larger than the embed limit and is not in the snapshot: <a href={r.bundle.url} rel="noopener noreferrer">its released file</a> (sha256 above).</p>
        {/if}
        {#if viewer.phoskintime_vis?.demo}<p class="lede">To explore it with every control: download the bundle and open it in phoskintime-vis (Open bundle): <a href={viewer.phoskintime_vis.demo} rel="noopener noreferrer" target="_blank">phoskintime-vis {viewer.phoskintime_vis.version ?? ''} demo</a>.</p>{/if}
        {#if r.sbml?.length}<p class="lede">SBML inside the bundle: {r.sbml.map((s) => s.inside_bundle).join(', ')}</p>{/if}
      </section>
    </div>
    <section class="block" aria-labelledby="h-mech">
      <h2 id="h-mech">Mechanism</h2>
      {#if d.mech}<p class="lede">{r.mechanism.file} (sha256 <code class="sha">{r.mechanism.sha256}</code>)</p><pre class="text" data-testid="mechanism">{d.mech}</pre>{:else}<p class="empty">The mechanism file is not in this snapshot.</p>{/if}
      {#if d.spec}<details><summary>run_spec.toml</summary><pre class="text">{d.spec}</pre></details>{/if}
      {#if d.lic}<details><summary>DATA_LICENSE.md</summary><pre class="text">{d.lic}</pre></details>{/if}
    </section>
    <section class="block" aria-labelledby="h-insilico">
      <h2 id="h-insilico">In-silico experiments</h2>
      {#if bundle}
        {#if bundle.hasTable('knockouts') || bundle.hasTable('perturbations')}
          <p class="lede">The bundle has {[bundle.hasTable('knockouts') ? 'knockouts' : null, bundle.hasTable('perturbations') ? 'perturbations' : null].filter(Boolean).join(' and ')}: see the viewer’s panels below (Dynamics, Sensitivity).</p>
        {:else}
          <p class="empty" data-testid="no-insilico">This bundle has no knockouts or perturbations tables: PhosKinTime ran no in-silico experiment for this run, and the atlas does not simulate the model (see GAPS).</p>
        {/if}
      {:else if bundleError}<p class="empty">The bundle could not be opened, so its tables cannot be listed.</p>{:else}<p class="muted">Opening the bundle…</p>{/if}
    </section>
    <section class="block" aria-labelledby="h-panels">
      <h2 id="h-panels">The viewer’s panels (model ({r.run_id}), from the bundle’s own tables)</h2>
      <p class="lede">Copies of phoskintime-vis {viewer.phoskintime_vis?.version ?? '0.6.0'} panels, drawn from the bundle’s tables (fit, residuals, parameters, uncertainty, network). Their residuals are against the bundle’s own observed values; the atlas’s residuals against the public export are further down.</p>
      {#if bundleError}
        <div class="alert" role="alert" data-testid="bundle-error">{bundleError}</div>
      {:else if bundle}
        <RunPanels {bundle} bind:topic />
      {:else if r.bundle.embedded}
        <p class="muted" role="status">Checking and opening {r.bundle.file}…</p>
      {:else}
        <p class="empty">The bundle is not in the snapshot; download it from its release to see the panels.</p>
      {/if}
    </section>
    <section class="block" aria-labelledby="h-rivals">
      <h2 id="h-rivals">Rivals side by side</h2>
      {#if d.rivals.length}
        <RivalsSection {atlas} runs={[r, ...d.rivals]} />
      {:else}<p class="empty">The run names no rival{d.missingRivals.length ? ` that this snapshot holds (named but absent: ${d.missingRivals.join(', ')})` : ''}.</p>{/if}
    </section>
    <section class="block" aria-labelledby="h-miss"><h2 id="h-miss">What the model misses, against the public export (computed by the atlas)</h2><MissesSection {atlas} runs={[r]} /></section>
    <section class="block" aria-labelledby="h-comp">
      <h2 id="h-comp">Companion bundles</h2>
      {#if !d.companions.length}<p class="empty">No KinOpt or TFOpt companion.</p>{/if}
      {#each d.companions as c (c.file)}
        <div class="box">
          <h3>{c.tool}: {c.file}</h3>
          {#if c.listed}
            <p><a href={atlas.snap.url(c.path)} download={c.file}>Download {c.file}</a> · sha256 <code class="sha">{c.listed.sha256}</code></p>
            {#if c.manifest}<p class="lede">{c.manifest.producer ? `${Object.entries(c.manifest.producer).filter(([k, v]) => /version/.test(k) && v).map(([k, v]) => `${k} ${v}`).join(', ')}` : ''}{c.manifest.bundle_schema ? ` · schema ${c.manifest.bundle_schema}` : ''}{c.manifest.bundle_id ? ` · ${c.manifest.bundle_id}` : ''}</p>{/if}
            <p class="lede">Tables: {c.tables.join(', ')}.</p>
            <p class="lede">{c.tool === 'KinOpt' ? 'Its contributions, knockouts and the atlas’s “remove kinase” are on each site’s and kinase’s page' : c.tool === 'TFOpt' ? 'Its edge weights, contributions, knockout effects and the atlas’s “remove TF” are on each TF’s and mRNA’s page' : ''}. The full set of {c.tool === 'KinOpt' ? 'kinopt-vis' : c.tool === 'TFOpt' ? 'tfopt-vis' : 'viewer'} panels is not drawn here (see GAPS): download the bundle and open it in {c.tool === 'KinOpt' ? `kinopt-vis (${viewer.kinopt_vis?.demo ?? 'demo'})` : c.tool === 'TFOpt' ? `tfopt-vis (${viewer.tfopt_vis?.demo ?? 'demo'})` : 'its viewer'}.</p>
          {:else}<p class="empty">{c.file} is not in this snapshot.</p>{/if}
        </div>
      {/each}
    </section>
  {/if}
{:catch e}
  <div class="alert" role="alert">{(e as Error).message}</div>
{/await}
