// chronosptm atlas: adapted from alignwave v0.1.0 (6efffdedec4e36e7e1b41f4ee7a652b83284ed32), web/src/lib/opfs.ts; MIT, © 2026 Abhinav Mishra. See COPIED.md.
// Changed: alignwave's OPFS tile store became a cache of verified snapshot files keyed by their sha256
// (`/atlas-cache/<sha256>`). A file is written only after its sha256 matched atlas.json, and is checked again on
// every read: a cached file whose sha256 differs is deleted and reported, never returned. The probe, the lock helper
// and writeFile (sync access handle where the browser has one, else a writable stream) are alignwave's.
import { sha256Hex } from './sha256'

type Dir = FileSystemDirectoryHandle

const PREFIX = 'atlas-'
const LOCK = 'chronosptm-atlas-opfs-'
const CACHE = 'atlas-cache'

/** Runs `f` while holding the Web Lock that marks directory `name` as in use; without Web Locks, just runs it. */
function withLock<T>(name: string, f: () => Promise<T>): Promise<T> {
  const locks = (navigator as any).locks
  return locks?.request ? locks.request(LOCK + name, f) : f()
}

/** Whether OPFS works here (a directory can be created, written, read back and removed). */
export async function opfsUsable(): Promise<boolean> {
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

/** Verified snapshot files, by sha256. Every read re-checks the sha256. */
export class ShaCache {
  private constructor(private dir: Dir) {}

  static async open(): Promise<ShaCache | null> {
    try {
      const root = await navigator.storage.getDirectory()
      const c = new ShaCache(await root.getDirectoryHandle(CACHE, { create: true }))
      void c.sweep()
      return c
    } catch {
      return null
    }
  }

  /** The cached bytes if present and their sha256 still matches; a mismatching file is removed (`corrupt`). */
  async get(sha256: string, onCorrupt?: (sha: string) => void): Promise<Uint8Array | null> {
    if (!HEX64.test(sha256)) return null
    let bytes: Uint8Array
    try {
      const f = await this.dir.getFileHandle(sha256)
      bytes = new Uint8Array(await (await f.getFile()).arrayBuffer())
    } catch {
      return null
    }
    if ((await sha256Hex(bytes)) !== sha256) {
      onCorrupt?.(sha256)
      await this.dir.removeEntry(sha256).catch(() => {})
      return null
    }
    return bytes
  }

  /** Stores bytes the caller has verified; checked once more here, so the cache never holds a wrong file. The bytes
   *  go to a temporary name first and are moved to `<sha256>` when complete (where the browser can move a file), so a
   *  write cut short by a reload never leaves a partial file under the final name. */
  async put(sha256: string, bytes: Uint8Array): Promise<void> {
    if (!HEX64.test(sha256) || (await sha256Hex(bytes)) !== sha256) return
    const tmp = `${sha256}.part-${Math.random().toString(36).slice(2)}`
    try {
      const f = await this.dir.getFileHandle(tmp, { create: true })
      await writeFile(f, bytes)
      const move = (f as FileSystemFileHandle & { move?: (name: string) => Promise<void> }).move
      if (typeof move === 'function') await move.call(f, sha256)
      else {
        await this.dir.removeEntry(tmp).catch(() => {})
        await writeFile(await this.dir.getFileHandle(sha256, { create: true }), bytes)
      }
    } catch {
      /* quota or a browser without writable streams: the file stays in memory only */
      await this.dir.removeEntry(tmp).catch(() => {})
    }
  }

  /** Removes temporary files left by writes that a reload cut short. */
  async sweep(): Promise<void> {
    try {
      for await (const [name] of (this.dir as any).entries() as AsyncIterable<[string, unknown]>) if (name.includes('.part-')) await this.dir.removeEntry(name).catch(() => {})
    } catch {
      /* nothing to sweep */
    }
  }

  async clear(): Promise<void> {
    for await (const [name] of (this.dir as any).entries() as AsyncIterable<[string, unknown]>) await this.dir.removeEntry(name).catch(() => {})
  }
}
