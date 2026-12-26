// chronosptm atlas: adapted from alignwave v0.1.0 (6efffdedec4e36e7e1b41f4ee7a652b83284ed32), web/src/lib/pool.ts;
// MIT, © 2026 Abhinav Mishra. See COPIED.md.
// Changed: one job type (the distances of a query to a slice of candidates), workers made by the caller, no tile
// protocol; a worker that fails breaks the pool and the caller falls back to the page's own thread; a job can be
// cancelled (run's `signal`: a job still queued is never sent; one a worker runs finishes there, its answer unread).
import { supersededError, type DistanceJob, type Distancer } from './search'

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void }
interface Slot {
  worker: Worker
  inflight: number
}
interface Queued {
  msg: any
  transfer: Transferable[]
  pending: Pending
}

export class PoolBrokenError extends Error {}

export class WorkerPool {
  readonly size: number
  private slots: Slot[] = []
  private queue: Queued[] = []
  private pending = new Map<number, Pending>()
  private nextId = 1
  private dead = false
  broken = false

  constructor(size: number, factory: () => Worker) {
    this.size = Math.max(1, Math.min(size, 16))
    for (let k = 0; k < this.size; k++) {
      const worker = factory()
      const slot: Slot = { worker, inflight: 0 }
      worker.onmessage = (ev: MessageEvent) => this.onMessage(slot, ev.data)
      worker.onerror = (ev: ErrorEvent) => {
        ev.preventDefault()
        this.broken = true
        this.failAll(new PoolBrokenError(`a similarity worker failed: ${ev.message || 'unknown error'}`))
      }
      this.slots.push(slot)
    }
  }

  private onMessage(slot: Slot, data: { type: string; id: number; value?: unknown; message?: string }) {
    slot.inflight = Math.max(0, slot.inflight - 1)
    const p = this.pending.get(data.id)
    if (p) {
      this.pending.delete(data.id)
      if (data.type === 'error') p.reject(new Error(data.message ?? 'similarity worker error'))
      else p.resolve(data.value)
    }
    this.pump()
  }

  private post(slot: Slot, msg: any, transfer: Transferable[], pending: Pending) {
    const id = this.nextId++
    this.pending.set(id, pending)
    slot.inflight++
    slot.worker.postMessage({ ...msg, id }, transfer)
  }

  private pump() {
    while (this.queue.length) {
      const slot = this.slots.find((s) => s.inflight === 0)
      if (!slot) return
      const q = this.queue.shift()!
      this.post(slot, q.msg, q.transfer, q.pending)
    }
  }

  /** `signal` cancels the job: one still queued leaves the queue unsent; one already posted cannot be stopped inside its
   *  worker's wasm, so it runs to the end there and its answer is dropped unread. Either way the promise rejects at once
   *  with supersededError(). */
  run<T = any>(msg: any, transfer: Transferable[] = [], signal?: AbortSignal): Promise<T> {
    if (this.dead) return Promise.reject(new Error('pool terminated'))
    if (signal?.aborted) return Promise.reject(supersededError())
    return new Promise<T>((resolve, reject) => {
      const q: Queued = { msg, transfer, pending: { resolve, reject } }
      this.queue.push(q)
      signal?.addEventListener('abort', () => {
        const i = this.queue.indexOf(q)
        if (i >= 0) this.queue.splice(i, 1)
        reject(supersededError())
      }, { once: true })
      this.pump()
    })
  }

  broadcast(msg: any): Promise<unknown[]> {
    if (this.dead) return Promise.reject(new Error('pool terminated'))
    return Promise.all(this.slots.map((slot) => new Promise((resolve, reject) => this.post(slot, msg, [], { resolve, reject }))))
  }

  private failAll(e: Error) {
    for (const p of this.pending.values()) p.reject(e)
    this.pending.clear()
    for (const q of this.queue) q.pending.reject(e)
    this.queue = []
  }

  terminate() {
    if (this.dead) return
    this.dead = true
    for (const s of this.slots) s.worker.terminate()
    this.slots = []
    this.failAll(new Error('pool terminated'))
  }
}

/** Distances over a worker pool. With `shared`, the candidate rows live in one SharedArrayBuffer every worker reads;
 * without, each job carries a copy of its slice. */
export class WorkerDistancer implements Distancer {
  constructor(
    readonly pool: WorkerPool,
    readonly shared: boolean,
    readonly isa: string,
  ) {}
  get parallel() {
    return this.pool.size
  }
  get label() {
    return `${this.pool.size} workers, atlas-core ${this.isa}, ${this.shared ? 'one SharedArrayBuffer' : 'copies per worker'}`
  }
  distances(j: DistanceJob, signal?: AbortSignal): Promise<Float32Array> {
    if (signal?.aborted) return Promise.reject(supersededError())
    const copy = (a: Float32Array) => (this.shared && a.buffer instanceof SharedArrayBuffer ? a : a.slice())
    const job: DistanceJob = { ...j, q: { ...j.q, row: j.q.row.slice() }, c: { ...j.c, rows: copy(j.c.rows), t0: copy(j.c.t0), t1: copy(j.c.t1), noise: copy(j.c.noise) } }
    return this.pool.run<Float32Array>({ type: 'distances', job }, [], signal)
  }
}
