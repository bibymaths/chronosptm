// The similarity engine of the page: the best atlas-core module this engine validates (relaxed, simd128, scalar;
// WASM_ABI.md), checked against wasm/manifest.json; relaxed SIMD is kept only if its results equal the scalar
// kernels' bit for bit on a self-check (seeded INVENTED rows); distances run over a worker pool when there are
// workers and cores, over one SharedArrayBuffer when the page is cross-origin isolated.
import { AtlasCore, bestIsa, type Isa } from '../wasm/atlas-core'
import { wasmBytes } from '../wasm/load'
import { InlineDistancer, type Distancer } from './search'
import { WorkerPool, WorkerDistancer } from './pool'
import type { SimilarityData } from './data'

export interface Engine {
  core: AtlasCore
  isa: Isa
  isaCode: number
  notes: string[]
  distancer: Distancer
  data: SimilarityData
}

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** true when the module's current kernels give the same bits as its scalar kernels on seeded invented rows */
export function selfCheck(core: AtlasCore, code: number): boolean {
  const r = rng(7)
  const R = 64
  const n = 97
  const rows = Float32Array.from({ length: n * R }, () => r() * 4 - 2)
  const t0 = Float32Array.from({ length: n }, () => r() * 10)
  const t1 = Float32Array.from(t0, (x) => x + 5 + r() * 100)
  const noise = Float32Array.from({ length: n }, () => (r() < 0.2 ? NaN : 0.05 + r()))
  const c = { r: R, n, rows, t0, t1, noise }
  const q = { row: rows.subarray(0, R), t0: t0[0], t1: t1[0], noise: noise[0] }
  const run = () => [core.distances(q, c, 32, 0.5, true), core.distances(q, c, 32, 0.5, false), core.distances(q, c, 32, 0.5, true, 7.5)]
  core.setIsa(code)
  const a = run()
  core.setIsa(0)
  const b = run()
  core.setIsa(code)
  return a.every((x, i) => new Uint32Array(x.buffer).every((v, j) => v === new Uint32Array(b[i].buffer)[j]))
}

export async function loadEngine(data: SimilarityData, opts: { workers: boolean; cores: number; shared: boolean }): Promise<Engine> {
  const notes: string[] = []
  let isa = bestIsa()
  const bytes = await wasmBytes(`atlas/atlas-core-${isa}.wasm`)
  const core = await AtlasCore.create(bytes, isa)
  let code = core.isaCode
  if (isa === 'relaxed' && !selfCheck(core, 4)) {
    core.setIsa(3)
    code = 3
    notes.push('Relaxed SIMD validates here but its results differed from the scalar kernels on the self-check, so the simd128 kernels run instead.')
  } else if (isa === 'relaxed') notes.push('Relaxed SIMD validated and gave the same bits as the scalar kernels on the self-check.')
  if (isa === 'simd128' && !selfCheck(core, 3)) {
    core.setIsa(0)
    code = 0
    isa = 'scalar'
    notes.push('SIMD results differed from the scalar kernels on the self-check, so the scalar kernels run instead.')
  }
  let distancer: Distancer = new InlineDistancer(core)
  const size = Math.min(8, Math.max(0, opts.cores - 1))
  if (opts.workers && size >= 2) {
    try {
      const pool = new WorkerPool(size, () => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }))
      await pool.broadcast({ type: 'init', module: core.module, isa, isaCode: code })
      distancer = new WorkerDistancer(pool, opts.shared, `${isa}${code !== core.isaCode ? ` (kernels ${code})` : ''}`)
    } catch (e) {
      notes.push(`Workers could not start (${(e as Error).message}); the search runs on this page’s thread.`)
    }
  }
  return { core, isa, isaCode: code, notes, distancer, data }
}

/** The rows of the data in one SharedArrayBuffer, so that workers read them without a copy (cross-origin isolated). */
export function shareRows(data: SimilarityData): void {
  if (typeof SharedArrayBuffer !== 'function' || !globalThis.crossOriginIsolated) return
  for (const k of ['rows', 't0', 't1', 'noise'] as const) {
    const a = data[k] as Float32Array
    if (a.buffer instanceof SharedArrayBuffer) continue
    const s = new Float32Array(new SharedArrayBuffer(a.byteLength))
    s.set(a)
    ;(data as unknown as Record<string, Float32Array>)[k] = s
  }
}
