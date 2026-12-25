// The snapshot reader. atlas.json is read first; every other file is used only after its sha256 matched the one
// atlas.json lists for it (WebCrypto). A file whose sha256 differs is refused: it is never parsed, and the refusal is
// reported (the page shows it). Verified files are kept in memory and in OPFS (keyed by sha256, re-checked on read).
//
// Range reads: atlas.json has one sha256 per whole file, and a byte range of a file cannot be checked against it, so
// every file is read whole and checked before use (GAPS-web.md). Parquet lookups then read only the row groups whose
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

export class NotListedError extends Error {
  constructor(readonly path: string) {
    super(`${path} is not listed in atlas.json, so it cannot be checked and is not used`)
    this.name = 'NotListedError'
  }
}

export interface FileEvent {
  path: string
  /** network: fetched and verified; opfs: read from the cache and re-verified; refused: sha256 differs;
   *  stale: a cached copy no longer matched and was dropped (the file is then fetched again) */
  kind: 'network' | 'opfs' | 'refused' | 'failed' | 'stale'
  bytes: number
  message?: string
  ms: number
}

export type Fetcher = (url: string) => Promise<Response>

export interface SnapshotOptions {
  base?: string
  fetcher?: Fetcher
  /** use the OPFS cache (default: when available) */
  cache?: ShaCache | null
  onEvent?: (e: FileEvent) => void
}

export class Snapshot {
  private memory = new Map<string, Promise<Uint8Array>>()
  private byPath: Map<string, FileEntry>
  readonly stats = { networkBytes: 0, opfsBytes: 0, files: 0, refused: 0 }

  private constructor(
    readonly atlas: AtlasJson,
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
    const res = await fetcher(base + 'atlas.json')
    if (!res.ok) throw new Error(`atlas.json could not be read (HTTP ${res.status}): no snapshot is installed next to this page (npm run snapshot -- <dir>)`)
    const raw = new Uint8Array(await res.arrayBuffer())
    const atlas = JSON.parse(new TextDecoder().decode(raw)) as AtlasJson
    if (atlas.format !== FORMAT) throw new Error(`atlas.json has format ${JSON.stringify(atlas.format)}, not ${FORMAT}`)
    if (!Array.isArray(atlas.files)) throw new Error('atlas.json lists no files: the snapshot is not sealed (python -m atlas.build seal)')
    const cache = opts.cache === undefined ? await ShaCache.open().catch(() => null) : opts.cache
    return new Snapshot(atlas, await sha256Hex(raw), base, fetcher, cache, opts.onEvent ?? (() => {}))
  }

  entry(path: string): FileEntry | undefined {
    return this.byPath.get(path)
  }

  has(path: string): boolean {
    return this.byPath.has(path)
  }

  /** The files read (or being read) so far, with their sha256: what the service worker is asked to keep. */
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
    if (this.cache) {
      const hit = await this.cache.get(e.sha256, () => this.onEvent({ path, kind: 'stale', bytes: 0, ms: 0, message: 'the OPFS copy no longer matched its sha256 and was removed; fetched again' }))
      if (hit) {
        this.stats.opfsBytes += hit.byteLength
        this.stats.files++
        this.onEvent({ path, kind: 'opfs', bytes: hit.byteLength, ms: performance.now() - t0 })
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
    const got = await sha256Hex(bytes)
    if (got !== e.sha256) {
      this.stats.refused++
      const err = new IntegrityError(path, e.sha256, got)
      this.onEvent({ path, kind: 'refused', bytes: bytes.byteLength, ms: performance.now() - t0, message: err.message })
      throw err
    }
    this.stats.networkBytes += bytes.byteLength
    this.stats.files++
    this.onEvent({ path, kind: 'network', bytes: bytes.byteLength, ms: performance.now() - t0 })
    if (this.cache) void this.cache.put(e.sha256, bytes)
    return bytes
  }

  async text(path: string): Promise<string> {
    return new TextDecoder().decode(await this.bytes(path))
  }

  async json<T = unknown>(path: string): Promise<T> {
    return JSON.parse(await this.text(path)) as T
  }

  /** The verified bytes as their own ArrayBuffer (hyparquet, DuckDB, fflate). */
  async arrayBuffer(path: string): Promise<ArrayBuffer> {
    const b = await this.bytes(path)
    return b.buffer.byteLength === b.byteLength && b.byteOffset === 0 ? (b.buffer as ArrayBuffer) : (b.slice().buffer as ArrayBuffer)
  }
}
