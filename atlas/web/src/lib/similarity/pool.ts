// chronosptm atlas: adapted from alignwave v0.1.0 (6efffdedec4e36e7e1b41f4ee7a652b83284ed32), web/src/lib/pool.ts;
// MIT, © 2026 Abhinav Mishra. See COPIED.md.
// Changed: one job type (the distances of a query to a slice of candidates), workers made by the caller, no tile
// protocol; a worker that fails (an error, or a message it sends that cannot be read) is dropped, and the jobs it held
// go to the workers left; when none is left the pool is broken: every job, queued or held, and every later one, fails
// at once with PoolBrokenError, in words, and WorkerDistancer answers it on the page's own thread instead; a job can be
// cancelled (run's `signal`: a job still queued is never sent; one a worker runs finishes there, its answer unread;
// one held by a worker that fails is not sent again).
import { supersededError, type DistanceJob, type Distancer } from './search'

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void }
interface Job {
  msg: any
  transfer: Transferable[]
  pending: Pending
  signal?: AbortSignal
  /** a job for any worker (run), sent again to another if its worker fails; a broadcast's is for its worker only */
  anyWorker: boolean
}
interface Slot {
  worker: Worker
  /** the jobs sent to this worker and not answered yet, by id */
  jobs: Map<number, Job>
}

/** Every worker of the pool failed, or the one a broadcast was for. */
export class PoolBrokenError extends Error {}

export class WorkerPool {
  /** the workers started */
  readonly size: number
  private slots: Slot[] = []
  private queue: Job[] = []
  private nextId = 1
  private dead = false
  /** why the pool is broken (every worker failed), once it is */
  private brokenBy: PoolBrokenError | null = null

  constructor(size: number, factory: () => Worker) {
    this.size = Math.max(1, Math.min(size, 16))
    for (let k = 0; k < this.size; k++) {
      const worker = factory()
      const slot: Slot = { worker, jobs: new Map() }
      worker.onmessage = (ev: MessageEvent) => this.onMessage(slot, ev.data)
      worker.onerror = (ev: ErrorEvent) => {
        ev.preventDefault()
        this.fail(slot, ev.message || 'unknown error')
      }
      worker.onmessageerror = () => this.fail(slot, 'a message from it could not be read')
      this.slots.push(slot)
    }
  }

  /** true once every worker has failed: the pool runs nothing more */
  get broken() {
    return this.brokenBy !== null
  }

  /** the workers that have not failed */
  get alive() {
    return this.slots.length
  }

  private onMessage(slot: Slot, data: { type: string; id: number; value?: unknown; message?: string }) {
    const job = slot.jobs.get(data.id)
    if (job) {
      slot.jobs.delete(data.id)
      if (data.type === 'error') job.pending.reject(new Error(data.message ?? 'similarity worker error'))
      else job.pending.resolve(data.value)
    }
    this.pump()
  }

  private post(slot: Slot, job: Job) {
    const id = this.nextId++
    slot.jobs.set(id, job)
    try {
      slot.worker.postMessage({ ...job.msg, id }, job.transfer)
    } catch (e) {
      // the job cannot be sent (its data cannot be cloned): it fails, the worker does not
      slot.jobs.delete(id)
      job.pending.reject(new Error(`a similarity job could not be sent to a worker: ${(e as Error).message}`))
    }
  }

  private pump() {
    while (this.queue.length) {
      const slot = this.slots.find((s) => s.jobs.size === 0)
      if (!slot) return
      this.post(slot, this.queue.shift()!)
    }
  }

  /** A worker failed: it is dropped (and terminated), its broadcast jobs fail, and its other jobs go to the front of
   *  the queue for the workers left, those cancelled meanwhile left out; with none left, the pool is broken. */
  private fail(slot: Slot, reason: string) {
    const at = this.slots.indexOf(slot)
    if (at < 0) return
    this.slots.splice(at, 1)
    try {
      slot.worker.terminate()
    } catch {
      // a worker that cannot be terminated is dropped all the same
    }
    const held = [...slot.jobs.values()]
    slot.jobs.clear()
    const again: Job[] = []
    for (const job of held) {
      if (!job.anyWorker) job.pending.reject(new PoolBrokenError(`a similarity worker failed: ${reason}`))
      else if (!job.signal?.aborted) again.push(job)
    }
    this.queue.unshift(...again)
    if (!this.slots.length) {
      this.brokenBy = new PoolBrokenError(`every similarity worker failed (the last: ${reason})`)
      this.failAll(this.brokenBy)
    } else this.pump()
  }

  /** `signal` cancels the job: one still queued leaves the queue unsent; one already posted cannot be stopped inside its
   *  worker's wasm, so it runs to the end there and its answer is dropped unread. Either way the promise rejects at once
   *  with supersededError(). On a broken pool it rejects at once with the PoolBrokenError. */
  run<T = any>(msg: any, transfer: Transferable[] = [], signal?: AbortSignal): Promise<T> {
    if (this.dead) return Promise.reject(new Error('pool terminated'))
    if (this.brokenBy) return Promise.reject(this.brokenBy)
    if (signal?.aborted) return Promise.reject(supersededError())
    return new Promise<T>((resolve, reject) => {
      const job: Job = { msg, transfer, pending: { resolve, reject }, signal, anyWorker: true }
      this.queue.push(job)
      signal?.addEventListener('abort', () => {
        const i = this.queue.indexOf(job)
        if (i >= 0) this.queue.splice(i, 1)
        reject(supersededError())
      }, { once: true })
      this.pump()
    })
  }

  /** `msg` to every worker left; rejects, in words, as soon as one of them fails (or when none is left). */
  broadcast(msg: any): Promise<unknown[]> {
    if (this.dead) return Promise.reject(new Error('pool terminated'))
    if (this.brokenBy) return Promise.reject(this.brokenBy)
    return Promise.all(this.slots.map((slot) => new Promise((resolve, reject) => this.post(slot, { msg, transfer: [], pending: { resolve, reject }, anyWorker: false }))))
  }

  private failAll(e: Error) {
    for (const slot of this.slots) {
      for (const job of slot.jobs.values()) job.pending.reject(e)
      slot.jobs.clear()
    }
    for (const job of this.queue) job.pending.reject(e)
    this.queue = []
  }

  terminate() {
    if (this.dead) return
    this.dead = true
    this.failAll(new Error('pool terminated'))
    for (const s of this.slots) s.worker.terminate()
    this.slots = []
  }
}

/** Distances over a worker pool. With `shared`, the candidate rows live in one SharedArrayBuffer every worker reads;
 * without, each job carries a copy of its slice. A worker that fails is dropped by the pool and its jobs go to the
 * others; once every worker has failed, `fallback` (the page's own thread, the same kernels and so the same numbers)
 * answers each job, and without one a job fails in words. */
export class WorkerDistancer implements Distancer {
  constructor(
    readonly pool: WorkerPool,
    readonly shared: boolean,
    readonly isa: string,
    readonly fallback?: Distancer,
  ) {}
  private get onPage() {
    return this.pool.broken && this.fallback !== undefined
  }
  get parallel() {
    return this.onPage ? this.fallback!.parallel : Math.max(1, this.pool.alive)
  }
  get label() {
    if (this.onPage) return `${this.fallback!.label} (the similarity workers failed)`
    const n = this.pool.alive
    const failed = this.pool.size - n
    return `${n} workers${failed ? ` (${failed} of ${this.pool.size} failed)` : ''}, atlas-core ${this.isa}, ${this.shared ? 'one SharedArrayBuffer' : 'copies per worker'}`
  }
  distances(j: DistanceJob, signal?: AbortSignal): Promise<Float32Array> {
    if (signal?.aborted) return Promise.reject(supersededError())
    if (this.onPage) return this.fallback!.distances(j, signal)
    const copy = (a: Float32Array) => (this.shared && a.buffer instanceof SharedArrayBuffer ? a : a.slice())
    const job: DistanceJob = { ...j, q: { ...j.q, row: j.q.row.slice() }, c: { ...j.c, rows: copy(j.c.rows), t0: copy(j.c.t0), t1: copy(j.c.t1), noise: copy(j.c.noise) } }
    return this.pool.run<Float32Array>({ type: 'distances', job }, [], signal).catch((e: unknown) => {
      // every worker failed: the page's thread answers, when there is one to fall back on
      if (e instanceof PoolBrokenError && this.fallback) return this.fallback.distances(j, signal)
      throw e
    })
  }
}
