<script lang="ts">
  import { setPlotDefaults } from 'svelteplot'
  import { app } from './vendor/pkv/lib/ui/state.svelte'
  import { okabeIto } from './vendor/pkv/lib/ui/palette'
  import { router, href } from './lib/route.svelte'
  import { site } from './lib/state.svelte'
  import TopBar from './lib/ui/TopBar.svelte'
  import Nav from './lib/ui/Nav.svelte'
  import Banners from './lib/ui/Banners.svelte'
  import Palette from './lib/ui/Palette.svelte'
  import Help from './lib/ui/Help.svelte'
  import Home from './pages/Home.svelte'
  import SitePage from './pages/Site.svelte'
  import Protein from './pages/Protein.svelte'
  import Regulator from './pages/Regulator.svelte'
  import StudyPage from './pages/Study.svelte'
  import Files from './pages/Files.svelte'
  import About from './pages/About.svelte'
  import NotFound from './pages/NotFound.svelte'

  setPlotDefaults({ categoricalColorScheme: okabeIto, colorScheme: 'viridis' })
  let helpOpen = $state(false)
  let exportEver = $state(false)
  $effect(() => {
    if (app.export.open) exportEver = true
  })
  $effect(() => {
    document.documentElement.dataset.theme = app.theme
    document.documentElement.dataset.density = app.density
  })
  $effect(() => {
    if (!app.toast) return
    const t = setTimeout(() => (app.toast = null), 4000)
    return () => clearTimeout(t)
  })
  // a new page: focus its main region (keyboard and screen-reader users land on the content) and scroll to the top
  let main: HTMLElement | undefined = $state()
  let first = true
  $effect(() => {
    void router.route.raw
    if (first) {
      first = false
      return
    }
    main?.scrollTo?.(0, 0)
    main?.focus({ preventScroll: true })
  })
  const r = $derived(router.route)
  const titles: Record<string, string> = { home: 'Home', site: 'Site', protein: 'Protein', kinase: 'Kinase', tf: 'Transcription factor', study: 'Study', run: 'Run', network: 'Network', files: 'Files', sql: 'SQL', source: 'ptmcurve source', similar: 'Similar curves', about: 'About this snapshot', notfound: 'Not found' }
  $effect(() => {
    document.title = `${r.id ? `${r.id} · ` : ''}${titles[r.page]} · chronosptm atlas`
  })
  function onkeydown(e: KeyboardEvent) {
    const inField = !!(e.target as HTMLElement)?.closest?.('input, textarea, select, [contenteditable]')
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault()
      app.paletteOpen = !app.paletteOpen
    } else if (e.key === '?' && !inField) helpOpen = true
    else if (e.key === '/' && !inField) {
      const s = document.getElementById('search') as HTMLInputElement | null
      if (s) {
        e.preventDefault()
        s.focus()
      }
    }
  }
</script>

<svelte:window {onkeydown} />
<a class="skip" href="#main" onclick={(e) => { e.preventDefault(); main?.focus() }}>Skip to content</a>
<div class="shell" class:no-side={!app.sidebarOpen}>
  <TopBar onhelp={() => (helpOpen = true)} />
  <Nav />
  <main id="main" tabindex="-1" bind:this={main} data-page={r.page}>
    <Banners />
    {#if site.loadError}
      <div class="alert" role="alert" data-testid="load-error"><b>The snapshot could not be read.</b> {site.loadError}</div>
    {:else if !site.atlas}
      <p role="status" class="muted" data-testid="loading">Reading atlas.json…</p>
    {:else}
      {#key r.page === 'run' ? `run/${r.id}` : r.raw}
        {#if r.page === 'home'}<Home atlas={site.atlas} />
        {:else if r.page === 'site'}<SitePage atlas={site.atlas} id={r.id} />
        {:else if r.page === 'protein'}<Protein atlas={site.atlas} acc={r.id} />
        {:else if r.page === 'kinase' || r.page === 'tf'}<Regulator atlas={site.atlas} id={r.id} kind={r.page} />
        {:else if r.page === 'study'}<StudyPage atlas={site.atlas} key={r.id} />
        {:else if r.page === 'run'}{#await import('./pages/Run.svelte') then m}<m.default atlas={site.atlas} id={r.id} params={r.params} />{/await}
        {:else if r.page === 'network'}{#await import('./pages/Network.svelte') then m}<m.default atlas={site.atlas} id={r.id} params={r.params} />{/await}
        {:else if r.page === 'files'}<Files atlas={site.atlas} />
        {:else if r.page === 'sql'}{#await import('./pages/Sql.svelte') then m}<m.default atlas={site.atlas} />{/await}
        {:else if r.page === 'source'}{#await import('./pages/Source.svelte') then m}<m.default atlas={site.atlas} key={r.id} />{/await}
        {:else if r.page === 'similar'}{#await import('./pages/Similar.svelte') then m}<m.default atlas={site.atlas} id={r.id} />{/await}
        {:else if r.page === 'about'}<About atlas={site.atlas} />
        {:else}<NotFound raw={r.raw} />{/if}
      {/key}
    {/if}
    <footer class="site-foot" data-testid="site-footer">chronosptm atlas {__APP_VERSION__} · MIT · <a href="./THIRD_PARTY-LICENSES.txt">Third-party licences</a> · <a href={href('about')}>About this snapshot</a></footer>
  </main>
</div>
<Palette />
{#if exportEver}{#await import('./vendor/pkv/lib/export/ExportDialog.svelte') then m}<m.default />{/await}{/if}
<Help bind:open={helpOpen} />
{#if app.toast}<div class="toast" role="status" aria-live="polite">{app.toast}</div>{/if}

<style>
  .shell { display: grid; grid-template-columns: auto minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); grid-template-areas: 'top top' 'side main'; height: 100vh; height: 100dvh; overflow: hidden; }
  /* main is the one scroller: the shell is exactly the window, and no grid row or column grows with the content */
  main { grid-area: main; position: relative; overflow-y: auto; padding: var(--pkv-space-4) var(--pkv-space-5) 60px; min-width: 0; min-height: 0; }
  @media print { .shell { display: block; height: auto; overflow: visible; } main { overflow: visible; } }
  main:focus { outline: none; }
  .site-foot { margin-top: var(--pkv-space-5); padding-top: var(--pkv-space-3); border-top: 1px solid var(--pkv-border); color: var(--pkv-ink-2); font-size: var(--pkv-text-sm); }
  .site-foot a { text-decoration: underline; text-underline-offset: 2px; }
  .skip { position: absolute; left: -9999px; top: 0; z-index: 100; background: var(--pkv-accent); color: var(--pkv-accent-ink); padding: 6px 10px; }
  .skip:focus { left: 8px; top: 8px; }
  .toast { position: fixed; bottom: 18px; left: 50%; transform: translateX(-50%); background: var(--pkv-ink); color: var(--pkv-surface); padding: 8px 16px; border-radius: 8px; font-size: var(--pkv-text-sm); box-shadow: var(--pkv-shadow-pop); z-index: 60; max-width: 80vw; }
</style>
