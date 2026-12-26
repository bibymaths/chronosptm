// Parquet lookups over verified snapshot files. The decoding (hyparquet, parquet-decode.ts) runs in a worker
// (parquet.worker.ts): the page hands it each file's verified bytes once, keyed by their sha256, then asks it for rows.
// A lookup decodes only the row groups whose column statistics (min/max) can hold the value asked for, then keeps the
// rows that equal it. Nulls stay null (never 0); int64 values become numbers. Where the page has no worker, or its
// worker fails, the same decoder runs on the page, loaded only then.
import type { Snapshot } from './snapshot'
import type { Row } from './types'
import type { DecodeReply, Decoder, Footer, Found, Where } from './parquet-decode'

export type { Where } from './parquet-decode'

export interface ReadStats {
  groups: number
  read: number
}

/** The worker is gone (it did not start, or it failed): the page decodes from then on. */
class WorkerGone extends Error {}

interface Engine {
  open(key: string, buf: ArrayBuffer): Promise<Footer>
  rows(key: string, where: Where): Promise<Found>
}

class InWorker implements Engine {
  private next = 1
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>()
  private footers = new Map<string, Promise<Footer>>()
  private gone: WorkerGone | null = null

  constructor(private w: Worker) {
    w.onmessage = (ev: MessageEvent<DecodeReply>) => {
      const p = this.pending.get(ev.data.id)
      if (!p) return
      this.pending.delete(ev.data.id)
      if (ev.data.ok) p.resolve(ev.data.value)
      else p.reject(new Error(ev.data.message))
    }
    w.onerror = (ev: ErrorEvent) => {
      ev.preventDefault()
      this.fail(`the Parquet worker failed: ${ev.message || 'it did not start'}`)
    }
    w.onmessageerror = () => this.fail('a message from the Parquet worker could not be read')
  }

  private fail(message: string) {
    this.gone = new WorkerGone(message)
    for (const p of this.pending.values()) p.reject(this.gone)
    this.pending.clear()
    this.w.terminate()
  }

  private call<T>(msg: Record<string, unknown>): Promise<T> {
    if (this.gone) return Promise.reject(this.gone)
    return new Promise<T>((resolve, reject) => {
      const id = this.next++
      this.pending.set(id, { resolve, reject })
      try {
        // the bytes are copied to the worker; the page keeps its own (the snapshot's memory)
        this.w.postMessage({ ...msg, id })
      } catch (e) {
        this.pending.delete(id)
        reject(e as Error)
      }
    })
  }

  open(key: string, buf: ArrayBuffer): Promise<Footer> {
    let f = this.footers.get(key)
    if (!f) {
      f = this.call<Footer>({ op: 'open', key, buf })
      this.footers.set(key, f)
      f.catch(() => this.footers.delete(key))
    }
    return f
  }

  rows(key: string, where: Where): Promise<Found> {
    return this.call<Found>({ op: 'rows', key, where })
  }
}

class OnPage implements Engine {
  private d: Promise<Decoder> | null = null
  private decoder() {
    return (this.d ??= import('./parquet-decode').then((m) => new m.Decoder()))
  }
  async open(key: string, buf: ArrayBuffer): Promise<Footer> {
    return (await this.decoder()).open(key, buf)
  }
  async rows(key: string, where: Where): Promise<Found> {
    return (await this.decoder()).rows(key, where)
  }
}

let engine: Engine | null = null
let page: OnPage | null = null
const onPage = () => (page ??= new OnPage())

function current(): Engine {
  if (!engine) {
    engine = onPage()
    if (typeof Worker === 'function')
      try {
        engine = new InWorker(new Worker(new URL('./parquet.worker.ts', import.meta.url), { type: 'module' }))
      } catch {
        /* no module workers here: the page decodes */
      }
  }
  return engine
}

interface Opened {
  key: string
  footer: Footer
  engine: Engine
}

const opened = new WeakMap<Snapshot, Map<string, Promise<Opened>>>()

function open(s: Snapshot, path: string): Promise<Opened> {
  let m = opened.get(s)
  if (!m) opened.set(s, (m = new Map()))
  let p = m.get(path)
  if (!p) {
    p = s.arrayBuffer(path).then(async (buf) => {
      const key = s.entry(path)!.sha256
      const e = current()
      return { key, footer: await e.open(key, buf), engine: e }
    })
    m.set(path, p)
    p.catch(() => m!.delete(path))
  }
  return p
}

/** `f` over the opened file; if the worker is gone, once more with the page's decoder. */
async function using<T>(s: Snapshot, path: string, f: (o: Opened) => Promise<T>): Promise<T> {
  try {
    return await f(await open(s, path))
  } catch (e) {
    if (!(e instanceof WorkerGone)) throw e
    engine = onPage()
    opened.get(s)?.delete(path)
    return f(await open(s, path))
  }
}

/** A plain copy of `where` (a reactive array cannot be posted to a worker). */
const plainWhere = (where: Where): Where => Object.fromEntries(Object.entries(where).map(([k, v]) => [k, Array.isArray(v) ? [...v] : v]))

/** Rows of a Parquet file of the snapshot, optionally only those equal to `where` (row groups pruned by statistics). */
export async function readRows<T = Row>(s: Snapshot, path: string, where: Where = {}, stats?: ReadStats): Promise<T[]> {
  const found = await using(s, path, (o) => o.engine.rows(o.key, plainWhere(where)))
  if (stats) {
    stats.groups += found.groups
    stats.read += found.read
  }
  return found.rows as T[]
}

/** Number of rows (from the footer, nothing decoded). */
export async function rowCount(s: Snapshot, path: string): Promise<number> {
  return (await using(s, path, async (o) => o.footer)).numRows
}

/** The top-level columns of a Parquet file with their physical type (from the footer, nothing decoded). */
export async function columnsOf(s: Snapshot, path: string): Promise<{ name: string; type: string; logical: string | null }[]> {
  return (await using(s, path, async (o) => o.footer)).columns
}
