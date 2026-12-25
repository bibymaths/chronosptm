<!-- chronosptm atlas: adapted from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/panels/PanelCard.svelte; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md. -->
<!-- Changed: a card for the atlas's own plots and tables. It names the kind of every value in words (chips, title,
     export title), carries the provenance footer, and its ⋯ menu exports through the copied export code
     (PNG, PDF, SVG, CSV, TikZ) with the atlas provenance in every format. -->
<script lang="ts">
  import type { Component } from 'svelte'
  import type { PanelReport } from '../../vendor/pkv/lib/panels/types'
  import type { AtlasProvenance } from '../../vendor/pkv/lib/export/settings'
  import type { ExportTarget } from '../../vendor/pkv/lib/export/render'
  import type { Format } from '../../vendor/pkv/lib/export/formats'
  import RawRows from '../../vendor/pkv/lib/ui/RawRows.svelte'
  import { app } from '../../vendor/pkv/lib/ui/state.svelte'
  import { setPanelId } from '../../vendor/pkv/lib/ui/panelState'
  import KindChip from './KindChip.svelte'
  import Prov from './Prov.svelte'

  let {
    id,
    title,
    kinds,
    description,
    method = null,
    component,
    props = {},
    prov,
    units = {},
    notes = [],
    table = false,
  }: {
    id: string
    title: string
    kinds: string[]
    description: string
    method?: string | null
    component: Component<any>
    props?: Record<string, unknown>
    prov: AtlasProvenance | null
    units?: Record<string, string>
    notes?: string[]
    /** a table, not a plot: the menu offers CSV (written from the rows, no rendering) */
    table?: boolean
  } = $props()
  // svelte-ignore state_referenced_locally
  setPanelId(id)
  let report: PanelReport = $state({ rows: [], notes: [], unavailable: null })
  let showData = $state(false)
  let showAbout = $state(false)
  let menuOpen = $state(false)
  const titleId = $derived(`title-${id.replace(/[^A-Za-z0-9_-]/g, '_')}`)
  const exportTitle = $derived(`${title} [${kinds.join('; ')}]`)
  const C = $derived(component)

  function target(): ExportTarget {
    const caption = [description, ...(method ? [`Method (computed by the atlas): ${method}`] : [])].join(' ')
    return {
      id: id.replace(/[^A-Za-z0-9._-]+/g, '-'),
      title: exportTitle,
      caption,
      component,
      props: { ...props },
      bundleIds: [],
      commits: [],
      atlas: prov ? { ...prov, kinds: method ? [...prov.kinds, `method: ${method}`] : prov.kinds } : undefined,
      report: { rows: $state.snapshot(report.rows) as Record<string, unknown>[], notes: [] },
      units,
      tikz: { aspect: 0.62 },
    }
  }
  async function quick(fmt: Format) {
    menuOpen = false
    if (fmt === 'csv') return csv()
    const { runExport, saveFiles, openExport } = await import('../../vendor/pkv/lib/export/actions')
    const { loadSettings } = await import('../../vendor/pkv/lib/export/settings')
    const { FitError } = await import('../../vendor/pkv/lib/export/compose')
    const settings = loadSettings()
    try {
      app.toast = `Exporting ${title} as ${fmt.toUpperCase()}…`
      let files
      let wider = ''
      try {
        files = await runExport([target()], [fmt], settings)
      } catch (e) {
        // the atlas's legends name each kind in words, and font metrics differ between browsers: when the labels do
        // not fit the single-column default, try the 1.5-column preset once (and say so) before asking
        if (!(e instanceof FitError) || settings.preset !== 'single') throw e
        files = await runExport([target()], [fmt], { ...settings, preset: 'onehalf', widthMm: 114 })
        wider = ' (1.5 column, 114 mm: the labels need more than 85 mm)'
      }
      saveFiles(files)
      app.toast = `Saved ${files[0].name}${wider}`
    } catch (e) {
      if (e instanceof FitError) {
        openExport([], false, { formats: [fmt], fit: e.issues, custom: { title, make: async () => [target()] } })
        return
      }
      app.toast = `Export failed: ${(e as Error).message}`
    }
  }
  async function csv() {
    const { csvWithHeader, provenanceOf } = await import('../../vendor/pkv/lib/export/formats')
    const { exportFilename } = await import('../../vendor/pkv/lib/export/settings')
    const { download } = await import('../../vendor/pkv/lib/export/figure')
    const t = target()
    const name = exportFilename(t.id, [], 'csv')
    download(name, new Blob([csvWithHeader(t, provenanceOf(t), t.report!.rows)], { type: 'text/csv' }))
    app.toast = `Saved ${name}`
  }
  async function dialog() {
    menuOpen = false
    const { openExport } = await import('../../vendor/pkv/lib/export/actions')
    openExport([], false, { custom: { title, make: async () => [target()] } })
  }
  async function copyLink() {
    const url = location.href
    try {
      await navigator.clipboard.writeText(url)
      app.toast = 'Link copied'
    } catch {
      app.toast = url
    }
    menuOpen = false
  }
  function onKeyMenu(e: KeyboardEvent) {
    if (e.key === 'Escape') menuOpen = false
  }
  const formats = $derived<('png' | 'pdf' | 'svg' | 'csv' | 'tikz')[]>(table ? ['csv'] : ['png', 'pdf', 'svg', 'csv', 'tikz'])
</script>

<article class="card" data-panel={id} id={`panel-${id}`} aria-labelledby={titleId}>
  <header>
    <div class="title-row">
      <h3 id={titleId}>{title}</h3>
      {#each kinds as k}<KindChip kind={k} />{/each}
      <div class="actions" role="presentation" onkeydown={onKeyMenu}>
        <button class="ghost icon" aria-haspopup="menu" aria-expanded={menuOpen} aria-label={`Actions for ${title}`} onclick={() => (menuOpen = !menuOpen)} data-testid="panel-menu">⋯</button>
        {#if menuOpen}
          <div class="menu" role="menu" aria-label="Panel actions">
            {#each formats as f}
              <button role="menuitem" onclick={() => quick(f)} data-testid={`export-${f}`}>Export {f === 'tikz' ? 'TikZ / PGFPlots' : f.toUpperCase()}</button>
            {/each}
            {#if !table}<button role="menuitem" onclick={dialog} data-testid="export-dialog">Export options…</button>{/if}
            <hr />
            <button role="menuitem" onclick={() => { showData = !showData; menuOpen = false }}>{showData ? 'Hide' : 'View'} data ({report.rows.length})</button>
            <button role="menuitem" onclick={copyLink}>Copy link</button>
            <button role="menuitem" onclick={() => { showAbout = !showAbout; menuOpen = false }}>About this plot</button>
          </div>
        {/if}
      </div>
    </div>
    <p class="definition">{description}</p>
    {#if method}<p class="method" data-testid="method"><b>Computed by the atlas.</b> {method}</p>{/if}
  </header>
  <figure class="figure" aria-label={`${title}. ${description} The plotted data is available as a table from the panel menu (View data).`}>
    <svelte:boundary>
      <C {...props} {report} />
      {#snippet failed(e)}
        <div class="na err">Panel failed: {(e as Error)?.message ?? String(e)}</div>
      {/snippet}
    </svelte:boundary>
  </figure>
  {#each [...notes, ...report.notes] as n}<p class="note">{n}</p>{/each}
  {#if showAbout}
    <div class="about"><p>{description}</p>{#if method}<p>Method: {method}</p>{/if}<p>Exports carry the provenance below (CSV “#” header lines, PNG text chunks, PDF properties, the TikZ zip’s PROVENANCE.txt).</p></div>
  {/if}
  {#if showData}<RawRows rows={report.rows} caption={`Data plotted in “${title}”`} />{/if}
  <Prov {prov} />
</article>

<style>
  .card { background: var(--pkv-surface); border: 1px solid var(--pkv-border); border-radius: var(--pkv-radius); padding: var(--pkv-space-3) var(--pkv-space-4); margin: 0 0 var(--pkv-space-4); min-width: 0; }
  .card:focus-within { border-color: var(--pkv-border-strong); }
  .title-row { display: flex; gap: var(--pkv-space-2); align-items: center; flex-wrap: wrap; }
  h3 { margin: 0; font-size: var(--pkv-text-lg); font-weight: 650; letter-spacing: -0.005em; }
  .actions { margin-left: auto; position: relative; }
  .icon { font-size: 1.1rem; line-height: 1; padding: 2px 8px; }
  .menu { position: absolute; right: 0; top: 100%; z-index: 30; background: var(--pkv-surface); border: 1px solid var(--pkv-border-strong); border-radius: var(--pkv-radius); box-shadow: var(--pkv-shadow-pop); padding: 4px; display: flex; flex-direction: column; min-width: 210px; }
  .menu button { text-align: left; border: none; background: transparent; padding: 6px 10px; border-radius: 4px; }
  .menu button:hover, .menu button:focus-visible { background: var(--pkv-surface-2); }
  .menu hr { border: none; border-top: 1px solid var(--pkv-border); margin: 4px 0; }
  .definition { margin: 4px 0 6px; color: var(--pkv-ink-2); font-size: var(--pkv-text-sm); max-width: 110ch; }
  .method { margin: 4px 0 6px; font-size: var(--pkv-text-sm); background: var(--pkv-accent-soft); padding: 4px 8px; border-radius: 4px; max-width: 110ch; }
  .na { background: var(--pkv-surface-2); border: 1px dashed var(--pkv-border-strong); padding: var(--pkv-space-3); border-radius: var(--pkv-radius-sm); font-size: var(--pkv-text-sm); }
  .err { border-color: var(--pkv-bad-ink); color: var(--pkv-bad-ink); }
  .note { background: var(--pkv-warn-bg); border-left: 3px solid var(--pkv-warn-border); color: var(--pkv-warn-ink); margin: 6px 0; padding: 4px 8px; font-size: var(--pkv-text-sm); border-radius: 0 4px 4px 0; }
  .figure { margin: 0; min-width: 0; }
  .about { font-size: var(--pkv-text-sm); color: var(--pkv-ink-2); border-top: 1px solid var(--pkv-border); margin-top: 8px; padding-top: 4px; }
</style>
