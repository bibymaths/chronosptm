// COPIED.md (written by scripts/copied.mjs) lists every file of src/ whose header says it was copied or adapted from
// another project: the header names its origin ("copied from", "adapted from", "See COPIED.md"), so its row must be
// there. The contract validators under src/vendor/pkv/lib/contracts/generated/ are written by the build (gitignored).
import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const web = join(__dirname, '../..')
const GENERATED = 'src/vendor/pkv/lib/contracts/generated'

const walk = (d: string): string[] =>
  readdirSync(d).flatMap((f) => {
    const p = join(d, f)
    if (relative(web, p) === GENERATED) return []
    return statSync(p).isDirectory() ? walk(p) : [p]
  })

/** The file's header: its leading comment lines (at most 8), as copied.mjs reads them. */
const header = (text: string): string => {
  const out: string[] = []
  for (const line of text.split('\n').slice(0, 8)) {
    if (!/^\s*(\/\/|\/\*|\*|<!--)/.test(line)) break
    out.push(line)
  }
  return out.join(' ')
}

describe('COPIED.md', () => {
  const copied = readFileSync(join(web, 'COPIED.md'), 'utf8')
  const rows = new Set(copied.split('\n').filter((l) => l.startsWith('| ')).map((l) => l.split(' | ')[0].slice(2)))
  const sources = walk(join(web, 'src')).filter((p) => /\.(ts|js|mjs|svelte|css)$/.test(p))
  const named = sources.filter((p) => /\b(adapted|copied) from\b|See COPIED\.md/i.test(header(readFileSync(p, 'utf8'))))

  it('has a row for every file of src/ whose header names another project', () => {
    expect(named.length).toBeGreaterThan(100)
    expect(named.map((p) => relative(web, p)).filter((f) => !rows.has(f))).toEqual([])
  })

  it('src/lib/data/opfs.ts, adapted from alignwave, is one of them', () => {
    expect(named.map((p) => relative(web, p))).toContain('src/lib/data/opfs.ts')
    expect(rows.has('src/lib/data/opfs.ts')).toBe(true)
  })
})
