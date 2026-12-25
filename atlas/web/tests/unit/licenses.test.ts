// dist/THIRD_PARTY-LICENSES.txt (scripts/licenses.ts): the licence rule, and a real build whose licence file names
// every npm package rollup bundled (found here from the build's own module list, independently of the plugin).
import { describe, it, expect } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { allowedLicence, packageDir, collect } from '../../scripts/licenses.ts'

const web = resolve(__dirname, '../..')

describe('licences of the built site', () => {
  it('accepts only the allowed licences, in SPDX expressions', () => {
    for (const ok of ['MIT', 'ISC', 'BSD-3-Clause', 'Apache-2.0', '0BSD', 'OFL-1.1', 'Unlicense', 'MIT OR GPL-3.0', '(MIT AND Zlib)', 'Unlicense/MIT', '(MIT OR Apache-2.0) AND BSD-2-Clause']) expect(allowedLicence(ok), ok).toBe(true)
    for (const bad of [null, '', 'GPL-3.0', 'MIT AND GPL-3.0', 'LGPL-2.1-or-later', 'Apache-2.0 WITH LLVM-exception', 'SEE LICENSE IN LICENSE.txt', 'UNLICENSED', '(MIT', 'MIT OR']) expect(allowedLicence(bad), String(bad)).toBe(false)
  })
  it('finds the package of a module id', () => {
    expect(packageDir('/w/node_modules/svelte/src/index.js')).toBe('/w/node_modules/svelte')
    expect(packageDir('\0/w/node_modules/@duckdb/duckdb-wasm/dist/x.mjs?commonjs-proxy')).toBe('/w/node_modules/@duckdb/duckdb-wasm')
    expect(packageDir('/w/node_modules/jspdf/node_modules/fast-png/lib/index.js')).toBe('/w/node_modules/jspdf/node_modules/fast-png')
    expect(packageDir('/w/src/main.ts')).toBeNull()
  })
  it('names a bundled package without an allowed licence or without a licence text', () => {
    const d = mkdtempSync(join(tmpdir(), 'atlas-lic-'))
    const pkg = (name: string, license: string | undefined, text: string | null) => {
      mkdirSync(join(d, 'node_modules', name), { recursive: true })
      writeFileSync(join(d, 'node_modules', name, 'package.json'), JSON.stringify({ name, version: '1.0.0', ...(license ? { license } : {}) }))
      if (text) writeFileSync(join(d, 'node_modules', name, 'LICENSE'), text)
      return join(d, 'node_modules', name, 'index.js')
    }
    const { packages, problems } = collect([pkg('ok', 'MIT', 'MIT text'), pkg('gpl', 'GPL-3.0', 'GPL text'), pkg('none', undefined, 'text'), pkg('bare', 'MIT', null)], web)
    expect(packages.map((p) => p.name)).toEqual(['bare', 'gpl', 'none', 'ok'])
    expect(problems).toEqual([
      'bare@1.0.0: ships no licence text (add one to licenses/ and to NO_FILE in scripts/licenses.ts)',
      'gpl@1.0.0: licence GPL-3.0 is not one of MIT, BSD-2-Clause, BSD-3-Clause, ISC, Apache-2.0, 0BSD, OFL-1.1, Unlicense, Zlib',
      'none@1.0.0: states no licence',
    ])
  })
  it('a real build: THIRD_PARTY-LICENSES.txt names every package rollup bundled, with its version', { timeout: 300_000 }, async () => {
    const { build } = await import('vite')
    const res = await build({ root: web, configFile: join(web, 'vite.config.ts'), logLevel: 'silent', build: { write: false } })
    const outputs = (Array.isArray(res) ? res : [res]) as { output: { type: string; fileName: string; moduleIds?: string[]; source?: string | Uint8Array }[] }[]
    const files = outputs.flatMap((o) => o.output)
    const asset = files.find((f) => f.fileName === 'THIRD_PARTY-LICENSES.txt')
    expect(asset, 'THIRD_PARTY-LICENSES.txt is emitted').toBeTruthy()
    const text = typeof asset!.source === 'string' ? asset!.source : new TextDecoder().decode(asset!.source)
    const names = new Set<string>()
    for (const f of files) {
      for (const id of f.moduleIds ?? []) {
        const m = /^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(id.replace(/^\0+/, ''))
        if (m) {
          const pj = JSON.parse(readFileSync(join(m[1], 'package.json'), 'utf8'))
          names.add(`${pj.name}@${pj.version}`)
        }
      }
    }
    for (const n of ['svelte', 'svelteplot', 'hyparquet', 'fzstd', 'fflate', 'jspdf', 'svg2pdf.js', 'apache-arrow', '@duckdb/duckdb-wasm']) expect([...names].some((x) => x.startsWith(`${n}@`)), `${n} is bundled`).toBe(true)
    for (const n of names) expect(text, n).toContain(`\n  ${n}  `)
    for (const s of ['SIL OPEN FONT LICENSE Version 1.1', 'Copyright (c) 2021 Guido Zuidhof', 'Stichting DuckDB Foundation', '7. COPIED.md', '# Copied and adapted files', 'phoskintime-vis v0.6.0', 'alignwave v0.1.0', 'ptmcurve v0.6.0']) expect(text).toContain(s)
  })
})
