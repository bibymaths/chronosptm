// No dead code: every .ts and .svelte file under src/ is reached from src/main.ts through static or dynamic imports
// (workers included, which are named by `new URL('./x.worker.ts', import.meta.url)`). Vendored code (src/vendor) is
// followed but not required to be reached; declaration files (.d.ts) are read by the compiler, not imported.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../src')
const rel = (f: string) => relative(SRC, f).split(sep).join('/')

/** Built ahead of the page that imports them, and only until it does: Zen mode (plan task H2). A file listed here
 *  that main.ts reaches, or that is gone, fails the test: the list only ever shrinks. */
const AWAITING = ['lib/zen/force.ts', 'lib/zen/load.ts']

const walk = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]))

/** The module specifiers of a file: its imports and re-exports, static, dynamic and of types, and its worker URLs. A
 *  Svelte file's are those of its script blocks and of `{#await import(…)}` in its markup. */
function specifiers(file: string): string[] {
  let code = readFileSync(file, 'utf8')
  const markup: string[] = []
  if (file.endsWith('.svelte')) {
    const script = /<script\b[^>]*>([\s\S]*?)<\/script>/g
    for (const m of code.replace(script, '').replace(/<!--[\s\S]*?-->/g, '').matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)) markup.push(m[1])
    code = [...code.matchAll(script)].map((m) => m[1]).join('\n')
  }
  const workers = [...code.matchAll(/\bnew URL\(\s*['"](\.[^'"]+)['"]\s*,\s*import\.meta\.url\s*\)/g)].map((m) => m[1])
  return [...ts.preProcessFile(code, true, true).importedFiles.map((f) => f.fileName), ...markup, ...workers]
}

/** The file a relative specifier names; null: a package. A relative specifier that names no file fails the test. */
function resolved(from: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null
  const p = resolve(dirname(from), spec.split('?')[0])
  const hit = [p, `${p}.ts`, `${p}.svelte`, join(p, 'index.ts'), `${p}.d.ts`].find((c) => existsSync(c) && statSync(c).isFile())
  if (!hit) throw new Error(`${rel(from)} imports ${spec}, which is no file`)
  return hit
}

function reachedFrom(entry: string): Set<string> {
  const seen = new Set<string>()
  const todo = [entry]
  while (todo.length) {
    const file = todo.pop()!
    if (seen.has(file)) continue
    seen.add(file)
    if (!/\.(ts|js|svelte)$/.test(file)) continue
    for (const s of specifiers(file)) {
      const next = resolved(file, s)
      if (next) todo.push(next)
    }
  }
  return new Set([...seen].map(rel))
}

describe('no dead code', () => {
  const reached = reachedFrom(join(SRC, 'main.ts'))
  const sources = walk(SRC).map(rel).filter((f) => /\.(ts|svelte)$/.test(f) && !f.endsWith('.d.ts') && !f.startsWith('vendor/'))

  it('follows dynamic imports and worker URLs', () => {
    for (const f of ['pages/Model.svelte', 'lib/data/parquet.worker.ts', 'lib/similarity/worker.ts']) expect(reached, f).toContain(f)
  })

  it('every source file is reachable', () => {
    expect(sources.filter((f) => !reached.has(f) && !AWAITING.includes(f)).sort()).toEqual([])
  })

  it('a file awaiting its importer is still there and still not reached', () => {
    expect(AWAITING.filter((f) => !sources.includes(f) || reached.has(f))).toEqual([])
  })
})
