// The similarity engine of the page: the page's atlas-core instance (../wasm/atlas-core.ts, atlasCore()); distances
// run over a worker pool when there are workers and cores, over one SharedArrayBuffer when the page is cross-origin
// isolated. A worker that fails is dropped and its work goes to the others; once every one has failed, the page's
// thread answers (pool.ts).
import { atlasCore, type AtlasCore, type Isa } from '../wasm/atlas-core'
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

export async function loadEngine(data: SimilarityData, opts: { workers: boolean; cores: number; shared: boolean }): Promise<Engine> {
  const loaded = await atlasCore()
  const { core, isa, isaCode: code } = loaded
  const notes = [...loaded.notes]
  const inline = new InlineDistancer(core)
  let distancer: Distancer = inline
  const size = Math.min(8, Math.max(0, opts.cores - 1))
  if (opts.workers && size >= 2) {
    let pool: WorkerPool | null = null
    try {
      pool = new WorkerPool(size, () => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }))
      await pool.broadcast({ type: 'init', module: core.module, isa, isaCode: code })
      distancer = new WorkerDistancer(pool, opts.shared, `${isa}${code !== core.isaCode ? ` (kernels ${code})` : ''}`, inline)
    } catch (e) {
      // the workers that did start are not left running
      pool?.terminate()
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

const engines = new WeakMap<SimilarityData, Promise<Engine>>()

/** One engine per snapshot's similarity data, started on first use (the Explorer's live top-k, lib/explore/topk.ts): the
 *  rows shared with the workers where the page is cross-origin isolated, a worker pool where there are cores; a failed
 *  start is tried again on the next call. It is started from the page's capabilities: before they
 *  are known (main.ts sets site.caps once capabilities() answers), an engine on the page's own thread answers and is not
 *  kept, so the first engine kept is the one the capabilities allow. */
export function engineFor(data: SimilarityData, caps: { workers: boolean; cores: number; sharedArrayBuffer: boolean } | null): Promise<Engine> {
  if (!caps) return loadEngine(data, { workers: false, cores: 1, shared: false })
  let p = engines.get(data)
  if (!p) {
    if (caps.sharedArrayBuffer) shareRows(data)
    p = loadEngine(data, { workers: caps.workers, cores: caps.cores, shared: caps.sharedArrayBuffer })
    engines.set(data, p)
    p.catch(() => engines.delete(data))
  }
  return p
}
