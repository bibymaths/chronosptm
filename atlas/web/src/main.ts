import { mount } from 'svelte'
import App from './App.svelte'
import './vendor/pkv/app.css'
import './atlas.css'
import { fontFaceCss } from './vendor/pkv/lib/export/fonts'
import { site } from './lib/state.svelte'
import { capabilities, validatedVariants } from './lib/platform/caps'
import { registerServiceWorker, keepAtlasJson, onVersionGone, precacheShell, precacheVariants } from './lib/platform/sw-register'
import { onSiteUpdated } from './lib/wasm/load'

// bundled UI/export font, PKV Sans (OFL; src/vendor/pkv/THIRD_PARTY.md): no network
const style = document.createElement('style')
style.textContent = fontFaceCss()
document.head.appendChild(style)

const app = mount(App, { target: document.getElementById('app')! })

capabilities().then((c) => (site.caps = c))
// the site's files did not match this page even after waiting for the new service worker: the banner says reload
onSiteUpdated(() => (site.siteUpdated ??= 'loading'))
// the worker no longer serves this page's version (a tab open across a deploy): the banner says reload
onVersionGone(() => (site.siteUpdated = 'open'))
const controlledAtStart = !!navigator.serviceWorker?.controller
const loaded = site.load()
if (import.meta.env.PROD)
  registerServiceWorker().then(async (s) => {
    site.sw = s
    if (!s.registered) return
    // offline after the first load: once the worker controls this page, on every load, it checks shell.json's
    // version and, after a deploy, replaces every file it holds (public/sw.js); it keeps the wasm variants this page
    // validated, and atlas.json as this page read it unless it already saw it on its way in (it controlled the page
    // from the start). The data files this page reads are kept by the page itself, by sha256 (lib/data/opfs.ts), as
    // they are verified.
    const keep = () => {
      void precacheShell()
      void precacheVariants(validatedVariants())
      if (!controlledAtStart) void loaded.then(() => site.atlas && keepAtlasJson(site.atlas.snap.atlasBytes))
    }
    await navigator.serviceWorker.ready
    if (navigator.serviceWorker.controller) keep()
    // and again for each new worker that takes control: it learns this page's version (precache-shell names it)
    navigator.serviceWorker.addEventListener('controllerchange', keep)
  })

export default app
