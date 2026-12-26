// chronosptm atlas: adapted from coi-serviceworker v0.1.7 (window part), MIT, © 2021 Guido Zuidhof and contributors,
// as vendored in alignwave v0.1.0 (6efffdedec4e36e7e1b41f4ee7a652b83284ed32), web/public/coi-serviceworker.js. See COPIED.md.
// Changed: the page half of the shim is a module that registers ./sw.js (the atlas's one service worker: the
// coi-serviceworker fetch logic plus the offline caches). `?coi=0` in the page URL registers it with isolation off
// (the "not isolated" test mode); the worker still caches for offline use. The page reloads when the worker takes
// control of it (controllerchange), not when an install starts (updatefound): the worker's install caches the app
// shell, and a reload before it is active is not answered by it, so the page would stay unisolated. At most one
// reload per reason and tab session, so a browser whose worker cannot isolate the page never loops.
export interface SwState {
  registered: boolean
  controlled: boolean
  coi: boolean
  error: string | null
}

export function coiWanted(): boolean {
  return new URLSearchParams(location.search).get('coi') !== '0'
}

export async function registerServiceWorker(): Promise<SwState> {
  const coi = coiWanted()
  const n = navigator
  const state: SwState = { registered: false, controlled: !!n.serviceWorker?.controller, coi, error: null }
  if (!('serviceWorker' in n) || !window.isSecureContext) {
    state.error = 'no service worker here (it needs a secure context)'
    return state
  }
  // You can customize the behavior of this script through a global `coi` variable (coi-serviceworker).
  const opts = {
    coepCredentialless: () => !((window as any).chrome || (window as any).netscape),
    doReload: () => window.location.reload(),
    ...(window as any).coi,
  }
  if (n.serviceWorker.controller) n.serviceWorker.controller.postMessage({ type: 'coepCredentialless', value: opts.coepCredentialless() })
  try {
    const registration = await n.serviceWorker.register(`./sw.js${coi ? '' : '?coi=0'}`, { scope: './' })
    state.registered = true
    // isolation: once the worker controls the page it adds COOP/COEP, which take effect on the next load
    if (coi && window.crossOriginIsolated === false) {
      const reloadOnce = (why: string, message: string) => {
        const key = `atlas-coi-reload:${why}`
        if (sessionStorage.getItem(key)) return
        sessionStorage.setItem(key, '1')
        console.log(message)
        opts.doReload()
      }
      n.serviceWorker.addEventListener('controllerchange', () => reloadOnce('controllerchange', 'Reloading page to make use of the COOP/COEP Service Worker that now controls it.'))
      if (registration.active && !n.serviceWorker.controller) reloadOnce('notcontrolling', 'Reloading page to make use of COOP/COEP Service Worker.')
    } else if (coi) {
      for (const why of ['controllerchange', 'notcontrolling']) sessionStorage.removeItem(`atlas-coi-reload:${why}`)
    }
  } catch (e) {
    state.error = (e as Error).message
  }
  return state
}

function ask<T>(msg: Record<string, unknown>, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const c = navigator.serviceWorker?.controller
    if (!c) return resolve(fallback)
    const ch = new MessageChannel()
    ch.port1.onmessage = (ev) => {
      ch.port1.close()
      resolve(ev.data as T)
    }
    c.postMessage(msg, [ch.port2])
  })
}

/** Ask the worker to keep atlas.json, these bytes as the page read them, for offline use (the worker does not hash
 *  them; the page keeps the data files itself, by sha256: lib/data/opfs.ts). */
export function keepAtlasJson(body: Uint8Array): Promise<{ held: number; total: number }> {
  return ask({ type: 'keep-atlas', body }, { held: 0, total: 1 })
}

/** Ask the worker to keep the wasm variants this page validated (platform/caps.ts validatedVariants), and no other. */
export function precacheVariants(files: string[]): Promise<{ held: number; total: number }> {
  return ask({ type: 'precache-variants', files }, { held: 0, total: files.length })
}

/** This page's version of the site, as the build wrote it into index.html (vite.config.ts); null in a dev server. */
export function pageVersion(): string | null {
  return globalThis.document?.querySelector('meta[name="atlas-version"]')?.getAttribute('content') || null
}

/** Ask the worker to check dist/shell.json's version and hold every file it lists (after a deploy, the new version's
 *  files in place of the old ones: public/sw.js); the page asks on every load, and names its own version, which the
 *  worker answers it from. Resolves when done. */
export function precacheShell(): Promise<{ held: number; total: number }> {
  return ask({ type: 'precache-shell', version: pageVersion() }, { held: 0, total: 0 })
}

/** What the page asks of the worker that controls it, on load and again on each controllerchange (main.ts): to check
 *  shell.json, naming this page's version, and to keep the wasm variants it validated, each time; and atlas.json as
 *  this page read it (`atlasJson`, null where a worker controlled the page from the start and so saw it on its way
 *  in) once only: posted again on a later change, it would put an older snapshot's atlas.json back in the worker. */
export function keeper(variants: () => string[], atlasJson: (() => Promise<Uint8Array | null>) | null): () => void {
  let atlasKept = false
  return () => {
    void precacheShell()
    void precacheVariants(variants())
    if (!atlasJson || atlasKept) return
    atlasKept = true
    void atlasJson().then((b) => b && keepAtlasJson(b))
  }
}

/** Calls `f` when the worker says this page's version of the site is no longer served (it got HTTP 410 for a file
 *  its version's cache lacks: public/sw.js). */
export function onVersionGone(f: () => void): void {
  navigator.serviceWorker?.addEventListener('message', (ev) => {
    if ((ev as MessageEvent).data?.type === 'version-gone') f()
  })
}
