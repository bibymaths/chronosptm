// Speed (G5): each verified file is hashed once, on the page; the service worker keeps bytes without hashing them; the
// store (OPFS, or Cache Storage where OPFS cannot be written, never both) is content-addressed by sha256 and not hashed
// on read; the main chunk carries no contract validator; one SIMD detection; the service worker precaches only the wasm
// variants the page validated. Over the demo snapshot (INVENTED data); the service worker runs here in a vm with an
// in-memory Cache Storage, OPFS is an in-memory directory.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import vm from 'node:vm'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { Snapshot, IntegrityError } from '../../src/lib/data/snapshot'
import { ShaCache } from '../../src/lib/data/opfs'
import { Decoder } from '../../src/lib/data/parquet-decode'
import { Atlas } from '../../src/lib/data/atlas'
import { shellManifest } from '../../scripts/shell'
import { SNAPSHOT, folderFetcher, haveSnapshot } from './helpers'

const web = resolve(__dirname, '../..')
/** whether git here has the tag (a shallow CI checkout has none) */
const tagged = (tag: string) => {
  try {
    execFileSync('git', ['rev-parse', '--verify', '--quiet', `refs/tags/${tag}`], { cwd: web, stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}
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
/** The pages and workers the browser has open (clients.matchAll), and what the worker posted to each. */
interface World {
  open: string[]
  told: [string, unknown][]
}
function serviceWorker(caches: MemCaches, network: (url: string) => Promise<Response>, file = 'public/sw.js', world: World = { open: [], told: [] }) {
  const on: Record<string, ((e: any) => void)[]> = {}
  const g: any = {
    console, URL, URLSearchParams, Request, Response, Headers, TextDecoder, TextEncoder, Uint8Array, ArrayBuffer, Promise, JSON, Map, Set,
    crypto: globalThis.crypto,
    caches,
    fetch: (r: RequestInfo) => network(typeof r === 'string' ? r : r.url),
    location: new URL(`${SCOPE}sw.js`),
    registration: { scope: SCOPE, unregister: async () => true },
    skipWaiting: () => {},
    clients: {
      claim: async () => {},
      matchAll: async () => world.open.map((id) => ({ id })),
      get: async (id: string) => (world.open.includes(id) ? { id, postMessage: (m: unknown) => world.told.push([id, m]) } : undefined),
    },
    addEventListener: (t: string, f: (e: any) => void) => (on[t] ??= []).push(f),
  }
  g.self = g
  vm.runInNewContext(readFileSync(join(web, file), 'utf8'), g, { filename: file })
  // every promise an event handed to waitUntil, so a test can wait until the worker has nothing left to do
  const pending: Promise<unknown>[] = []
  const waitUntil = (p: Promise<unknown>) => void pending.push(p.catch(() => {}))
  const request = (url: string, mode?: 'navigate') => {
    const r = new Request(url)
    // Node's Request cannot be made with mode "navigate"; the worker reads only the property
    if (mode) Object.defineProperty(r, 'mode', { value: mode })
    return r
  }
  const fetchEvent = async (r: Request, clientId = '', resultingClientId = ''): Promise<Response> => {
    let answer: Promise<Response> | undefined
    for (const f of on.fetch ?? []) f({ request: r, clientId, resultingClientId, respondWith: (p: Promise<Response>) => (answer = p), waitUntil })
    return answer ? await answer : network(r.url)
  }
  return {
    /** a request of page (client) `page` */
    fetch: (url: string, page = '') => fetchEvent(request(url), page),
    /** a page load: the navigation request for `url`, of the page (client) `page` it makes */
    navigate: (url: string, page = '') => fetchEvent(request(url, 'navigate'), '', page),
    async message(data: Record<string, unknown>, page = ''): Promise<unknown> {
      let wait: Promise<unknown> | undefined
      let reply: unknown
      for (const f of on.message ?? []) f({ data, source: page ? { id: page } : null, ports: [{ postMessage: (v: unknown) => (reply = v) }], waitUntil: (p: Promise<unknown>) => (wait = p) })
      await wait
      return reply
    },
    async install() {
      let wait: Promise<unknown> | undefined
      for (const f of on.install ?? []) f({ waitUntil: (p: Promise<unknown>) => (wait = p) })
      await wait
    },
    async activate() {
      let wait: Promise<unknown> | undefined
      for (const f of on.activate ?? []) f({ waitUntil: (p: Promise<unknown>) => (wait = p) })
      await wait
    },
    /** resolves once every waitUntil handed to the worker so far has settled */
    async idle() {
      while (pending.length) await pending.shift()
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
    const kept = [...caches.c.get('atlas-shell-v1')!.m.keys()].map((u) => u.slice(SCOPE.length)).filter((f) => f.endsWith('.wasm')).sort()
    expect(kept).toEqual(['wasm/sbmlsim/engine.wasm', ...mine.filter((f) => files.includes(f))].sort())
  })
})

// A deploy changes the site's files but not sw.js, so the browser installs no new worker: the worker that holds the
// last version's files checks shell.json's version on every page load (the navigation, and the page's precache-shell).
describe('a deploy replaces the shell the service worker holds', () => {
  const VARIANTS = ['wasm/atlas/atlas-core-relaxed.wasm', 'wasm/atlas/atlas-core-scalar.wasm', 'wasm/atlas/atlas-core-simd128.wasm']
  const LICENCE = 'THIRD_PARTY-LICENSES.txt'
  /** A built site: dist's files (shell.json lists them) and their bytes, each saying which version it is. */
  const deploy = (version: string) => {
    const files = ['index.html', `assets/index-${version}.js`, `assets/only-in-${version}.js`, LICENCE, 'wasm/manifest.json', 'wasm/sbmlsim/engine.wasm', ...VARIANTS]
    const shell = shellManifest(files, version)
    // index.html names its version, as the build writes it in (vite.config.ts)
    const body = (rel: string) => (rel === '' || rel === 'index.html' ? `<meta name="atlas-version" content="${version}" />index.html` : rel) + ' of ' + version
    return { version, shell, files: ['', ...files], body }
  }
  type Deploy = ReturnType<typeof deploy>
  /** The host: serves one deploy at a time; `hold` keeps a file's answer back until it is released; offline throws. */
  const host = () => {
    const h = {
      live: deploy('v1') as Deploy,
      offline: false,
      held: new Map<string, () => void>(),
      asked: [] as string[],
      hold(rel: string) {
        let release!: () => void
        const gate = new Promise<void>((r) => (release = r))
        h.gates.set(rel, gate)
        h.held.set(rel, release)
      },
      gates: new Map<string, Promise<void>>(),
      async fetch(url: string): Promise<Response> {
        if (h.offline) throw new TypeError('offline')
        const rel = url.slice(SCOPE.length).split('?')[0]
        h.asked.push(rel)
        const site = h.live
        await h.gates.get(rel)
        if (h.offline) throw new TypeError('offline')
        if (rel === 'shell.json') return new Response(JSON.stringify(site.shell))
        return site.files.includes(rel) ? new Response(site.body(rel)) : new Response('not found', { status: 404 })
      },
    }
    return h
  }
  const text = async (r: Response) => (r.ok ? (await r.text()).replace(/^<meta name="atlas-version"[^>]*>/, '') : `HTTP ${r.status}`)
  const shellCaches = (caches: MemCaches) => [...caches.c.keys()].filter((n) => n.startsWith('atlas-shell')).sort()
  const held = (caches: MemCaches, name: string) => [...(caches.c.get(name)?.m.keys() ?? [])].map((u) => u.slice(SCOPE.length)).sort()
  const MINE = 'wasm/atlas/atlas-core-simd128.wasm'
  /** First visit: the worker installs, activates, and the page that it then controls names the variant it validated. */
  async function firstVisit(caches: MemCaches, h: ReturnType<typeof host>) {
    const sw = serviceWorker(caches, h.fetch)
    await sw.install()
    await sw.activate()
    await sw.message({ type: 'precache-shell' })
    await sw.message({ type: 'precache-variants', files: [MINE] })
    await sw.idle()
    return sw
  }
  const PAGE = ['wasm/manifest.json', 'wasm/sbmlsim/engine.wasm', MINE, LICENCE, 'assets/index-v2.js']

  it('installs v1, then v2 over the same Cache Storage (sw.js unchanged): v2’s bytes, and v1’s unlisted files gone', async () => {
    const caches = new MemCaches()
    const h = host()
    const sw = await firstVisit(caches, h)
    expect(await text(await sw.fetch(`${SCOPE}wasm/manifest.json`))).toBe('wasm/manifest.json of v1')
    expect(shellCaches(caches)).toEqual(['atlas-shell-v1'])
    // the deploy: every file changes, sw.js does not (no install); the page loads again
    h.live = deploy('v2')
    expect(await text(await sw.navigate(`${SCOPE}?coi=0`))).toBe('index.html of v2')
    for (const f of PAGE) expect(await text(await sw.fetch(SCOPE + f)), f).toBe(`${f} of v2`)
    expect(await sw.message({ type: 'precache-shell' })).toEqual({ held: h.live.shell.files.length, total: h.live.shell.files.length })
    await sw.message({ type: 'precache-variants', files: [MINE] })
    await sw.idle()
    // one cache, v2's: every file it lists, the one variant the page validated, and nothing of v1
    expect(shellCaches(caches)).toEqual(['atlas-shell-v2'])
    expect(held(caches, 'atlas-shell-v2')).toEqual([...h.live.shell.files.map((f) => (f === './' ? '' : f)), MINE, 'shell.json'].sort())
    // offline, a restarted worker answers v2 alone
    h.offline = true
    const again = serviceWorker(caches, h.fetch)
    expect(await text(await again.navigate(SCOPE))).toBe('index.html of v2')
    for (const f of PAGE) expect(await text(await again.fetch(SCOPE + f)), f).toBe(`${f} of v2`)
    expect(await text(await again.fetch(`${SCOPE}assets/only-in-v1.js`))).toBe('HTTP 504')
  })

  it('a restarted worker checks too, when the page posts precache-shell on its load', async () => {
    const caches = new MemCaches()
    const h = host()
    await firstVisit(caches, h)
    h.live = deploy('v2')
    const sw = serviceWorker(caches, h.fetch) // the browser stopped the worker; a new one starts, with no install
    await sw.message({ type: 'precache-shell' })
    for (const f of PAGE) expect(await text(await sw.fetch(SCOPE + f)), f).toBe(`${f} of v2`)
    await sw.idle()
    expect(shellCaches(caches)).toEqual(['atlas-shell-v2'])
  })

  it('never answers a page with two versions’ files: v1 is served until v2 is complete, v2 from the moment it is seen', async () => {
    const caches = new MemCaches()
    const h = host()
    const sw = await firstVisit(caches, h)
    h.live = deploy('v2')
    h.hold('wasm/sbmlsim/engine.wasm') // v2's engine is slow to arrive
    expect(await text(await sw.navigate(SCOPE))).toBe('index.html of v2')
    // a file asked for while v2 is still being fetched: v2's, though v1's copy is in Cache Storage
    expect(await text(await sw.fetch(`${SCOPE}wasm/manifest.json`))).toBe('wasm/manifest.json of v2')
    expect(await text(await sw.fetch(`${SCOPE}${MINE}`))).toBe(`${MINE} of v2`)
    expect(shellCaches(caches)).toEqual(['atlas-shell-v1', 'atlas-shell-v2'])
    // the network goes away before v2 is complete: offline, a restarted worker serves v1, whole
    h.offline = true
    h.held.get('wasm/sbmlsim/engine.wasm')!()
    await sw.idle()
    expect(shellCaches(caches)).toEqual(['atlas-shell-v1', 'atlas-shell-v2'])
    const offline = serviceWorker(caches, h.fetch)
    expect(await text(await offline.navigate(SCOPE))).toBe('index.html of v1')
    for (const f of ['wasm/manifest.json', 'wasm/sbmlsim/engine.wasm', MINE, LICENCE]) expect(await text(await offline.fetch(SCOPE + f)), f).toBe(`${f} of v1`)
    // back online, the next load completes v2 and drops v1
    h.offline = false
    expect(await text(await offline.navigate(SCOPE))).toBe('index.html of v2')
    await offline.message({ type: 'precache-shell' })
    await offline.idle()
    expect(shellCaches(caches)).toEqual(['atlas-shell-v2'])
    expect(await text(await offline.fetch(`${SCOPE}wasm/sbmlsim/engine.wasm`))).toBe('wasm/sbmlsim/engine.wasm of v2')
  })

  // The version belongs to the page: pages A, B (client ids) each get their own version's files, or 410 and a word.
  it('(a) a page open across a deploy keeps v1: its cache, 410 and a word for what it lacks, and v1 until it closes', async () => {
    const caches = new MemCaches()
    const h = host()
    const world: World = { open: ['A'], told: [] }
    const sw = serviceWorker(caches, h.fetch, undefined, world)
    await sw.install()
    await sw.activate()
    expect(await text(await sw.navigate(SCOPE, 'A'))).toBe('index.html of v1')
    await sw.message({ type: 'precache-shell', version: 'v1' }, 'A')
    await sw.message({ type: 'precache-variants', files: [MINE] }, 'A')
    await sw.idle()
    // the deploy; another tab, B, loads v2, which the worker fills
    h.live = deploy('v2')
    world.open.push('B')
    expect(await text(await sw.navigate(SCOPE, 'B'))).toBe('index.html of v2')
    await sw.message({ type: 'precache-shell', version: 'v2' }, 'B')
    await sw.idle()
    expect(shellCaches(caches)).toEqual(['atlas-shell-v1', 'atlas-shell-v2'])
    for (const f of ['assets/index-v1.js', 'assets/only-in-v1.js', 'wasm/manifest.json', MINE]) expect(await text(await sw.fetch(SCOPE + f, 'A')), f).toBe(`${f} of v1`)
    for (const f of ['assets/only-in-v2.js', 'wasm/manifest.json', MINE]) expect(await text(await sw.fetch(SCOPE + f, 'B')), f).toBe(`${f} of v2`)
    // a file A's cache lacks (a variant it never validated): not v2's, but 410, and A is told to reload
    expect(await text(await sw.fetch(`${SCOPE}wasm/atlas/atlas-core-relaxed.wasm`, 'A'))).toBe('HTTP 410')
    expect(world.told).toEqual([['A', { type: 'version-gone' }]])
    // a restarted worker still knows A's version
    const again = serviceWorker(caches, h.fetch, undefined, world)
    expect(await text(await again.fetch(`${SCOPE}wasm/manifest.json`, 'A'))).toBe('wasm/manifest.json of v1')
    // A closes: the next load deletes v1's cache
    world.open = ['B']
    await again.message({ type: 'precache-shell', version: 'v2' }, 'B')
    await again.idle()
    expect(shellCaches(caches)).toEqual(['atlas-shell-v2'])
  })

  it('(b) a worker restarted while v2 is incomplete answers a v2 page with v2, not v1’s complete cache', async () => {
    const caches = new MemCaches()
    const h = host()
    await firstVisit(caches, h)
    h.live = deploy('v2')
    h.hold('wasm/sbmlsim/engine.wasm') // v2 cannot complete for now
    const world: World = { open: ['B'], told: [] }
    const sw = serviceWorker(caches, h.fetch, undefined, world)
    expect(await text(await sw.navigate(SCOPE, 'B'))).toBe('index.html of v2')
    await new Promise((r) => setTimeout(r, 0))
    const after = serviceWorker(caches, h.fetch, undefined, world) // the browser stopped the worker; B is open
    for (const f of ['wasm/manifest.json', MINE, 'assets/only-in-v2.js', LICENCE]) expect(await text(await after.fetch(SCOPE + f, 'B')), f).toBe(`${f} of v2`)
    h.held.get('wasm/sbmlsim/engine.wasm')!()
    await sw.idle()
    await after.idle()
  })

  it('(c) a v2 index.html while shell.json still says v1, or cannot be read, is never paired with v1’s cache', async () => {
    for (const lag of ['v1', 'unread'] as const) {
      const caches = new MemCaches()
      const h = host()
      await firstVisit(caches, h)
      h.live = deploy('v2')
      const old = deploy('v1').shell
      const lagging = async (url: string) => (url.startsWith(`${SCOPE}shell.json`) ? (lag === 'v1' ? new Response(JSON.stringify(old)) : Promise.reject(new TypeError('offline'))) : h.fetch(url))
      const sw = serviceWorker(caches, lagging, undefined, { open: ['B'], told: [] })
      expect(await text(await sw.navigate(SCOPE, 'B'))).toBe('index.html of v2')
      for (const f of ['wasm/manifest.json', MINE, 'assets/index-v2.js', LICENCE]) expect(await text(await sw.fetch(SCOPE + f, 'B')), `${lag}: ${f}`).toBe(`${f} of v2`)
      await sw.idle()
      // v1's cache stays: v2's is not complete
      expect(shellCaches(caches), lag).toContain('atlas-shell-v1')
    }
  })

  it('(h) a worker restarted while shell.json lags still serves the newest page its own version, and keeps its modules', async () => {
    const caches = new MemCaches()
    const h = host()
    await firstVisit(caches, h)
    h.live = deploy('v2')
    const old = deploy('v1').shell
    const lagging = async (url: string) => (url.startsWith(`${SCOPE}shell.json`) ? new Response(JSON.stringify(old)) : h.fetch(url))
    const world: World = { open: ['B'], told: [] }
    const sw = serviceWorker(caches, lagging, undefined, world)
    expect(await text(await sw.navigate(SCOPE, 'B'))).toBe('index.html of v2')
    await sw.idle()
    const restarted = serviceWorker(caches, lagging, undefined, world) // the browser stopped the worker; B is open
    for (const f of [LICENCE, 'assets/only-in-v2.js']) expect(await text(await restarted.fetch(SCOPE + f, 'B')), f).toBe(`${f} of v2`)
    expect(world.told).toEqual([])
    // v2's shell.json is not known yet: of its files, only the build's hashed modules are kept under v2
    expect(held(caches, 'atlas-shell-v2')).toEqual(['assets/only-in-v2.js'])
  })

  it('(i) a page restored from the back/forward cache after its version’s cache went is told to reload, never given v2', async () => {
    const caches = new MemCaches()
    const h = host()
    const world: World = { open: ['A'], told: [] }
    const sw = serviceWorker(caches, h.fetch, undefined, world)
    await sw.install()
    await sw.activate()
    await sw.navigate(SCOPE, 'A')
    await sw.message({ type: 'precache-shell', version: 'v1' }, 'A')
    await sw.idle()
    world.open = [] // A in the back/forward cache: clients.matchAll does not list it
    h.live = deploy('v2')
    world.open.push('B')
    await sw.navigate(SCOPE, 'B')
    await sw.message({ type: 'precache-shell', version: 'v2' }, 'B')
    await sw.idle()
    expect(shellCaches(caches)).toEqual(['atlas-shell-v2'])
    world.open.push('A') // A restored: its record kept, its version's cache gone
    for (const f of ['wasm/manifest.json', 'assets/only-in-v1.js', LICENCE]) expect(await text(await sw.fetch(SCOPE + f, 'A')), f).toBe('HTTP 410')
    expect(world.told).toEqual([0, 1, 2].map(() => ['A', { type: 'version-gone' }]))
  })

  it('(e) after a deploy no load has seen, a page whose cache lacks a file is told to reload, and its cache gets no v2 bytes', async () => {
    const caches = new MemCaches()
    const h = host()
    // v1's engine cannot be fetched on the first visit: v1's cache stays short of it
    const net = async (url: string) => (url.endsWith('wasm/sbmlsim/engine.wasm') && h.live.version === 'v1' ? new Response('not found', { status: 404 }) : h.fetch(url))
    const world: World = { open: ['A'], told: [] }
    const sw = serviceWorker(caches, net, undefined, world)
    await sw.install()
    await sw.activate()
    await sw.navigate(SCOPE, 'A')
    await sw.message({ type: 'precache-shell', version: 'v1' }, 'A')
    await sw.idle()
    h.live = deploy('v2') // the deploy: no navigation, no precache-shell since; the worker is alive
    expect(await text(await sw.fetch(`${SCOPE}wasm/sbmlsim/engine.wasm`, 'A'))).toBe('HTTP 410')
    expect(world.told).toEqual([['A', { type: 'version-gone' }]])
    expect(await (await caches.open('atlas-shell-v1')).match(`${SCOPE}wasm/sbmlsim/engine.wasm`)).toBeUndefined()
  })

  it('an install from before G5 (one cache, every wasm variant) is pruned once the new worker holds its version', async () => {
    const caches = new MemCaches()
    const old = (await caches.open('atlas-shell')) as unknown as MemCache
    const legacy = ['', 'index.html', 'shell.json', 'wasm/manifest.json', 'wasm/sbmlsim/engine.wasm', ...VARIANTS, 'wasm/ptmcurve/ptmcurve-scalar.wasm', 'wasm/ptmcurve/ptmcurve-simd128.wasm', 'wasm/duckdb/duckdb-eh.wasm']
    for (const f of legacy) await old.put(SCOPE + f, new Response(`${f} of v0.1.4`))
    const h = host()
    h.live = deploy('v2')
    const sw = await firstVisit(caches, h)
    expect(shellCaches(caches)).toEqual(['atlas-shell-v2'])
    expect(held(caches, 'atlas-shell-v2').filter((f) => f.endsWith('.wasm'))).toEqual(['wasm/sbmlsim/engine.wasm', MINE].sort())
    for (const f of PAGE) expect(await text(await sw.fetch(SCOPE + f)), f).toBe(`${f} of v2`)
  })
})

describe('the first load after a deploy, under the service worker 0.1.4 deployed', () => {
  // The worker the site deployed at v0.1.4 (git show v0.1.4:atlas/web/public/sw.js, unchanged on main), byte for byte:
  // one unversioned cache, filled at install and never refreshed; every request but a navigation answered from it
  // first. A page of this build loaded under it gets its own index.html and scripts but 0.1.4's wasm/manifest.json, its
  // engine and its atlas-core, until the new worker (sw.js changed: the browser installs it, it skips waiting and
  // claims the page) takes over.
  const OLD_SW = 'tests/unit/fixtures/sw-v0.1.4.js'
  const WORDS = 'This site was updated while it loaded. Reload the page.'
  /** an atlas-core of ABI version 1, as 0.1.4 shipped: it exports only atlas_abi_version, which returns 1 */
  const OLD_CORE = Uint8Array.from([
    0, 97, 115, 109, 1, 0, 0, 0, // magic, version
    1, 5, 1, 0x60, 0, 1, 0x7f, // one type: () -> i32
    3, 2, 1, 0, // one function of it
    7, 21, 1, 17, ...Buffer.from('atlas_abi_version'), 0, 0, // exported
    10, 6, 1, 4, 0, 0x41, 1, 0x0b, // i32.const 1
  ])
  const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
  const enc = (s: string) => new TextEncoder().encode(s)
  const built = JSON.parse(readFileSync(join(web, 'public/wasm/manifest.json'), 'utf8')) as { modules: Record<string, { path?: string; missing?: boolean }> }
  /** v1, the site as 0.1.4 deployed it: shell.json listing every file (every wasm variant), a manifest of its own, its
   *  engine, an atlas-core of ABI 1. By path, '' the scope itself. */
  function v1() {
    const f = new Map<string, Uint8Array>()
    const engine = enc('engine.wasm of v1')
    f.set('wasm/sbmlsim/engine.wasm', engine)
    const modules: Record<string, object> = { 'sbmlsim/engine.wasm': { path: 'wasm/sbmlsim/engine.wasm', bytes: engine.length, sha256: sha(engine), name: 'sbmlsim-core' } }
    for (const isa of ['scalar', 'simd128', 'relaxed']) {
      const path = `wasm/atlas/atlas-core-${isa}.wasm`
      f.set(path, OLD_CORE)
      modules[`atlas/atlas-core-${isa}.wasm`] = { path, bytes: OLD_CORE.length, sha256: sha(OLD_CORE), name: 'atlas-core' }
    }
    f.set('wasm/manifest.json', enc(JSON.stringify({ format: 'chronosptm-atlas-wasm/1', modules })))
    f.set('index.html', enc('index.html of v1'))
    f.set('assets/index-v1.js', enc('assets/index-v1.js of v1'))
    f.set('shell.json', enc(JSON.stringify({ files: ['./', ...f.keys()] })))
    f.set('', f.get('index.html')!)
    return f
  }
  /** v2, this build: public/wasm's manifest and every module it lists */
  function v2() {
    const f = new Map<string, Uint8Array>()
    f.set('wasm/manifest.json', readFileSync(join(web, 'public/wasm/manifest.json')))
    for (const e of Object.values(built.modules)) if (e.path && !e.missing) f.set(e.path, readFileSync(join(web, 'public', e.path)))
    f.set('index.html', enc('index.html of v2'))
    f.set('assets/index-v2.js', enc('assets/index-v2.js of v2'))
    f.set('shell.json', enc(JSON.stringify(shellManifest([...f.keys()], 'v2'))))
    f.set('', f.get('index.html')!)
    return f
  }
  const site = { live: v1() }
  const net = async (url: string) => {
    const b = site.live.get(url.slice(SCOPE.length).split('?')[0])
    return b ? new Response(b.slice()) : new Response('not found', { status: 404 })
  }
  type Sw = ReturnType<typeof serviceWorker>
  /** The page of v2: navigator.serviceWorker, whose controller answers its fetches; `answered`, the sha256 of each. */
  function page(controller: Sw) {
    const as = (w: Sw) => ({ w, postMessage: (data: Record<string, unknown>, ports?: MessagePort[]) => void w.message(data).then((r) => ports?.[0]?.postMessage(r)) })
    const container = Object.assign(new EventTarget(), { controller: as(controller) })
    let heard!: () => void
    const listening = new Promise<void>((r) => (heard = r))
    const add = container.addEventListener.bind(container)
    container.addEventListener = (t: string, f: EventListenerOrEventListenerObject | null, o?: boolean | AddEventListenerOptions) => {
      add(t, f, o)
      if (t === 'controllerchange') heard()
    }
    const answered: [string, string][] = []
    vi.stubGlobal('navigator', { serviceWorker: container })
    vi.stubGlobal('fetch', async (u: string) => {
      const url = new URL(String(u), SCOPE).href
      const res = await container.controller.w.fetch(url)
      answered.push([url.slice(SCOPE.length), sha(new Uint8Array(await res.clone().arrayBuffer()))])
      return res
    })
    return {
      listening,
      answered: (path: string) => answered.filter(([p]) => p === path).map(([, s]) => s),
      /** the new worker controls the page (clients.claim) */
      takeOver(w: Sw) {
        container.controller = as(w)
        container.dispatchEvent(new Event('controllerchange'))
      },
    }
  }
  /** 0.1.4's worker installed over v1, its cache filled; then the deploy of v2, and a page of v2 loaded under it */
  async function deployed() {
    vi.resetModules()
    site.live = v1()
    const caches = new MemCaches()
    const old = serviceWorker(caches, net, OLD_SW)
    await old.install()
    await old.activate()
    await old.idle()
    const kept = [...(caches.c.get('atlas-shell')?.m.keys() ?? [])].map((u) => u.slice(SCOPE.length))
    expect(kept).toEqual(expect.arrayContaining(['wasm/manifest.json', 'wasm/sbmlsim/engine.wasm', 'wasm/atlas/atlas-core-relaxed.wasm', 'wasm/atlas/atlas-core-simd128.wasm', 'wasm/atlas/atlas-core-scalar.wasm']))
    site.live = v2()
    const p = page(old)
    expect(new TextDecoder().decode(await (await old.navigate(SCOPE)).arrayBuffer())).toBe('index.html of v2')
    const { atlasCore } = await import('../../src/lib/wasm/atlas-core')
    const load = await import('../../src/lib/wasm/load')
    return { caches, p, atlasCore, load }
  }
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('the page waits for the new worker to take over and hold v2, then gets v2’s manifest, engine and atlas-core', async () => {
    const { caches, p, atlasCore, load } = await deployed()
    const core = atlasCore()
    const engine = load.wasmBytes('sbmlsim/engine.wasm')
    await Promise.race([p.listening, core.catch(() => {})])
    // 0.1.4's worker answered from its cache: v1's manifest, which is not the one this page was built with
    expect(p.answered('wasm/manifest.json')).toEqual([sha(v1().get('wasm/manifest.json')!)])
    const now = serviceWorker(caches, net)
    await now.install()
    await now.activate()
    p.takeOver(now)
    expect((await core).core.x.atlas_abi_version()).toBe(5)
    expect(sha(await engine)).toBe(sha(v2().get('wasm/sbmlsim/engine.wasm')!))
    expect(p.answered('wasm/manifest.json').at(-1)).toBe(sha(v2().get('wasm/manifest.json')!))
  })

  it('says in words to reload, and reloads nothing, when the new worker has not taken over after 10 s', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { p, atlasCore, load } = await deployed()
    const told = vi.fn()
    load.onSiteUpdated(told)
    let settled = false
    const out = atlasCore().then(
      () => null,
      (e: Error) => e,
    )
    void out.finally(() => (settled = true))
    await Promise.race([p.listening, out])
    await vi.advanceTimersByTimeAsync(9_999)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    const e = await out
    expect(e?.message).toBe(WORDS)
    expect(e).toBeInstanceOf(load.WasmRefused)
    expect(told).toHaveBeenCalledTimes(1)
  })

  it.skipIf(!tagged('v0.1.4'))('the fixture is the worker of v0.1.4, byte for byte', () => {
    expect(readFileSync(join(web, OLD_SW)).equals(execFileSync('git', ['show', 'v0.1.4:atlas/web/public/sw.js'], { cwd: web }))).toBe(true)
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
