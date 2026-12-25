<script lang="ts">
  import { app } from '../../vendor/pkv/lib/ui/state.svelte'
  import { router, href } from '../route.svelte'
  import { site } from '../state.svelte'
  import type { Study, RunEntry, DerivedSource } from '../data/types'

  let studies = $state.raw<Study[]>([])
  let runs = $state.raw<RunEntry[]>([])
  let sources = $state.raw<DerivedSource[]>([])
  $effect(() => {
    const a = site.atlas
    if (!a) return
    a.studies().then((s) => (studies = s), () => {})
    a.runs().then((r) => (runs = r.runs), () => {})
    a.derivedSources().then((d) => (sources = d.sources), () => {})
  })
  const here = $derived(router.route)
  const cur = (page: string, id = '') => (here.page === page && (id === '' || here.id === id) ? 'page' : undefined)
</script>

{#if app.sidebarOpen}
  <nav class="side" id="side-nav" aria-label="Site">
    <ul>
      <li><a href="#/" aria-current={cur('home')}>Home</a></li>
      <li><a href={href('about')} aria-current={cur('about')}>About this snapshot</a></li>
      <li><a href={href('files')} aria-current={cur('files')}>Files</a></li>
      <li><a href={href('sql')} aria-current={cur('sql')}>SQL</a></li>
    </ul>
    {#if studies.length}
      <h2>Studies</h2>
      <ul>{#each studies as s (s.study_key)}<li><a href={href('study', s.study_key)} aria-current={cur('study', s.study_key)}>{s.study_key}</a></li>{/each}</ul>
    {/if}
    {#if runs.length}
      <h2>Runs</h2>
      <ul>{#each runs as r (r.run_id)}<li><a href={href('run', r.run_id)} aria-current={cur('run', r.run_id)}>{r.run_id}</a></li>{/each}</ul>
    {/if}
    {#if sources.length}
      <h2>ptmcurve sources</h2>
      <ul>{#each sources as s (s.key)}<li><a href={href('source', s.key)} aria-current={cur('source', s.key)}>{s.key}</a></li>{/each}</ul>
    {/if}
  </nav>
{/if}

<style>
  .side { grid-area: side; width: 230px; border-right: 1px solid var(--pkv-border); background: var(--pkv-surface); overflow-y: auto; padding: var(--pkv-space-3) var(--pkv-space-2); font-size: var(--pkv-text-sm); }
  ul { list-style: none; margin: 0 0 var(--pkv-space-3); padding: 0; }
  li a { display: block; padding: 4px 10px; border-radius: 6px; color: var(--pkv-ink); text-decoration: none; overflow-wrap: anywhere; }
  li a:hover { background: var(--pkv-surface-2); }
  li a[aria-current='page'] { background: var(--pkv-accent-soft); font-weight: 600; }
  h2 { font-size: var(--pkv-text-xs); text-transform: uppercase; letter-spacing: 0.06em; color: var(--pkv-ink-2); margin: var(--pkv-space-2) 10px 4px; }
</style>
