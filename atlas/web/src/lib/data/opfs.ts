// chronosptm atlas: adapted from alignwave v0.1.0 (6efffdedec4e36e7e1b41f4ee7a652b83284ed32), web/src/lib/opfs.ts; MIT, © 2026 Abhinav Mishra. See COPIED.md.
// Changed: alignwave's OPFS tile store became the store of verified snapshot files, content-addressed by sha256: in
// OPFS (`/atlas-cache/<sha256>`), or where OPFS cannot be written in Cache Storage (`atlas-data`, key
// `./__sha256/<sha256>`, the key the service worker answers from); never in both. A file is stored only after the page
// has checked its sha256 against atlas.json, and is not hashed again, here or on read: its name is its sha256, and in
// OPFS it is written under a temporary name and moved to that name when complete (Cache Storage stores a response
// whole), so the file under a name is the verified file. A read checks its size against atlas.json: a file cut short
// is removed and reported, never returned. The probe, the lock helper and writeFile (sync access handle where the
// browser has one, else a writable stream) are alignwave's.

type Dir = FileSystemDirectoryHandle

const PREFIX = 'atlas-'
const LOCK = 'chronosptm-atlas-opfs-'
const CACHE = 'atlas-cache'
/** the service worker's data cache (public/sw.js DATA) */
export const DATA_CACHE = 'atlas-data'

/** Runs `f` while holding the Web Lock that marks directory `name` as in use; without Web Locks, just runs it. */
function withLock<T>(name: string, f: () => Promise<T>): Promise<T> {
  const locks = (navigator as any).locks
  return locks?.request ? locks.request(LOCK + name, f) : f()
}

let usable: Promise<boolean> | null = null

/** Whether OPFS works here (a directory can be created, written, read back and removed): probed once per page. */
export function opfsUsable(): Promise<boolean> {
  return (usable ??= probe())
}

async function probe(): Promise<boolean> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) return false
    const root = await navigator.storage.getDirectory()
    const probe = `${PREFIX}probe-${Math.random().toString(36).slice(2)}`
    return await withLock(probe, async () => {
      const d = await root.getDirectoryHandle(probe, { create: true })
      const f = await d.getFileHandle('p.bin', { create: true })
      await writeFile(f, new Uint8Array([1, 2, 3]))
      const back = new Uint8Array(await (await f.getFile()).arrayBuffer())
      await root.removeEntry(probe, { recursive: true })
      return back.length === 3 && back[2] === 3
    })
  } catch {
    return false
  }
}

async function writeFile(f: FileSystemFileHandle, bytes: Uint8Array) {
  const anyF = f as FileSystemFileHandle & { createSyncAccessHandle?: () => Promise<any> }
  if (typeof anyF.createSyncAccessHandle === 'function' && typeof (globalThis as any).WorkerGlobalScope !== 'undefined') {
    const h = await anyF.createSyncAccessHandle()
    try {
      h.truncate(0)
      h.write(bytes, { at: 0 })
      h.flush()
    } finally {
      h.close()
    }
    return
  }
  const w = await (f as any).createWritable()
  await w.write(bytes)
  await w.close()
}

const HEX64 = /^[0-9a-f]{64}$/

/** Where the bytes are: OPFS files or Cache Storage responses, by sha256. */
interface Backend {
  read(sha256: string): Promise<Uint8Array | null>
  write(sha256: string, bytes: Uint8Array, type: string): Promise<void>
  remove(name: string): Promise<void>
  names(): Promise<string[]>
}

function opfsBackend(dir: Dir): Backend {
  return {
    async read(sha) {
      try {
        return new Uint8Array(await (await (await dir.getFileHandle(sha)).getFile()).arrayBuffer())
      } catch {
        return null
      }
    },
    async write(sha, bytes) {
      // to a temporary name first, moved to `<sha256>` when complete (where the browser can move a file), so a write
      // cut short by a reload never leaves a partial file under the final name; a writable stream replaces the file
      // only when it is closed
      const tmp = `${sha}.part-${Math.random().toString(36).slice(2)}`
      try {
        const f = await dir.getFileHandle(tmp, { create: true })
        await writeFile(f, bytes)
        const move = (f as FileSystemFileHandle & { move?: (name: string) => Promise<void> }).move
        if (typeof move === 'function') await move.call(f, sha)
        else {
          await dir.removeEntry(tmp).catch(() => {})
          await writeFile(await dir.getFileHandle(sha, { create: true }), bytes)
        }
      } catch {
        /* quota or a browser without writable streams: the file stays in memory only */
        await dir.removeEntry(tmp).catch(() => {})
      }
    },
    async remove(name) {
      await dir.removeEntry(name).catch(() => {})
    },
    async names() {
      const out: string[] = []
      for await (const [name] of (dir as any).entries() as AsyncIterable<[string, unknown]>) out.push(name)
      return out
    },
  }
}

function cacheBackend(cache: Cache, scope: string): Backend {
  const key = (sha: string) => new URL(`__sha256/${sha}`, scope).href
  return {
    async read(sha) {
      try {
        const hit = await cache.match(key(sha))
        return hit ? new Uint8Array(await hit.arrayBuffer()) : null
      } catch {
        return null
      }
    },
    async write(sha, bytes, type) {
      try {
        await cache.put(key(sha), new Response(bytes as BodyInit, { headers: { 'Content-Type': type } }))
      } catch {
        /* quota: the file stays in memory only */
      }
    },
    async remove(name) {
      await cache.delete(key(name)).catch(() => false)
    },
    async names() {
      return (await cache.keys()).map((r) => r.url).filter((u) => u.includes('/__sha256/')).map((u) => u.slice(u.lastIndexOf('/') + 1))
    },
  }
}

/** The page's own scope: the folder of index.html, where the service worker is registered. */
const pageScope = () => new URL('./', location.href).href

/** Verified snapshot files, by sha256, never hashed again. `kind` says where they are kept. */
export class ShaCache {
  private constructor(
    readonly kind: 'opfs' | 'cache',
    private b: Backend,
  ) {}

  /** OPFS where the page can write it, else Cache Storage, else null (the files stay in memory for this tab). */
  static async open(): Promise<ShaCache | null> {
    try {
      if (await opfsUsable()) {
        const root = await navigator.storage.getDirectory()
        const c = ShaCache.inDirectory(await root.getDirectoryHandle(CACHE, { create: true }))
        void c.sweep()
        void dropCacheCopies()
        return c
      }
    } catch {
      /* no OPFS here (a private window, a browser without it): Cache Storage instead */
    }
    try {
      if (typeof caches !== 'undefined') return ShaCache.inCache(await caches.open(DATA_CACHE), pageScope())
    } catch {
      /* no Cache Storage either */
    }
    return null
  }

  /** OPFS: the files of this directory. */
  static inDirectory(dir: Dir): ShaCache {
    return new ShaCache('opfs', opfsBackend(dir))
  }

  /** Cache Storage: responses of this cache under `<scope>__sha256/<sha256>`. */
  static inCache(cache: Cache, scope: string): ShaCache {
    return new ShaCache('cache', cacheBackend(cache, scope))
  }

  /** The stored bytes, if present and of the size atlas.json lists (`size`); a stored file of another size is removed
   *  (`onCorrupt`) and null returned. Not hashed: the page checked them before storing them. */
  async get(sha256: string, size?: number, onCorrupt?: (sha: string) => void): Promise<Uint8Array | null> {
    if (!HEX64.test(sha256)) return null
    const bytes = await this.b.read(sha256)
    if (!bytes) return null
    if (size !== undefined && bytes.byteLength !== size) {
      onCorrupt?.(sha256)
      await this.b.remove(sha256)
      return null
    }
    return bytes
  }

  /** Stores bytes whose sha256 the caller has checked: only the page does, against atlas.json (snapshot.ts). */
  async put(sha256: string, bytes: Uint8Array, type = 'application/octet-stream'): Promise<void> {
    if (!HEX64.test(sha256)) return
    await this.b.write(sha256, bytes, type)
  }

  /** Removes temporary files left by writes that a reload cut short. */
  async sweep(): Promise<void> {
    try {
      for (const name of await this.b.names()) if (name.includes('.part-')) await this.b.remove(name)
    } catch {
      /* nothing to sweep */
    }
  }

  async clear(): Promise<void> {
    for (const name of await this.b.names()) await this.b.remove(name)
  }
}

/** With OPFS in use, Cache Storage holds no second copy: the `__sha256` entries an older site kept there are dropped. */
async function dropCacheCopies(): Promise<void> {
  try {
    if (typeof caches === 'undefined' || !(await caches.has(DATA_CACHE))) return
    const c = await caches.open(DATA_CACHE)
    for (const r of await c.keys()) if (r.url.includes('/__sha256/')) await c.delete(r)
  } catch {
    /* nothing to drop */
  }
}
