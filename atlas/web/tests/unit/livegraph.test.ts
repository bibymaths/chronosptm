// The vendored livegraph viewer (src/vendor/livegraph, MIT, © 2026 Aditya Mishra): its files are the zip's bytes
// unless CHANGES.md lists a patch, its licence ships with the site, and it is a chunk of its own, never in the main one.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const web = resolve(__dirname, '../..')
const vendor = join(web, 'src/vendor/livegraph')

/** sha256 of livegraph/viewer/ in the zip (livegraph 1.0.0, zip sha256 c619132138e3a9ad…) */
const ZIP: Record<string, string> = {
  'viewer.js': '3814c4f6470d1711177f4c074030c57d48e91c55a68531c824a64e3c620a02ce',
  'viewer.css': 'bdb4ee010ea40fcb0f907b6723b8305a56c383b0bb1c36947e842609cfa21944',
}
/** the files patched since, each with a line "- <file>: <what> (sha256 after: <hex>)" in CHANGES.md per patch */
const PATCHED: string[] = ['viewer.js']
/** a string only the viewer holds */
const MARK = 'LiveGraph.mount: no element to draw into'

type Out = { type: string; fileName: string; isEntry?: boolean; code?: string; imports?: string[]; dynamicImports?: string[]; moduleIds?: string[] }

describe('the vendored livegraph viewer', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('the vendored files equal the zip\'s bytes, but for the patches CHANGES.md lists, each with the sha256 it leaves', () => {
    const changes = readFileSync(join(vendor, 'CHANGES.md'), 'utf8')
    const entries = [...changes.matchAll(/^- (\S+):.*$/gm)]
    const listed = [...new Set(entries.map((m) => m[1]))].sort()
    expect(listed).toEqual([...PATCHED].sort())
    for (const [file, sha] of Object.entries(ZIP)) {
      const got = createHash('sha256').update(readFileSync(join(vendor, file))).digest('hex')
      if (!PATCHED.includes(file)) {
        expect(got, file).toBe(sha)
        continue
      }
      // the last patch of a file names the sha256 the file has now: an unlisted later change shows
      const last = entries.filter((m) => m[1] === file).at(-1)![0]
      expect(last, `${file}: its CHANGES.md entry names no sha256`).toMatch(/\(sha256 after: [0-9a-f]{64}\)$/)
      expect(got, `${file}: not the sha256 its last CHANGES.md entry names`).toBe(last.slice(-65, -1))
      expect(got, file).not.toBe(sha)
      // a patched file carries the one-line origin header
      expect(readFileSync(join(vendor, file), 'utf8').split('\n')[0]).toMatch(/^\/\/ chronosptm atlas: copied from livegraph 1\.0\.0, zip supplied by the user on 2026-12-25, sha256 c619132138e3a9ade9527c8f3a037753169977d37338a3fe0e2a4ff1897cdd51, /)
    }
  })

  it('keeps its MIT licence and is recorded in COPIED.md', () => {
    expect(readFileSync(join(vendor, 'LICENSE'), 'utf8')).toContain('Copyright (c) 2026 Aditya Mishra')
    const copied = readFileSync(join(web, 'COPIED.md'), 'utf8')
    for (const f of Object.keys(ZIP)) expect(copied).toContain(`| src/vendor/livegraph/${f} | livegraph:livegraph/viewer/${f} |`)
  })

  it('loadLiveGraph gives the viewer\'s API', async () => {
    vi.stubGlobal('window', globalThis)
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({}) }) })
    const { loadLiveGraph } = await import('../../src/lib/zen/load.ts')
    const api = await loadLiveGraph()
    expect(api.version).toBe('1.0.0')
    expect(api.THEMES).toEqual(['midnight', 'graphite', 'daylight'])
    expect(() => api.mount(null as unknown as HTMLElement, { nodes: [] })).toThrow(MARK)
  })

  it('livegraph is not in the main chunk: the site\'s build (Zen mode loads it) gives it its own, and ships its licence', { timeout: 300_000 }, async () => {
    const { build } = await import('vite')
    const res = await build({
      root: web,
      configFile: join(web, 'vite.config.ts'),
      logLevel: 'silent',
      build: { write: false },
    })
    const files = ((Array.isArray(res) ? res : [res]) as { output: (Out & { source?: string | Uint8Array })[] }[]).flatMap((o) => o.output)
    const chunks = files.filter((f) => f.type === 'chunk')
    const holds = chunks.filter((c) => c.code!.includes(MARK))
    expect(holds.length).toBe(1)
    const own = holds[0]
    expect(own.moduleIds!.filter((id) => !id.endsWith('.css') && !id.startsWith('\0'))).toEqual([join(vendor, 'viewer.js')])
    for (const c of chunks) expect(c.imports, `${c.fileName} imports it statically`).not.toContain(own.fileName)
    expect(chunks.some((c) => c.dynamicImports?.includes(own.fileName))).toBe(true)
    const lic = files.find((f) => f.fileName === 'THIRD_PARTY-LICENSES.txt')!
    expect(String(lic.source)).toContain('Copyright (c) 2026 Aditya Mishra\n\nPermission is hereby granted')
  })

  it('scripts/check-chunks.mjs fails a dist whose main chunk holds livegraph, or that has no chunk of it', () => {
    const script = join(web, 'scripts/check-chunks.mjs')
    expect(existsSync(script)).toBe(true)
    const dist = (files: Record<string, string>) => {
      const d = mkdtempSync(join(tmpdir(), 'atlas-chunks-'))
      mkdirSync(join(d, 'assets'))
      writeFileSync(join(d, 'index.html'), '<script type="module" crossorigin src="./assets/index-a.js"></script>')
      for (const [n, t] of Object.entries(files)) writeFileSync(join(d, 'assets', n), t)
      return d
    }
    const run = (d: string) => execFileSync(process.execPath, [script, d], { stdio: 'pipe' })
    expect(() => run(dist({ 'index-a.js': 'import("./viewer-b.js")', 'viewer-b.js': `throw "${MARK}"` }))).not.toThrow()
    expect(() => run(dist({ 'index-a.js': `throw "${MARK}"` }))).toThrow(/livegraph/)
    expect(() => run(dist({ 'index-a.js': 'import{a}from"./v-b.js"', 'v-b.js': `throw "${MARK}"` }))).toThrow(/livegraph/)
    // Zen mode loads the viewer: a dist without its chunk, or with two, fails
    expect(() => run(dist({ 'index-a.js': 'import("./other-b.js")', 'other-b.js': 'export {}' }))).toThrow(/no chunk holds the livegraph viewer/)
    expect(() => run(dist({ 'index-a.js': 'import("./viewer-b.js")', 'viewer-b.js': `throw "${MARK}"`, 'viewer-c.js': `throw "${MARK}"` }))).toThrow(/2 chunks hold the livegraph viewer/)
  })
})
