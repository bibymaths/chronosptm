import { mount } from 'svelte'
import App from './App.svelte'
import './vendor/pkv/app.css'
import './atlas.css'
import { fontFaceCss } from './vendor/pkv/lib/export/fonts'
import { site } from './lib/state.svelte'
import { capabilities } from './lib/platform/caps'
import { registerServiceWorker, precacheData } from './lib/platform/sw-register'

// bundled UI/export font, PKV Sans (OFL; src/vendor/pkv/THIRD_PARTY.md): no network
const style = document.createElement('style')
style.textContent = fontFaceCss()
document.head.appendChild(style)

const app = mount(App, { target: document.getElementById('app')! })

capabilities().then((c) => (site.caps = c))
if (import.meta.env.PROD)
  registerServiceWorker().then(async (s) => {
    site.sw = s
    if (!s.registered) return
    // offline after the first load: once the worker controls this page, it keeps atlas.json and every file this page
    // read before that (later reads pass through the worker and are kept as they come)
    const keep = () => {
      const a = site.atlas
      if (a) void precacheData([{ path: 'atlas.json', sha256: a.snap.atlasSha256 }, ...a.snap.held()])
    }
    await navigator.serviceWorker.ready
    if (navigator.serviceWorker.controller) keep()
    else navigator.serviceWorker.addEventListener('controllerchange', keep, { once: true })
  })
void site.load()

export default app
