// A superseded similarity search (src/lib/similarity/search.ts, pool.ts): its jobs not yet at a worker are never sent,
// the answer of one already running is dropped unread, and the search rejects at once with an AbortError. And the
// engine the Explorer's top-k keeps (engine.ts engineFor) is the one the page's capabilities allow: one started before
// they are known runs on the page's thread and is not kept.
import { describe, expect, it, vi } from 'vitest'
import { WorkerPool, WorkerDistancer } from '../../src/lib/similarity/pool'
import { compareQuery, InlineDistancer, isAbortError, type DistanceJob } from '../../src/lib/similarity/search'
import type { SimilarityData } from '../../src/lib/similarity/data'
import type { AtlasCore } from '../../src/lib/wasm/atlas-core'

vi.mock('../../src/lib/wasm/atlas-core', async (original) => ({
  ...(await original<typeof import('../../src/lib/wasm/atlas-core')>()),
  atlasCore: vi.fn(async () => ({ core: { isa: 'scalar', isaCode: 0, module: null }, isa: 'scalar', isaCode: 0, notes: [] })),
}))

/** A worker that keeps what it is sent and answers when told to. */
class FakeWorker {
  onmessage: ((ev: MessageEvent) => void) | null = null
  onerror: ((ev: ErrorEvent) => void) | null = null
  sent: { id: number; type: string }[] = []
  postMessage(msg: { id: number; type: string }) {
    this.sent.push(msg)
  }
  answer(id: number, value: unknown) {
    this.onmessage?.({ data: { type: 'ok', id, value } } as MessageEvent)
  }
  terminate() {}
}
const rejection = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e)

describe('a superseded search', () => {
  it('a job still queued is never sent; one a worker runs is dropped unread; both reject at once', async () => {
    const workers: FakeWorker[] = []
    const pool = new WorkerPool(1, () => {
      const w = new FakeWorker()
      workers.push(w)
      return w as unknown as Worker
    })
    const ac = new AbortController()
    const running = pool.run({ type: 'distances' }, [], ac.signal)
    const queued = pool.run({ type: 'distances' }, [], ac.signal)
    const other = pool.run({ type: 'distances' })
    expect(workers[0].sent).toHaveLength(1)
    ac.abort()
    expect(isAbortError(await rejection(running))).toBe(true)
    expect(isAbortError(await rejection(queued))).toBe(true)
    // the running job's answer comes back and is dropped; the worker takes the next job, never the cancelled one
    workers[0].answer(workers[0].sent[0].id, new Float32Array([1]))
    expect(workers[0].sent).toHaveLength(2)
    workers[0].answer(workers[0].sent[1].id, new Float32Array([2]))
    expect(await other).toEqual(new Float32Array([2]))
    // a job asked for with a signal already aborted is not queued at all
    expect(isAbortError(await rejection(pool.run({ type: 'distances' }, [], ac.signal)))).toBe(true)
    expect(workers[0].sent).toHaveLength(2)
  })

  it('the distancers and compareQuery take the signal', async () => {
    const ac = new AbortController()
    ac.abort()
    const job = { q: { row: new Float32Array(4), t0: 0, t1: 1, noise: NaN }, c: { rows: new Float32Array(4), t0: new Float32Array(1), t1: new Float32Array(1), noise: new Float32Array(1), r: 4 } } as unknown as DistanceJob
    const inline = new InlineDistancer({ isa: 'scalar', distances: () => new Float32Array(1) } as unknown as AtlasCore)
    expect(isAbortError(await rejection(inline.distances(job, ac.signal)))).toBe(true)
    const w = new FakeWorker()
    const viaPool = new WorkerDistancer(new WorkerPool(1, () => w as unknown as Worker), false, 'scalar')
    expect(isAbortError(await rejection(viaPool.distances(job, ac.signal)))).toBe(true)
    expect(w.sent).toHaveLength(0)
    const q = job.q
    expect(isAbortError(await rejection(compareQuery({} as SimilarityData, {} as AtlasCore, inline, q, () => false, [], { signal: ac.signal })))).toBe(true)
  })
})

describe('the engine the Explorer keeps', () => {
  it('is started from the page’s capabilities; one started before they are known is not kept', async () => {
    const { engineFor } = await import('../../src/lib/similarity/engine')
    const data = {} as SimilarityData
    const early = [engineFor(data, null), engineFor(data, null)]
    expect(early[0]).not.toBe(early[1])
    expect((await early[0]).distancer.label).toContain('this page’s thread')
    const caps = { workers: false, cores: 1, sharedArrayBuffer: false }
    const kept = engineFor(data, caps)
    expect(engineFor(data, caps)).toBe(kept)
    expect(engineFor(data, null)).not.toBe(kept)
    expect(engineFor({} as SimilarityData, caps)).not.toBe(kept)
  })
})
