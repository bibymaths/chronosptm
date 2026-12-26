<script lang="ts">
  // The site: a top bar over one of three pages (Home, a study, a model's Explorer; lib/route.svelte.ts), with no
  // sidebar. An old link lands where its page went. Built for windows 1024 px and wider: a narrower one keeps the
  // 1024 px layout, scrolls it sideways and says so in one line at the top.
  import { setPlotDefaults } from 'svelteplot'
  import { app } from './vendor/pkv/lib/ui/state.svelte'
  import { okabeIto } from './vendor/pkv/lib/ui/palette'
  import { router, landing } from './lib/route.svelte'
  import { readState } from './lib/explore/url'
  import { bestModelFor, modelIndex } from './lib/search'
  import { keepTopBar, site } from './lib/state.svelte'
  import TopBar from './lib/ui/TopBar.svelte'
  import Banners from './lib/ui/Banners.svelte'
  import Palette from './lib/ui/Palette.svelte'
  import Help from './lib/ui/Help.svelte'
  import Home from './pages/Home.svelte'
  import StudyPage from './pages/Study.svelte'

  setPlotDefaults({ categoricalColorScheme: okabeIto, colorScheme: 'viridis' })
  let helpOpen = $state(false)
  let exportEver = $state(false)
  $effect(() => {
    if (app.export.open) exportEver = true
  })
  $effect(() => {
    // one theme (atlas.css): always dark, whatever the system's scheme or a stored choice
    app.theme = 'dark'
    document.documentElement.dataset.theme = 'dark'
    document.documentElement.dataset.density = app.density
  })
  $effect(() => {
    if (!app.toast) return
    const t = setTimeout(() => (app.toast = null), 4000)
    return () => clearTimeout(t)
  })
  // a new page: focus its main region (keyboard and screen-reader users land on the content) and scroll to the top.
  // The Explorer's view lives in its link: a change of the view on the same model is not a new page.
  let main: HTMLElement | undefined = $state()
  let first = true
  let was = ''
  $effect(() => {
    const now = router.route.page === 'model' ? `model/${router.route.id}` : router.route.raw
    const same = now === was
    was = now
    if (first) {
      first = false
      return
    }
    if (same) return
    main?.scrollTo?.(0, 0)
    main?.focus({ preventScroll: true })
  })
  const r = $derived(router.route)
  /** Zen mode stands alone, with no top bar: on a model page whose link asks for it, while it is shown or on its way
   *  (the snapshot, the page and Zen's code read). Where it cannot be shown (a file or code that could not be read, a
   *  run not in the snapshot), what is shown in its place keeps the bar (keepTopBar): it has no Exit Zen */
  const bare = $derived(r.page === 'model' && readState(r.params).zen && site.keepBar === 0)
  // an old link lands where its page went: a run's at once, an entity's once the snapshot says which model fits it
  $effect(() => {
    const m = r.moved
    if (!m) return
    if (m.to !== 'entity') {
      router.land(landing(m))
      return
    }
    const atlas = site.atlas
    if (!atlas) return
    let gone = false
    // no model found means none fits only where the snapshot lists every model's entities; not known otherwise
    modelIndex(atlas).then(
      (idx) => !gone && router.land(landing(m, bestModelFor(m.entity, idx), idx.unlisted.length === 0)),
      () => !gone && router.land(landing(m, null, false)),
    )
    return () => {
      gone = true
    }
  })
  /** below this window width (px) the page keeps its layout, scrolls sideways and says so */
  const DESKTOP = 1024
  let width = $state(typeof window === 'undefined' ? DESKTOP : window.innerWidth)
  const titles: Record<string, string> = { home: 'Home', study: 'Study', model: 'Model', moved: 'Opening an old link' }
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

<svelte:window {onkeydown} bind:innerWidth={width} />
<a class="skip" href="#main" onclick={(e) => { e.preventDefault(); main?.focus() }}>Skip to content</a>
<div class="window">
  {#if width < DESKTOP}<p class="narrow" role="note" data-testid="narrow">Made for screens 1024 px and wider.</p>{/if}
  <div class="shell" data-testid="shell">
    {#if !bare}<TopBar />{/if}
    <main id="main" tabindex="-1" bind:this={main} data-page={r.page}>
      <Banners />
      {#if site.loadError}
        <div class="alert" role="alert" data-testid="load-error" {@attach keepTopBar}><b>The snapshot could not be read.</b> {site.loadError}</div>
      {:else if !site.atlas}
        <p role="status" class="muted" data-testid="loading">Reading atlas.json…</p>
      {:else}
        {#key r.page === 'model' ? `${r.page}/${r.id}` : r.raw}
          {#if r.page === 'home'}<Home atlas={site.atlas} />
          {:else if r.page === 'study'}<StudyPage atlas={site.atlas} key={r.id} />
          {:else if r.page === 'model'}{#await import('./pages/Model.svelte') then m}<m.default atlas={site.atlas} id={r.id} params={r.params} />{:catch e}<div class="alert" role="alert" data-testid="page-failed" {@attach keepTopBar}>The model page could not be loaded in this browser: {String((e as Error | null)?.message ?? e).trim().replace(/[.!?]+$/, '') || 'no reason was given'}.</div>{/await}
          {:else}<p role="status" class="muted" data-testid="opening">Opening the link #{r.raw}…</p>{/if}
        {/key}
      {/if}
      <!-- Home has its own footer (its snapshot, how to cite it, its Data sources); the Explorer has none -->
      {#if r.page !== 'model' && !(r.page === 'home' && site.atlas)}<footer class="site-foot" data-testid="site-footer">chronosptm atlas {__APP_VERSION__} · MIT · <a href="./THIRD_PARTY-LICENSES.txt">Third-party licences</a></footer>{/if}
    </main>
  </div>
</div>
<Palette />
{#if exportEver}{#await import('./vendor/pkv/lib/export/ExportDialog.svelte') then m}<m.default />{/await}{/if}
<Help bind:open={helpOpen} />
{#if app.toast}<div class="toast" role="status" aria-live="polite">{app.toast}</div>{/if}

<style>
  /* the window: the narrow line (below 1024 px) over the shell, which fills the rest */
  .window { display: flex; flex-direction: column; height: 100vh; height: 100dvh; overflow: hidden; }
  .narrow { flex: none; margin: 0; padding: 4px var(--pkv-space-4); background: var(--pkv-warn-bg); color: var(--pkv-warn-ink); border-bottom: 1px solid var(--pkv-warn-border); font-size: var(--pkv-text-sm); }
  /* main is the one vertical scroller: the shell is exactly what is left of the window, and no grid row grows with the
     content. Its one column is never narrower than 1024 px: a narrower window scrolls the shell sideways. */
  .shell { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(1024px, 1fr); grid-template-rows: auto minmax(0, 1fr); grid-template-areas: 'top' 'main'; overflow-x: auto; overflow-y: hidden; }
  main { grid-area: main; position: relative; overflow-y: auto; padding: var(--pkv-space-4) var(--pkv-space-5) 60px; min-width: 0; min-height: 0; }
  @media print { .window, .shell { display: block; height: auto; overflow: visible; } .narrow { display: none; } main { overflow: visible; } }
  main:focus { outline: none; }
  /* the Explorer fills the window: its panels scroll inside it, and the site's footer is left out */
  main[data-page='model'] { padding: 0; overflow: hidden; display: flex; flex-direction: column; }
  .site-foot { margin-top: var(--pkv-space-5); padding-top: var(--pkv-space-3); border-top: 1px solid var(--pkv-border); color: var(--pkv-ink-2); font-size: var(--pkv-text-sm); }
  .site-foot a { text-decoration: underline; text-underline-offset: 2px; }
  .skip { position: absolute; left: -9999px; top: 0; z-index: 100; background: var(--pkv-accent); color: var(--pkv-accent-ink); padding: 6px 10px; }
  .skip:focus { left: 8px; top: 8px; }
  .toast { position: fixed; bottom: 18px; left: 50%; transform: translateX(-50%); background: var(--pkv-ink); color: var(--pkv-surface); padding: 8px 16px; border-radius: 8px; font-size: var(--pkv-text-sm); box-shadow: var(--pkv-shadow-pop); z-index: 60; max-width: 80vw; }
</style>
