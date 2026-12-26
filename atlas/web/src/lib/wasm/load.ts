// The site's WebAssembly modules (public/wasm/, listed with their sha256 in wasm/manifest.json, written at build time
// by scripts/copy-assets.mjs). A module is compiled only after its bytes match the manifest.
import { sha256Hex } from '../data/sha256'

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

export function wasmManifest(base = './', fetcher: Fetcher = fresh): Promise<WasmManifest> {
  if (!manifest) {
    manifest = fetcher(`${base}wasm/manifest.json`).then(async (r) => {
      if (!r.ok) throw new Error(`wasm/manifest.json: HTTP ${r.status}`)
      return (await r.json()) as WasmManifest
    })
    manifest.catch(() => (manifest = null))
  }
  return manifest
}

export class WasmRefused extends Error {}

/** The verified bytes of a module (key "atlas/atlas-core-simd128.wasm"). */
export async function wasmBytes(key: string, base = './', fetcher: Fetcher = fresh): Promise<Uint8Array> {
  const m = await wasmManifest(base, fetcher)
  const e = m.modules[key]
  if (!e || e.missing || !e.path) throw new WasmRefused(`${key} is not built into this site (scripts/copy-assets.mjs lists it as missing).`)
  const r = await fetcher(`${base}${e.path}`)
  if (!r.ok) throw new Error(`${e.path}: HTTP ${r.status}`)
  const b = new Uint8Array(await r.arrayBuffer())
  const got = await sha256Hex(b)
  if (got !== e.sha256) throw new WasmRefused(`${e.path} was refused: its sha256 is ${got}, wasm/manifest.json lists ${e.sha256}.`)
  return b
}
