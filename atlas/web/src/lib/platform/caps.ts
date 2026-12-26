// chronosptm atlas: adapted from alignwave v0.1.0 (6efffdedec4e36e7e1b41f4ee7a652b83284ed32), web/src/lib/isolation.ts; MIT, © 2026 Abhinav Mishra. See COPIED.md.
// Changed: the atlas's own list of capabilities (relaxed SIMD, WebCrypto, service worker added), and for each missing
// one the words of the limited-mode banner: what is missing and what is slower because of it. The site's one SIMD
// detection is here (wasmSimd): atlas-core's module, whether sbmlsim-core runs, and the variant the service worker
// precaches all read it.
import { opfsUsable } from '../data/opfs'
import { webCryptoAvailable } from '../data/sha256'

// (module (func (result v128) v128.const i32x4 0 0 0 0)): validates only with SIMD.
export const SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 22, 1, 20, 0, 253, 12, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 11,
])
// the same function followed by i32x4.relaxed_trunc_f32x4_s (0xfd 0x101): validates only with relaxed SIMD.
export const RELAXED_SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 25, 1, 23, 0, 253, 12, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 253, 129, 2, 11,
])

/** The instruction-set builds of atlas-core (public/wasm, scripts/copy-assets.mjs). */
export type AtlasCoreModule = 'relaxed' | 'simd128' | 'scalar'

let detected: { simd: boolean; relaxed: boolean } | null = null

/** Whether this engine validates wasm fixed-width SIMD, and relaxed SIMD: the site's one detection, made once. */
export function wasmSimd(): { simd: boolean; relaxed: boolean } {
  if (!detected) {
    const simd = typeof WebAssembly === 'object' && WebAssembly.validate(SIMD_PROBE)
    detected = { simd, relaxed: simd && WebAssembly.validate(RELAXED_SIMD_PROBE) }
  }
  return detected
}

/** Tests only: the next wasmSimd() detects again (a test that stands in for a browser without SIMD). */
export function detectAgain(): void {
  detected = null
}

/** atlas-core's module for this engine: the best it validates, in the order relaxed, simd128, scalar (WASM_ABI.md). */
export function atlasCoreModule(): AtlasCoreModule {
  const s = wasmSimd()
  return s.relaxed ? 'relaxed' : s.simd ? 'simd128' : 'scalar'
}

/** The wasm variants this page validated, as dist/shell.json names them: the only ones the service worker keeps. */
export function validatedVariants(): string[] {
  return [`wasm/atlas/atlas-core-${atlasCoreModule()}.wasm`]
}

export interface Missing {
  what: string
  slower: string
}

export interface Caps {
  crossOriginIsolated: boolean
  sharedArrayBuffer: boolean
  simd: boolean
  relaxedSimd: boolean
  opfs: boolean
  workers: boolean
  webCrypto: boolean
  serviceWorker: boolean
  fileProtocol: boolean
  cores: number
  limited: boolean
  missing: Missing[]
}

export async function capabilities(): Promise<Caps> {
  const fileProtocol = typeof location !== 'undefined' && location.protocol === 'file:'
  const crossOriginIsolated = !!globalThis.crossOriginIsolated
  const sharedArrayBuffer = crossOriginIsolated && typeof SharedArrayBuffer === 'function'
  const workers = typeof Worker === 'function'
  const { simd, relaxed: relaxedSimd } = wasmSimd()
  const opfs = !fileProtocol && (await opfsUsable())
  const webCrypto = webCryptoAvailable()
  const serviceWorker = typeof navigator !== 'undefined' && 'serviceWorker' in navigator && !!globalThis.isSecureContext
  const cores = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 1
  const missing: Missing[] = []
  if (!webCrypto)
    missing.push({ what: 'WebCrypto (this page is not a secure context: open it over https or from localhost)', slower: 'No file can be checked against its sha256, so no data file is used at all.' })
  if (!crossOriginIsolated)
    missing.push({
      what: 'cross-origin isolation (so no SharedArrayBuffer)',
      slower: '“Similar: top k” posts a copy of the curve rows to each worker instead of sharing one buffer (more memory, slower start).',
    })
  // every atlas-core kernel has a scalar build; the model engine has none (engine.ts openModel, its 'no-simd' reason)
  if (!simd)
    missing.push({
      what: 'WebAssembly SIMD',
      slower:
        'The atlas-core kernels run their scalar build (the same numbers, slower): the similarity search, the change points, the distance to the measured data, Zen mode’s layout and σ. ' +
        'No model runs here: its engine, sbmlsim-core, needs WebAssembly fixed-width SIMD (Chrome 91, Firefox 89, Safari 16.4 or newer), so the Explorer draws each run’s stored trajectories as fitted, with no knobs to change.',
    })
  if (!opfs)
    missing.push({ what: 'the origin private file system (OPFS)', slower: 'Verified files are kept in Cache Storage instead, by sha256, where the browser has it; else in memory for this tab only, and each visit downloads and checks them again.' })
  if (!workers) missing.push({ what: 'Web Workers', slower: 'Parquet decoding and the similarity search run on the page’s own thread, one at a time.' })
  if (!serviceWorker) missing.push({ what: 'a service worker', slower: 'The site does not work offline, and it cannot isolate itself on a host without COOP/COEP headers.' })
  return { crossOriginIsolated, sharedArrayBuffer, simd, relaxedSimd, opfs, workers, webCrypto, serviceWorker, fileProtocol, cores, limited: missing.length > 0, missing }
}
