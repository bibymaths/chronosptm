<script lang="ts">
  import type { Atlas } from '../lib/data/atlas'
  import { site } from '../lib/state.svelte'
  import AtlasPanel from '../lib/ui/AtlasPanel.svelte'
  import Table, { type Col } from '../lib/ui/Table.svelte'
  import type { AtlasProvenance } from '../vendor/pkv/lib/export/settings'
  import { startDuck, run, refuse, viewName, type DuckState } from '../lib/sql/duck'

  let { atlas }: { atlas: Atlas } = $props()
  let st = $state.raw<DuckState | null>(null)
  let status = $state('')
  let err = $state<string | null>(null)
  let sql = $state('SELECT study_key, entity_kind, count(*) AS n, count(value) AS non_null\nFROM export_measurements\nGROUP BY ALL\nORDER BY ALL')
  let res = $state.raw<{ cols: string[]; rows: Record<string, unknown>[]; total: number; sql: string; prov: AtlasProvenance } | null>(null)
  let busy = $state(false)
  const parquet = $derived(atlas.json.files.filter((f) => f.path.endsWith('.parquet')))
  const totalBytes = $derived(parquet.reduce((a, f) => a + f.bytes, 0))

  async function start() {
    err = null
    busy = true
    try {
      st = await startDuck(atlas.snap, document.baseURI, (m) => (status = m))
      status = `DuckDB ready (${st.bundle} bundle${st.bundle === 'coi' ? ', threads' : ''}); ${st.views.length} views.`
    } catch (e) {
      err = `DuckDB could not start: ${(e as Error).message}`
    } finally {
      busy = false
    }
  }
  async function go() {
    if (!st) return
    err = refuse(sql)
    if (err) return
    busy = true
    try {
      const r = await run(st, sql)
      const studies = (await atlas.studies()).map((x) => x.study_key)
      const prov = await atlas.provenance(['as stored in the snapshot tables'], studies, parquet.map((f) => f.path), atlas.json.licences.filter((l) => l.scope !== 'study').map((l) => atlas.licenceLine(l.scope, l.key)))
      res = { ...r, sql, prov }
    } catch (e) {
      err = (e as Error).message
    } finally {
      busy = false
    }
  }
  const onkey = (e: KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault()
      void go()
    }
  }
  const viewCols: Col[] = [{ key: 'view', label: 'view', mono: true }, { key: 'path', label: 'file' }, { key: 'kind', label: 'kind' }, { key: 'bytes', label: 'bytes', num: true }, { key: 'sha256', label: 'sha256', mono: true }]
</script>

<nav class="crumbs" aria-label="Breadcrumb"><a href="#/">Home</a> › SQL</nav>
<header class="page-head"><h1>SQL over the snapshot</h1><span class="sub">DuckDB-WASM, in this browser, read-only</span></header>
<p class="lede">Every Parquet table of the snapshot as a view, registered from bytes checked against atlas.json. Rows are as the tables store them: a view’s name says its kind (export_* measured, derived_* ptmcurve, runs_* model or KinOpt/TFOpt output, network_* edges). What a query combines is the query’s; nothing here is labelled for you.</p>
{#if !st}
  <div class="box">
    <p>{parquet.length} tables, {(totalBytes / 1e6).toFixed(2)} MB in all. DuckDB itself is about 35 MB and is loaded only when you start it.</p>
    <button class="primary" onclick={start} disabled={busy} data-testid="sql-start">{busy ? 'Starting…' : 'Start DuckDB'}</button>
    {#if status}<p class="muted" role="status">{status}</p>{/if}
    {#if !site.caps?.crossOriginIsolated}<p class="note">This page is not cross-origin isolated, so DuckDB runs its single-threaded bundle.</p>{/if}
  </div>
{:else}
  <p class="muted" role="status" data-testid="sql-status">{status}</p>
  <label for="sql" class="lbl">Query (Ctrl/⌘ + Enter runs it)</label>
  <textarea id="sql" bind:value={sql} rows="7" spellcheck="false" onkeydown={onkey} data-testid="sql-input"></textarea>
  <p><button class="primary" onclick={go} disabled={busy} data-testid="sql-run">{busy ? 'Running…' : 'Run'}</button></p>
{/if}
{#if err}<div class="alert" role="alert" data-testid="sql-error">{err}</div>{/if}
{#if res}
  <AtlasPanel id="sql-result" title={`Result: ${res.total} row${res.total === 1 ? '' : 's'}${res.total > res.rows.length ? `, first ${res.rows.length} shown` : ''}`} kinds={['as stored in the snapshot tables']} description={res.sql} component={Table} props={{ rows: res.rows, cols: res.cols.map((c) => ({ key: c, label: c })), caption: 'Query result' }} prov={res.prov} table />
{/if}
<section class="block" aria-labelledby="h-views">
  <h2 id="h-views">Views</h2>
  <Table rows={parquet.map((f) => ({ view: viewName(f.path), path: f.path, kind: f.kind, bytes: f.bytes, sha256: f.sha256 }))} cols={viewCols} caption="Views over the snapshot’s Parquet tables" />
</section>

<style>
  textarea { width: 100%; font-family: var(--pkv-mono); font-size: var(--pkv-text-sm); padding: 8px; border: 1px solid var(--pkv-border); border-radius: 6px; background: var(--pkv-surface); color: var(--pkv-ink); }
  .lbl { display: block; font-weight: 600; margin: var(--pkv-space-2) 0 4px; }
</style>
