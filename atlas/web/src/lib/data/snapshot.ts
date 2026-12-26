// The snapshot reader. atlas.json is read first; every other file is used only after its sha256 matched the one
// atlas.json lists for it (WebCrypto). A file whose sha256 differs is refused: it is never parsed, and the refusal is
// reported (the page shows it). Each file is hashed once, here, as it comes from the network; verified files are kept
// in memory and in the store (opfs.ts: OPFS, or Cache Storage where OPFS cannot be written), content-addressed by
// sha256 and read back without hashing them again. Nothing else hashes them: not the service worker, not the Parquet
// worker.
//
// Trust boundary (docs/atlas/GAPS.md): bytes from the network are hashed once before they are shown or stored; the
// browser's own store is trusted at rest (not re-hashed on read); Data sources labels such reads "from this browser's
// store, verified when downloaded".
//
// Range reads: atlas.json has one sha256 per whole file, and a byte range of a file cannot be checked against it, so
// every file is read whole and checked before use (docs/atlas/GAPS.md). Parquet lookups then read only the row groups whose
// column statistics can hold the value asked for (parquet.ts).
import { sha256Hex } from './sha256'
import { ShaCache } from './opfs'
import type { AtlasJson, FileEntry } from './types'

export const FORMAT = 'chronosptm-atlas/1'

export class IntegrityError extends Error {
  constructor(
    readonly path: string,
    readonly expected: string,
    readonly got: string,
  ) {
    super(`${path} was refused: its sha256 is ${got}, atlas.json lists ${expected}`)
    this.name = 'IntegrityError'
  }
}

/** A refusal in a tab left open across a snapshot deploy: atlas.json, read again, is no longer the one this page read,
 *  so the file's sha256 differs because the snapshot was replaced, not because the file was changed on its way. */
export class SnapshotUpdatedError extends IntegrityError {
  static readonly WORDS = 'This snapshot was updated. Reload the page to see the new one.'
  constructor(path: string, expected: string, got: string) {
    super(path, expected, got)
    this.message = SnapshotUpdatedError.WORDS
    this.name = 'SnapshotUpdatedError'
  }
}

export class NotListedError extends Error {
  constructor(readonly path: string) {
    super(`${path} is not listed in atlas.json, so it cannot be checked and is not used`)
    this.name = 'NotListedError'
  }
}

export interface FileEvent {
  path: string
  /** network: fetched and verified (hashed once); opfs, cache: read from the store (OPFS, or Cache Storage where OPFS
   *  cannot be written) by its sha256, verified when it was stored; refused: sha256 differs; stale: a stored copy was
   *  not the size atlas.json lists and was dropped (the file is then fetched again); updated: sha256 differs because
   *  the snapshot was replaced since this page read atlas.json (SnapshotUpdatedError) */
  kind: 'network' | 'opfs' | 'cache' | 'refused' | 'failed' | 'stale' | 'updated'
  bytes: number
  message?: string
  ms: number
}

export type Fetcher = (url: string) => Promise<Response>

export interface SnapshotOptions {
  base?: string
  fetcher?: Fetcher
  /** the store of verified files (default: OPFS, else Cache Storage, where available; null: memory only) */
  cache?: ShaCache | null
  onEvent?: (e: FileEvent) => void
}

export class Snapshot {
  private memory = new Map<string, Promise<Uint8Array>>()
  private byPath: Map<string, FileEntry>
  /** whether atlas.json was replaced on the server (in flight, or known to be) */
  private replacedCheck: Promise<boolean> | null = null
  readonly stats = { networkBytes: 0, opfsBytes: 0, cacheBytes: 0, files: 0, refused: 0 }

  private constructor(
    readonly atlas: AtlasJson,
    /** atlas.json as this page read it (the service worker keeps these bytes for offline use) */
    readonly atlasBytes: Uint8Array,
    readonly atlasSha256: string,
    readonly base: string,
    private fetcher: Fetcher,
    private cache: ShaCache | null,
    private onEvent: (e: FileEvent) => void,
  ) {
    this.byPath = new Map(atlas.files.map((f) => [f.path, f]))
  }

  static async load(opts: SnapshotOptions = {}): Promise<Snapshot> {
    const base = opts.base ?? './data/'
    const fetcher = opts.fetcher ?? ((u: string) => fetch(u, { cache: 'no-cache' }))
    // the store is chosen (OPFS probed) while atlas.json is on its way
    const store = opts.cache === undefined ? ShaCache.open().catch(() => null) : Promise.resolve(opts.cache)
    const res = await fetcher(base + 'atlas.json')
    if (!res.ok) throw new Error(`atlas.json could not be read (HTTP ${res.status}): no snapshot is installed next to this page (npm run snapshot -- <dir>)`)
    const raw = new Uint8Array(await res.arrayBuffer())
    const atlas = JSON.parse(new TextDecoder().decode(raw)) as AtlasJson
    if (atlas.format !== FORMAT) throw new Error(`atlas.json has format ${JSON.stringify(atlas.format)}, not ${FORMAT}`)
    if (!Array.isArray(atlas.files)) throw new Error('atlas.json lists no files: the snapshot is not sealed (python -m atlas.build seal)')
    return new Snapshot(atlas, raw, await sha256Hex(raw), base, fetcher, await store, opts.onEvent ?? (() => {}))
  }

  entry(path: string): FileEntry | undefined {
    return this.byPath.get(path)
  }

  has(path: string): boolean {
    return this.byPath.has(path)
  }

  /** The files read (or being read) so far, with their sha256. */
  held(): { path: string; sha256: string }[] {
    return [...this.memory.keys()].map((path) => ({ path, sha256: this.byPath.get(path)!.sha256 }))
  }

  get files(): FileEntry[] {
    return this.atlas.files
  }

  url(path: string): string {
    return this.base + path
  }

  /** The verified bytes of a listed file. Throws IntegrityError (refused) or NotListedError. */
  bytes(path: string): Promise<Uint8Array> {
    let p = this.memory.get(path)
    if (!p) {
      p = this.read(path)
      this.memory.set(path, p)
      // a failed read is not cached: the next call tries again (a refused file is refused again)
      p.catch(() => this.memory.delete(path))
    }
    return p
  }

  private async read(path: string): Promise<Uint8Array> {
    const e = this.byPath.get(path)
    if (!e) throw new NotListedError(path)
    const t0 = performance.now()
    const cache = this.cache
    if (cache) {
      const where = cache.kind === 'opfs' ? 'OPFS' : 'Cache Storage'
      const hit = await cache.get(e.sha256, e.bytes, () => this.onEvent({ path, kind: 'stale', bytes: 0, ms: 0, message: `the copy in ${where} was not the size atlas.json lists and was removed; fetched again` }))
      if (hit) {
        if (cache.kind === 'opfs') this.stats.opfsBytes += hit.byteLength
        else this.stats.cacheBytes += hit.byteLength
        this.stats.files++
        this.onEvent({ path, kind: cache.kind, bytes: hit.byteLength, ms: performance.now() - t0 })
        return hit
      }
    }
    let res: Response
    try {
      res = await this.fetcher(this.url(path))
    } catch (err) {
      this.onEvent({ path, kind: 'failed', bytes: 0, ms: performance.now() - t0, message: (err as Error).message })
      throw new Error(`${path} could not be fetched: ${(err as Error).message}`, { cause: err })
    }
    if (!res.ok) {
      this.onEvent({ path, kind: 'failed', bytes: 0, ms: performance.now() - t0, message: `HTTP ${res.status}` })
      throw new Error(`${path} could not be fetched (HTTP ${res.status})`)
    }
    const bytes = new Uint8Array(await res.arrayBuffer())
    // the one hash of this file: the store keeps it under this sha256, and nothing hashes it again
    const got = await sha256Hex(bytes)
    if (got !== e.sha256) {
      this.stats.refused++
      if (await this.replaced()) {
        const err = new SnapshotUpdatedError(path, e.sha256, got)
        this.onEvent({ path, kind: 'updated', bytes: bytes.byteLength, ms: performance.now() - t0, message: err.message })
        throw err
      }
      const err = new IntegrityError(path, e.sha256, got)
      this.onEvent({ path, kind: 'refused', bytes: bytes.byteLength, ms: performance.now() - t0, message: err.message })
      throw err
    }
    this.stats.networkBytes += bytes.byteLength
    this.stats.files++
    this.onEvent({ path, kind: 'network', bytes: bytes.byteLength, ms: performance.now() - t0 })
    if (cache) void cache.put(e.sha256, bytes, res.headers.get('Content-Type') ?? 'application/octet-stream')
    return bytes
  }

  /** On a refusal: whether the snapshot was replaced since this page read atlas.json (a tab left open across a
   *  deploy). atlas.json is read again once and its bytes compared with the ones this page read; they are never used.
   *  A replacement, once seen, is kept; an atlas.json that did not change (or cannot be read) is read again at the
   *  next refusal. */
  private replaced(): Promise<boolean> {
    if (!this.replacedCheck) {
      const check = (async () => {
        try {
          const res = await this.fetcher(this.base + 'atlas.json')
          if (!res.ok) return false
          const now = new Uint8Array(await res.arrayBuffer())
          return now.length !== this.atlasBytes.length || now.some((b, i) => b !== this.atlasBytes[i])
        } catch {
          return false
        }
      })()
      this.replacedCheck = check
      void check.then((r) => {
        if (!r && this.replacedCheck === check) this.replacedCheck = null
      })
    }
    return this.replacedCheck
  }

  /** Reads every file of `paths` not read or stored yet (each checked once and stored): the whole snapshot offline.
   *  Resolves with how many of them are held now. */
  async keep(paths: string[]): Promise<{ held: number; total: number }> {
    let held = 0
    for (const path of paths) {
      const e = this.byPath.get(path)
      if (!e) continue
      try {
        if (this.memory.has(path) || (this.cache && (await this.cache.get(e.sha256, e.bytes)))) held++
        else if (await this.read(path)) held++
      } catch {
        /* refused or offline: not held */
      }
    }
    return { held, total: paths.length }
  }

  async text(path: string): Promise<string> {
    return new TextDecoder().decode(await this.bytes(path))
  }

  async json<T = unknown>(path: string): Promise<T> {
    return JSON.parse(await this.text(path)) as T
  }

  /** The verified bytes as their own ArrayBuffer (hyparquet, fflate). */
  async arrayBuffer(path: string): Promise<ArrayBuffer> {
    const b = await this.bytes(path)
    return b.buffer.byteLength === b.byteLength && b.byteOffset === 0 ? (b.buffer as ArrayBuffer) : (b.slice().buffer as ArrayBuffer)
  }
}
