// The site's WebAssembly modules (public/wasm/, listed with their sha256 in wasm/manifest.json, written at build time
// by scripts/copy-assets.mjs). A module is compiled only after its bytes match the manifest, and the manifest is used
// only if it is the one this page was built with (its sha256, which the build gives the page: vite.config.ts).
//
// After a deploy, the service worker of the version before may still answer this page from its cache: the first load
// under the worker of 0.1.4 gets the new index.html and scripts but the old wasm/manifest.json and modules. Such a
// file of another build (WasmStale: the manifest is not this page's, a file it lists is not on the site, or atlas-core
// has another ABI) is not a refusal of a tampered file: the page waits, at most TAKEOVER_MS, for the new worker to take
// control and say it holds the new version (its answer to precache-shell), and tries once more. If the new worker does
// not come, or the files still do not match, the page says so in words (SiteUpdated); it never reloads itself.
import { sha256Hex } from '../data/sha256'
import { precacheShell } from '../platform/sw-register'

export interface WasmEntry {
  path?: string
  bytes?: number
  sha256?: string
  name?: string
  missing?: boolean
}
export interface WasmManifest {
  format: string
  modules: Record<string, WasmEntry>
}

let manifest: Promise<WasmManifest> | null = null
export type Fetcher = (url: string) => Promise<Response>
/** The manifest and the modules are fetched past the HTTP cache (revalidated: a 304 costs a round trip, no bytes), so
 *  after a deploy it cannot answer with another version's copy of a file whose name has no hash in it. */
const fresh: Fetcher = (u) => fetch(u, { cache: 'no-cache' })

/** The sha256 of the wasm/manifest.json this page was built with (vite.config.ts); null where the build had none. */
const BUILT: string | null = typeof __WASM_MANIFEST_SHA256__ === 'string' ? __WASM_MANIFEST_SHA256__ : null

export class WasmRefused extends Error {}
/** A file of another build than this page's, as a service worker of the version before may answer after a deploy. */
export class WasmStale extends WasmRefused {}

export const SITE_UPDATED = 'This site was updated while it loaded. Reload the page.'
/** The site's files did not match this page, even after waiting for the new service worker: a reload fixes it. */
export class SiteUpdated extends WasmRefused {
  constructor(cause?: unknown) {
    super(SITE_UPDATED, { cause })
  }
}
const told = new Set<() => void>()
/** Calls `f` when a load ends in SiteUpdated (main.ts: the banner says it). */
export function onSiteUpdated(f: () => void): void {
  told.add(f)
}
function updated(cause: unknown): SiteUpdated {
  for (const f of told) f()
  return new SiteUpdated(cause)
}

/** The longest the page waits for the new service worker: to take control of it, then to say it holds the version. */
export const TAKEOVER_MS = 10_000
let takeover: Promise<boolean> | null = null
const answering = (): ServiceWorker | null => globalThis.navigator?.serviceWorker?.controller ?? null

/** Resolves true once a service worker other than `via` controls the page and has answered precache-shell (it holds
 *  the version the network serves: public/sw.js), false after TAKEOVER_MS. No worker answered (`via` null): the
 *  network did, so the site itself changed under this page, and nothing is waited for. Once per page. */
function afterDeploy(via: ServiceWorker | null): Promise<boolean> {
  const sw = globalThis.navigator?.serviceWorker
  if (!sw || !via) return Promise.resolve(false)
  takeover ??= new Promise<boolean>((resolve) => {
    const done = (ok: boolean) => {
      clearTimeout(timer)
      sw.removeEventListener('controllerchange', changed)
      resolve(ok)
    }
    const changed = () => void precacheShell().then(() => done(true), () => done(false))
    const timer = setTimeout(() => done(false), TAKEOVER_MS)
    if (sw.controller !== via) changed()
    else sw.addEventListener('controllerchange', changed)
  })
  return takeover
}

/** `load`, tried once more after the new service worker took over if it found a file of another build; SiteUpdated
 *  if it did not take over, or the second try found one too. `forget`: read wasm/manifest.json again for it. */
export async function retryAfterDeploy<T>(load: () => Promise<T>, forget = true): Promise<T> {
  const via = answering()
  try {
    return await load()
  } catch (e) {
    if (!(e instanceof WasmStale)) throw e
    if (!(await afterDeploy(via))) throw updated(e)
    if (forget) manifest = null
    try {
      return await load()
    } catch (again) {
      throw again instanceof WasmStale ? updated(again) : again
    }
  }
}

async function readManifest(base: string, fetcher: Fetcher): Promise<WasmManifest> {
  const r = await fetcher(`${base}wasm/manifest.json`)
  if (!r.ok) throw new Error(`wasm/manifest.json: HTTP ${r.status}`)
  const bytes = new Uint8Array(await r.arrayBuffer())
  if (BUILT && (await sha256Hex(bytes)) !== BUILT) throw new WasmStale('wasm/manifest.json is not the one this page was built with.')
  return JSON.parse(new TextDecoder().decode(bytes)) as WasmManifest
}

export function wasmManifest(base = './', fetcher: Fetcher = fresh): Promise<WasmManifest> {
  if (!manifest) {
    manifest = retryAfterDeploy(() => readManifest(base, fetcher), false)
    manifest.catch(() => (manifest = null))
  }
  return manifest
}

/** The verified bytes of a module (key "atlas/atlas-core-simd128.wasm"). */
export function wasmBytes(key: string, base = './', fetcher: Fetcher = fresh): Promise<Uint8Array> {
  return retryAfterDeploy(async () => {
    const m = await wasmManifest(base, fetcher)
    const e = m.modules[key]
    if (!e || e.missing || !e.path) throw new WasmRefused(`${key} is not built into this site (scripts/copy-assets.mjs lists it as missing).`)
    const r = await fetcher(`${base}${e.path}`)
    if (r.status === 404) throw new WasmStale(`${e.path}: HTTP 404, though wasm/manifest.json lists it.`)
    if (!r.ok) throw new Error(`${e.path}: HTTP ${r.status}`)
    const b = new Uint8Array(await r.arrayBuffer())
    const got = await sha256Hex(b)
    if (got !== e.sha256) throw new WasmRefused(`${e.path} was refused: its sha256 is ${got}, wasm/manifest.json lists ${e.sha256}.`)
    return b
  })
}
