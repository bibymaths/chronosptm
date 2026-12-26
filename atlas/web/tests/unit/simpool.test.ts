// A similarity worker that fails (src/lib/similarity/pool.ts): its slot is dropped and its work answered on another
// worker, or on the page's thread once every worker has failed; no promise waits forever, and a search that cannot run
// at all fails in words. The workers are fakes; every number is INVENTED.
import { describe, expect, it } from 'vitest'
import { PoolBrokenError, WorkerDistancer, WorkerPool } from '../../src/lib/similarity/pool'
import { compareQuery, InlineDistancer, isAbortError, type DistanceJob } from '../../src/lib/similarity/search'
import type { PoolInfo, SimilarityData } from '../../src/lib/similarity/data'
import type { AtlasCore } from '../../src/lib/wasm/atlas-core'

/** A worker that keeps what it is sent, answers when told to, and can fail as a real one does (an error event, after
 *  the message that made it fail, or by itself); `failOnPost` fails it on every job it is sent. */
class FakeWorker {
  onmessage: ((ev: MessageEvent) => void) | null = null
  onerror: ((ev: ErrorEvent) => void) | null = null
  onmessageerror: ((ev: MessageEvent) => void) | null = null
  sent: { id: number; type: string }[] = []
  terminated = false
  constructor(readonly failOnPost = false) {}
  postMessage(msg: { id: number; type: string }) {
    this.sent.push(msg)
    if (this.failOnPost) queueMicrotask(() => this.fail('out of memory'))
  }
  answer(id: number, value: unknown) {
    this.onmessage?.({ data: { type: 'ok', id, value } } as MessageEvent)
  }
  fail(message: string) {
    this.onerror?.({ message, preventDefault() {} } as ErrorEvent)
  }
  terminate() {
    this.terminated = true
  }
}

/** settles within `ms`, or says it would wait forever */
const settled = <T,>(p: Promise<T>, ms = 1000) =>
  Promise.race([p.then((v) => ({ value: v }), (e: unknown) => ({ error: e as Error })), new Promise<'waits'>((r) => setTimeout(() => r('waits'), ms))])

const job = (n: number) => ({ q: { row: new Float32Array(16), t0: 0, t1: 1, noise: NaN }, c: { r: 16, rows: new Float32Array(16 * n), t0: new Float32Array(n), t1: new Float32Array(n), noise: new Float32Array(n) }, s: 16, minOverlap: 0.5, scaled: false, timeScale: null }) as unknown as DistanceJob

/** the page's own thread: distances 0, 1, 2, … for the candidates of a job */
const page = () => new InlineDistancer({ isa: 'scalar', distances: (_q: unknown, c: { t0: Float32Array }) => Float32Array.from(c.t0, (_, i) => i) } as unknown as AtlasCore)

function pool(n: number, failOnPost = false) {
  const workers: FakeWorker[] = []
  const p = new WorkerPool(n, () => {
    const w = new FakeWorker(failOnPost)
    workers.push(w)
    return w as unknown as Worker
  })
  return { p, workers }
}

describe('a similarity worker that fails', () => {
  it('is dropped, and the job it held is answered by another worker', async () => {
    const { p, workers } = pool(2)
    const a = p.run({ type: 'distances' })
    const b = p.run({ type: 'distances' })
    expect(workers.map((w) => w.sent.length)).toEqual([1, 1])
    workers[0].fail('a wasm trap')
    expect(workers[0].terminated).toBe(true)
    expect(p.broken).toBe(false)
    expect(p.alive).toBe(1)
    // the other worker answers its own job, then takes the one the failed worker held
    workers[1].answer(workers[1].sent[0].id, 'b')
    expect(workers[1].sent).toHaveLength(2)
    workers[1].answer(workers[1].sent[1].id, 'a')
    expect([await settled(a), await settled(b)]).toEqual([{ value: 'a' }, { value: 'b' }])
    // a later job goes to the worker left, never to the failed one
    const c = p.run({ type: 'distances' })
    expect(workers[0].sent).toHaveLength(1)
    workers[1].answer(workers[1].sent[2].id, 'c')
    expect(await settled(c)).toEqual({ value: 'c' })
  })

  it('a message it cannot read fails it too', async () => {
    const { p, workers } = pool(2)
    const a = p.run({ type: 'distances' })
    workers[0].onmessageerror?.({} as MessageEvent)
    expect(p.alive).toBe(1)
    workers[1].answer(workers[1].sent.at(-1)!.id, 'a')
    expect(await settled(a)).toEqual({ value: 'a' })
  })

  it('a job cancelled while its worker fails is not sent again', async () => {
    const { p, workers } = pool(2)
    const ac = new AbortController()
    const a = p.run({ type: 'distances' }, [], ac.signal)
    const b = p.run({ type: 'distances' })
    ac.abort()
    workers[0].fail('a wasm trap')
    workers[1].answer(workers[1].sent[0].id, 'b')
    expect(workers[1].sent).toHaveLength(1)
    expect(isAbortError((await settled(a) as { error: Error }).error)).toBe(true)
    expect(await settled(b)).toEqual({ value: 'b' })
  })

  it('every worker failing ends every job in words, at once, and every later one too: none waits forever', async () => {
    const { p, workers } = pool(3, true)
    const jobs = Array.from({ length: 7 }, () => p.run({ type: 'distances' }))
    const got = await Promise.all(jobs.map((j) => settled(j)))
    for (const g of got) {
      expect(g).not.toBe('waits')
      const e = (g as { error: Error }).error
      expect(e).toBeInstanceOf(PoolBrokenError)
      expect(e.message).toBe('every similarity worker failed (the last: out of memory)')
    }
    expect([p.broken, p.alive, workers.every((w) => w.terminated)]).toEqual([true, 0, true])
    const later = await settled(p.run({ type: 'distances' }))
    expect((later as { error: Error }).error.message).toBe('every similarity worker failed (the last: out of memory)')
    // a broadcast to a pool with no worker left fails in words too
    expect(((await settled(p.broadcast({ type: 'init' }))) as { error: Error }).error).toBeInstanceOf(PoolBrokenError)
  })

  it('a worker failing at init fails the broadcast, in words, without waiting for the others', async () => {
    const { p, workers } = pool(2)
    const init = p.broadcast({ type: 'init' })
    workers[1].fail('no WebAssembly here')
    const g = await settled(init)
    expect((g as { error: Error }).error.message).toBe('a similarity worker failed: no WebAssembly here')
  })
})

describe('the distancer over a pool whose workers all fail', () => {
  it('answers on the page’s thread, with the page’s numbers, and says so', async () => {
    const { p, workers } = pool(2, true)
    const d = new WorkerDistancer(p, false, 'relaxed', page())
    const got = await settled(Promise.all([d.distances(job(3)), d.distances(job(2))]))
    expect(got).toEqual({ value: [Float32Array.from([0, 1, 2]), Float32Array.from([0, 1])] })
    expect(p.broken).toBe(true)
    // later jobs go to the page's thread at once, without a worker
    const sent = workers.reduce((n, w) => n + w.sent.length, 0)
    expect(await settled(d.distances(job(1)))).toEqual({ value: Float32Array.from([0]) })
    expect(workers.reduce((n, w) => n + w.sent.length, 0)).toBe(sent)
    expect([d.parallel, d.label]).toEqual([1, 'this page’s thread, atlas-core scalar (the similarity workers failed)'])
  })

  it('a search over it gives the page’s answer, never a hang', async () => {
    const { p } = pool(4, true)
    const d = new WorkerDistancer(p, false, 'relaxed', page())
    // two pools of INVENTED rows, split over the four workers
    const pools = [{ pool: 0, start: 0, rows: 600, scaled: false }, { pool: 1, start: 600, rows: 300, scaled: true }] as unknown as PoolInfo[]
    const data = {
      k: 3, index: { grid: 16, min_overlap: 0.5 },
      candidates: (_start: number, count: number) => job(count).c,
    } as unknown as SimilarityData
    const core = { topK: (all: Float32Array, k: number) => ({ found: k, rows: Int32Array.from({ length: k }, (_, i) => i), dist: all.slice(0, k) }) } as unknown as AtlasCore
    const res = await settled(compareQuery(data, core, d, job(1).q, () => false, pools))
    expect(res).not.toBe('waits')
    expect((res as { value: { compared: number } }).value.compared).toBe(900)
  })

  it('without a page’s thread to fall back on, a search fails in words', async () => {
    const { p } = pool(2, true)
    const d = new WorkerDistancer(p, false, 'relaxed')
    const g = await settled(d.distances(job(2)))
    expect((g as { error: Error }).error.message).toBe('every similarity worker failed (the last: out of memory)')
  })
})
