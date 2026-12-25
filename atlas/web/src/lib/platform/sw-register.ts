// chronosptm atlas: adapted from coi-serviceworker v0.1.7 (window part), MIT, © 2021 Guido Zuidhof and contributors,
// as vendored in alignwave v0.1.0 (6efffdedec4e36e7e1b41f4ee7a652b83284ed32), web/public/coi-serviceworker.js. See COPIED.md.
// Changed: the page half of the shim is a module that registers ./sw.js (the atlas's one service worker: the
// coi-serviceworker fetch logic plus the offline caches). `?coi=0` in the page URL registers it with isolation off
// (the "not isolated" test mode); the worker still caches for offline use.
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
      registration.addEventListener('updatefound', () => {
        console.log('Reloading page to make use of updated COOP/COEP Service Worker.')
        opts.doReload()
      })
      if (registration.active && !n.serviceWorker.controller) {
        console.log('Reloading page to make use of COOP/COEP Service Worker.')
        opts.doReload()
      }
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
    ch.port1.onmessage = (ev) => resolve(ev.data as T)
    c.postMessage(msg, [ch.port2])
  })
}

/** Ask the worker to keep these snapshot files (by sha256) for offline use; resolves with how many it holds. */
export function precacheData(files: { path: string; sha256: string }[]): Promise<{ held: number; total: number }> {
  return ask({ type: 'precache-data', files }, { held: 0, total: files.length })
}

/** Ask the worker to cache the app shell (dist/shell.json); resolves when done. */
export function precacheShell(): Promise<{ held: number; total: number }> {
  return ask({ type: 'precache-shell' }, { held: 0, total: 0 })
}
