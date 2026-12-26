// Speed (G5): each verified file is hashed once, on the page; the service worker keeps bytes without hashing them; the
// store (OPFS, or Cache Storage where OPFS cannot be written, never both) is content-addressed by sha256 and not hashed
// on read; the main chunk carries no contract validator; one SIMD detection; the service worker precaches only the wasm
// variants the page validated. Over the demo snapshot (INVENTED data); the service worker runs here in a vm with an
// in-memory Cache Storage, OPFS is an in-memory directory.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import vm from 'node:vm'
import { Snapshot, IntegrityError } from '../../src/lib/data/snapshot'
import { ShaCache } from '../../src/lib/data/opfs'
import { Decoder } from '../../src/lib/data/parquet-decode'
import { Atlas } from '../../src/lib/data/atlas'
import { shellManifest } from '../../scripts/shell'
import { SNAPSHOT, folderFetcher, haveSnapshot } from './helpers'

const web = resolve(__dirname, '../..')
const ORIGIN = 'http://127.0.0.1:4173'
const SCOPE = `${ORIGIN}/atlas/`

// ------------------------------------------------------------------ in-memory OPFS and Cache Storage
class Dir {
  files = new Map<string, Uint8Array>()
  async getFileHandle(name: string, o: { create?: boolean } = {}) {
    if (!this.files.has(name)) {
      if (!o.create) throw new DOMException(`${name} not found`, 'NotFoundError')
      this.files.set(name, new Uint8Array())
    }
    const files = this.files
    let at = name
    return {
      kind: 'file' as const,
      name,
      async getFile() {
        return new File([files.get(at)! as BlobPart], at)
      },
      async createWritable() {
        const parts: Uint8Array[] = []
        return {
          async write(b: Uint8Array) {
            parts.push(b.slice())
          },
          // a writable stream replaces the file only when it is closed
          async close() {
            const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
            let o = 0
            for (const p of parts) out.set(p, (o += p.length) - p.length)
            files.set(at, out)
          },
        }
      },
      async move(to: string) {
        files.set(to, files.get(at)!)
        files.delete(at)
        at = to
      },
    }
  }
  async removeEntry(name: string) {
    if (!this.files.delete(name)) throw new DOMException(`${name} not found`, 'NotFoundError')
  }
  async *entries() {
    for (const e of [...this.files]) yield e
  }
}

class MemCache {
  m = new Map<string, { body: ArrayBuffer; status: number; headers: [string, string][] }>()
  private key(r: RequestInfo | URL, o?: { ignoreSearch?: boolean }) {
    const u = new URL(typeof r === 'string' ? r : r instanceof URL ? r.href : r.url)
    if (o?.ignoreSearch) u.search = ''
    return u.href
  }
  async match(r: RequestInfo | URL, o?: { ignoreSearch?: boolean }) {
    const k = this.key(r, o)
    const e = this.m.get(k) ?? (o?.ignoreSearch ? [...this.m].find(([u]) => this.key(u, o) === k)?.[1] : undefined)
    return e ? new Response(e.body.slice(0), { status: e.status, headers: e.headers }) : undefined
  }
  async put(r: RequestInfo | URL, res: Response) {
    this.m.set(this.key(r), { body: await res.arrayBuffer(), status: res.status, headers: [...res.headers] })
  }
  async delete(r: RequestInfo | URL) {
    return this.m.delete(this.key(r))
  }
  async keys() {
    return [...this.m.keys()].map((u) => new Request(u))
  }
}
class MemCaches {
  c = new Map<string, MemCache>()
  async open(n: string) {
    if (!this.c.has(n)) this.c.set(n, new MemCache())
    return this.c.get(n)! as unknown as Cache
  }
  async delete(n: string) {
    return this.c.delete(n)
  }
  async keys() {
    return [...this.c.keys()]
  }
  async has(n: string) {
    return this.c.has(n)
  }
  async match(r: RequestInfo) {
    for (const c of this.c.values()) {
      const hit = await c.match(r)
      if (hit) return hit
    }
    return undefined
  }
}
const shaKeys = (caches: MemCaches) => [...(caches.c.get('atlas-data')?.m.keys() ?? [])].filter((u) => u.includes('/__sha256/'))

// ------------------------------------------------------------------ public/sw.js in a vm
function serviceWorker(caches: MemCaches, network: (url: string) => Promise<Response>) {
  const on: Record<string, ((e: any) => void)[]> = {}
  const g: any = {
    console, URL, URLSearchParams, Request, Response, Headers, TextDecoder, TextEncoder, Uint8Array, ArrayBuffer, Promise, JSON, Map, Set,
    crypto: globalThis.crypto,
    caches,
    fetch: (r: RequestInfo) => network(typeof r === 'string' ? r : r.url),
    location: new URL(`${SCOPE}sw.js`),
    registration: { scope: SCOPE, unregister: async () => true },
    skipWaiting: () => {},
    clients: { claim: async () => {}, matchAll: async () => [] },
    addEventListener: (t: string, f: (e: any) => void) => (on[t] ??= []).push(f),
  }
  g.self = g
  vm.runInNewContext(readFileSync(join(web, 'public/sw.js'), 'utf8'), g, { filename: 'sw.js' })
  return {
    async fetch(url: string): Promise<Response> {
      let answer: Promise<Response> | undefined
      for (const f of on.fetch ?? []) f({ request: new Request(url), respondWith: (p: Promise<Response>) => (answer = p) })
      return answer ? await answer : network(url)
    },
    async message(data: Record<string, unknown>): Promise<unknown> {
      let wait: Promise<unknown> | undefined
      let reply: unknown
      for (const f of on.message ?? []) f({ data, ports: [{ postMessage: (v: unknown) => (reply = v) }], waitUntil: (p: Promise<unknown>) => (wait = p) })
      await wait
      return reply
    },
    async install() {
      let wait: Promise<unknown> | undefined
      for (const f of on.install ?? []) f({ waitUntil: (p: Promise<unknown>) => (wait = p) })
      await wait
    },
  }
}

/** The demo snapshot over http: the page's './data/<path>' and the worker's absolute URLs. */
const disk = folderFetcher(SNAPSHOT)
const network = (url: string) => disk(url.startsWith(SCOPE) ? url.slice(SCOPE.length) : url)

/** Every sha256 computed (page, worker, store), by the bytes it was given. */
function digests() {
  const seen: Uint8Array[] = []
  const real = crypto.subtle.digest.bind(crypto.subtle)
  const spy = vi.spyOn(crypto.subtle, 'digest').mockImplementation((alg: AlgorithmIdentifier, data: BufferSource) => {
    const v = ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data as ArrayBuffer)
    seen.push(v.slice())
    return real(alg, data)
  })
  return { spy, of: (b: Uint8Array) => seen.filter((x) => x.length === b.length && x.every((v, i) => v === b[i])).length }
}
afterEach(() => vi.restoreAllMocks())

const FILE = 'export/studies.parquet'

describe.skipIf(!haveSnapshot)('a verified file is hashed once', () => {
  for (const kind of ['opfs', 'cache'] as const) {
    it(`a verified file is hashed once across page, worker and OPFS (store: ${kind === 'opfs' ? 'OPFS' : 'Cache Storage, no OPFS'})`, async () => {
      const caches = new MemCaches()
      const dir = new Dir()
      const store = async () => (kind === 'opfs' ? ShaCache.inDirectory(dir as unknown as FileSystemDirectoryHandle) : ShaCache.inCache(await caches.open('atlas-data'), SCOPE))
      const sw = serviceWorker(caches, network)
      await sw.install()
      const d = digests()
      // first visit: the page's fetches pass through its service worker
      const page = (u: string) => sw.fetch(new URL(u, SCOPE).href)
      const a = await Snapshot.load({ base: './data/', fetcher: page, cache: await store() })
      const bytes = await a.bytes(FILE)
      const sha = a.entry(FILE)!.sha256
      // the worker is asked to keep atlas.json as the page read it, and decodes the file the page hands it
      await sw.message({ type: 'keep-atlas', body: a.atlasBytes })
      const decoder = new Decoder()
      decoder.open(sha, bytes.slice().buffer)
      expect((await decoder.rows(sha, {})).rows.length).toBe(a.atlas.sections.export.studies)
      await new Atlas(a).studies()
      await vi.waitFor(async () => expect(await (await store()).get(sha, bytes.length)).not.toBeNull())
      // the next visit reads it from the store, by its sha256, without hashing it again
      const events: string[] = []
      const b = await Snapshot.load({ base: './data/', fetcher: page, cache: await store(), onEvent: (e) => e.path === FILE && events.push(e.kind) })
      expect(await b.bytes(FILE)).toEqual(bytes)
      expect(events).toEqual([kind])
      expect(d.of(bytes)).toBe(1)
      // one copy: in OPFS, or in Cache Storage under the key the service worker serves, never both
      expect(shaKeys(caches)).toEqual(kind === 'opfs' ? [] : [`${SCOPE}__sha256/${sha}`])
      expect([...dir.files.keys()]).toEqual(kind === 'opfs' ? [sha] : [])
      // offline, the worker answers atlas.json from what the page gave it
      const offline = serviceWorker(caches, async () => {
        throw new TypeError('offline')
      })
      expect(new Uint8Array(await (await offline.fetch(`${SCOPE}data/atlas.json`)).arrayBuffer())).toEqual(a.atlasBytes)
    })
  }

  it('a file whose sha256 differs is never stored, and a stored copy of the wrong size is dropped, not returned', async () => {
    const dir = new Dir()
    const tampered = folderFetcher(SNAPSHOT, { [FILE]: (x: Uint8Array) => { const c = x.slice(); c[100] ^= 1; return c } })
    const s = await Snapshot.load({ base: './data/', fetcher: tampered, cache: ShaCache.inDirectory(dir as unknown as FileSystemDirectoryHandle) })
    await expect(s.bytes(FILE)).rejects.toBeInstanceOf(IntegrityError)
    await new Promise((r) => setTimeout(r, 20))
    expect([...dir.files.keys()]).toEqual([])
    // a file cut short under its sha256 (a write that did not finish): removed and fetched again
    const sha = s.entry(FILE)!.sha256
    dir.files.set(sha, new Uint8Array([1, 2, 3]))
    const kinds: string[] = []
    const t = await Snapshot.load({ base: './data/', fetcher: disk, cache: ShaCache.inDirectory(dir as unknown as FileSystemDirectoryHandle), onEvent: (e) => kinds.push(e.kind) })
    expect((await t.bytes(FILE)).length).toBe(t.entry(FILE)!.bytes)
    expect(kinds).toEqual(['stale', 'network'])
  })

  it('the service worker hashes nothing: data passes through, a cached copy is served by its sha256, and it caches no data file itself', async () => {
    const caches = new MemCaches()
    const sw = serviceWorker(caches, network)
    await sw.install()
    const d = digests()
    const atlasJson = new Uint8Array(await (await sw.fetch(`${SCOPE}data/atlas.json`)).arrayBuffer())
    const body = new Uint8Array(await (await sw.fetch(`${SCOPE}data/${FILE}`)).arrayBuffer())
    expect(body.length).toBeGreaterThan(0)
    await sw.message({ type: 'keep-atlas', body: atlasJson })
    expect(d.spy).not.toHaveBeenCalled()
    expect(shaKeys(caches)).toEqual([])
    // a copy the page stored (Cache Storage, no OPFS) is what the worker answers with, offline too
    const sha = (JSON.parse(new TextDecoder().decode(atlasJson)).files as { path: string; sha256: string }[]).find((f) => f.path === FILE)!.sha256
    await ShaCache.inCache(await caches.open('atlas-data'), SCOPE).put(sha, body)
    const offline = serviceWorker(caches, async () => {
      throw new TypeError('offline')
    })
    expect(new Uint8Array(await (await offline.fetch(`${SCOPE}data/${FILE}`)).arrayBuffer())).toEqual(body)
    expect(d.spy).not.toHaveBeenCalled()
  })
})

describe('the service worker precaches only the wasm variants the page validated', () => {
  const files = ['assets/index-a.js', 'wasm/atlas/atlas-core-relaxed.wasm', 'wasm/atlas/atlas-core-scalar.wasm', 'wasm/atlas/atlas-core-simd128.wasm', 'wasm/manifest.json', 'wasm/sbmlsim/engine.wasm']
  it('shell.json keeps the variants apart', () => {
    expect(shellManifest(files, 'v1')).toEqual({
      version: 'v1',
      files: ['./', 'assets/index-a.js', 'wasm/manifest.json', 'wasm/sbmlsim/engine.wasm'],
      variants: ['wasm/atlas/atlas-core-relaxed.wasm', 'wasm/atlas/atlas-core-scalar.wasm', 'wasm/atlas/atlas-core-simd128.wasm'],
    })
  })
  it('installs without them, then keeps the ones the page names and no other', async () => {
    const caches = new MemCaches()
    const asked: string[] = []
    const shell = shellManifest(files, 'v1')
    const sw = serviceWorker(caches, async (url) => {
      const rel = url.slice(SCOPE.length)
      asked.push(rel)
      if (rel === 'shell.json') return new Response(JSON.stringify(shell))
      return rel === '' || files.includes(rel) ? new Response(`bytes of ${rel}`) : new Response('not found', { status: 404 })
    })
    await sw.install()
    expect(asked.filter((f) => f.endsWith('.wasm'))).toEqual(['wasm/sbmlsim/engine.wasm'])
    const { validatedVariants } = await import('../../src/lib/platform/caps')
    const mine = validatedVariants()
    expect(mine).toHaveLength(1)
    expect(mine[0]).toMatch(/^wasm\/atlas\/atlas-core-(relaxed|simd128|scalar)\.wasm$/)
    await sw.message({ type: 'precache-variants', files: [...mine, 'wasm/atlas/atlas-core-not-built.wasm', 'data/atlas.json'] })
    const kept = [...caches.c.get('atlas-shell')!.m.keys()].map((u) => u.slice(SCOPE.length)).filter((f) => f.endsWith('.wasm')).sort()
    expect(kept).toEqual(['wasm/sbmlsim/engine.wasm', ...mine.filter((f) => files.includes(f))].sort())
  })
})

describe('one SIMD detection', () => {
  it('atlas-core, sbmlsim-core and the capabilities read the same one, made once', async () => {
    vi.resetModules()
    const validate = vi.spyOn(WebAssembly, 'validate')
    const caps = await import('../../src/lib/platform/caps')
    const core = await import('../../src/lib/wasm/atlas-core')
    const engine = await import('../../src/lib/engine/engine')
    const c = await caps.capabilities()
    const isa = core.bestIsa()
    await expect(engine.openModel('run-open-1', null)).rejects.toThrow(/not read yet/)
    expect(caps.validatedVariants()).toEqual([`wasm/atlas/atlas-core-${isa}.wasm`])
    expect(isa).toBe(c.relaxedSimd ? 'relaxed' : c.simd ? 'simd128' : 'scalar')
    const probes = validate.mock.calls.map(([b]) => (b as Uint8Array).length)
    expect(probes.sort()).toEqual([caps.SIMD_PROBE.length, caps.RELAXED_SIMD_PROBE.length].sort())
  })
})

describe('the main chunk', () => {
  it('the main chunk imports no validator, no contract table and no Parquet decoder (build manifest)', { timeout: 300_000 }, async () => {
    const { build } = await import('vite')
    const res = await build({ root: web, configFile: join(web, 'vite.config.ts'), logLevel: 'silent', build: { write: false, manifest: true } })
    const outputs = (Array.isArray(res) ? res : [res]) as { output: { type: string; fileName: string; moduleIds?: string[]; source?: string | Uint8Array }[] }[]
    const files = outputs.flatMap((o) => o.output)
    const asset = files.find((f) => f.fileName === '.vite/manifest.json')
    expect(asset, 'the build manifest is emitted').toBeTruthy()
    const manifest = JSON.parse(typeof asset!.source === 'string' ? asset!.source : new TextDecoder().decode(asset!.source)) as Record<string, { file: string; isEntry?: boolean; imports?: string[]; dynamicImports?: string[] }>
    const entry = Object.keys(manifest).find((k) => manifest[k].isEntry)!
    expect(entry).toBe('index.html')
    // the main chunk: the entry and everything it imports statically (what loads before the first page draws)
    const main = new Set<string>()
    const todo = [entry]
    while (todo.length) {
      const k = todo.pop()!
      if (main.has(k)) continue
      main.add(k)
      todo.push(...(manifest[k].imports ?? []))
    }
    const byFile = new Map(files.filter((f) => f.type === 'chunk').map((f) => [f.fileName, f]))
    const modules = [...main].flatMap((k) => byFile.get(manifest[k].file)?.moduleIds ?? []).map((id) => id.replace(/^\0+/, '').replace(web, ''))
    expect(modules.some((m) => m === '/src/main.ts'), 'the entry module is found').toBe(true)
    expect(modules.filter((m) => /contracts\/generated\/|contracts\/(index|tables)\.ts$|\/node_modules\/(ajv|hyparquet|fzstd)\//.test(m))).toEqual([])
    // what the Explorer and the run pages need of them is still in the build, loaded lazily
    const lazy = files.filter((f) => f.type === 'chunk' && ![...main].some((k) => manifest[k].file === f.fileName)).flatMap((f) => f.moduleIds ?? [])
    expect(lazy.some((m) => /contracts\/generated\/manifest_1_7\.js$/.test(m))).toBe(true)
    expect(lazy.some((m) => /contracts\/generated\/tables\.ts$/.test(m))).toBe(true)
    expect(lazy.some((m) => /\/src\/lib\/data\/parquet-decode\.ts$/.test(m))).toBe(true)
  })
})
