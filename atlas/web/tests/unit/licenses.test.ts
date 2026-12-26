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
    expect(packageDir('\0/w/node_modules/@scope/pkg/dist/x.mjs?commonjs-proxy')).toBe('/w/node_modules/@scope/pkg')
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
  it('THIRD_PARTY.md has a row for each Rust file adapted into atlas-core, force.rs (livegraph) among them', () => {
    const third = readFileSync(resolve(web, '../../THIRD_PARTY.md'), 'utf8')
    const row = (file: string) => third.split('\n').find((l) => l.startsWith(`| \`${file}\``)) ?? ''
    expect(row('crates/atlas-core/src/force.rs')).toMatch(/livegraph 1\.0\.0 by Aditya Mishra.*c619132138e3a9ade9527c8f3a037753169977d37338a3fe0e2a4ff1897cdd51.*`livegraph\/viewer\/viewer\.js`, the function `relayout`.*MIT, © 2026 Aditya Mishra/)
    for (const f of ['crates/atlas-core/src/ln.rs', 'crates/atlas-core/src/wasm_abi.rs', 'crates/atlas-core/src/changepoint/{mod,lanes}.rs', 'crates/atlas-core/src/lanes/{avx2,neon,wasm}.rs']) expect(row(f), f).not.toBe('')
    // the crates sbmlsim-core's runtime links, each under the licence expression its runtime/THIRD_PARTY.md states
    expect(third.replace(/\s+/g, ' ')).toContain('memchr (Unlicense OR MIT) and zmij (MIT)')
    expect(third.replace(/\s+/g, ' ')).not.toContain('other crates (MIT OR Apache-2.0)')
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
    for (const n of ['svelte', 'svelteplot', 'hyparquet', 'fzstd', 'fflate', 'jspdf', 'svg2pdf.js']) expect([...names].some((x) => x.startsWith(`${n}@`)), `${n} is bundled`).toBe(true)
    for (const n of names) expect(text, n).toContain(`\n  ${n}  `)
    // DuckDB-WASM and the SQL page are gone: the site ships none of DuckDB's files and names none
    expect(text).not.toMatch(/duckdb/i)
    // the snapshot's licences are in Home's Data sources (the About page is gone)
    const notes = text.indexOf('\n6. Notes\n')
    expect(notes).toBeGreaterThan(0)
    expect(text.slice(notes, text.indexOf('\n7. COPIED.md\n', notes))).toContain('see Data sources on Home')
    expect(text).not.toContain('About page')
    // atlas-core's wasm ships code adapted from PhosKinTime's cpdust: its BSD-3-Clause notice, under atlas-core; the
    // texts part 2 reproduces (livegraph's, alignwave's) are there, and atlas-core's part says so
    const part5 = text.slice(text.indexOf('\n5. WebAssembly modules'), notes)
    const phoskintime = readFileSync(resolve(web, '../LICENSES/phoskintime.txt'), 'utf8').replace(/[ \t]+$/gm, '').replace(/\s+$/, '')
    expect(part5).toContain('adapted from PhosKinTime v0.8.0, rust/cpdust/src/lib.rs')
    expect(part5).toContain(phoskintime)
    // everything else adapted into atlas-core, each with its notice: libm's log (Sun Microsystems' notice, libm's
    // LICENSE.txt with Rich Felker's), ptmcurve's alloc and free exports, livegraph's relayout (force.rs, Aditya
    // Mishra), alignwave's lanes
    const core = part5.slice(part5.indexOf('\natlas-core ('), part5.indexOf('\nsbmlsim-core '))
    expect(core).toContain('Copyright (C) 1993 by Sun Microsystems, Inc.')
    expect(core).toContain('Copyright © 2005-2020 Rich Felker, et al.')
    expect(core).toContain('adapted from ptmcurve v0.6.0, ptmcurve-wasm/src/lib.rs')
    expect(core).toContain('Its force layout (src/force.rs) is adapted from livegraph 1.0.0')
    expect(core).toContain('Copyright (c) 2026 Aditya Mishra')
    expect(core).toContain('src/lanes/wasm.rs')
    expect(core).toContain('alignwave v0.1.0')
    expect(core).toContain('Copyright (c) 2026 Abhinav Mishra')
    const part2 = text.slice(text.indexOf('\n2. Code copied or adapted'), text.indexOf('\n3. PKV Sans'))
    for (const [said, licence] of [['reproduced\nin part 2 (livegraph 1.0.0)', 'src/vendor/livegraph/LICENSE'], ['reproduced in part 2 (alignwave\nv0.1.0)', '../LICENSES/alignwave.txt']]) {
      expect(core).toContain(said)
      expect(part2).toContain(readFileSync(resolve(web, licence), 'utf8').replace(/[ \t]+$/gm, '').replace(/\s+$/, ''))
    }
    for (const s of ['SIL OPEN FONT LICENSE Version 1.1', 'Copyright (c) 2021 Guido Zuidhof', '7. COPIED.md', '# Copied and adapted files', 'phoskintime-vis v0.6.0', 'alignwave v0.1.0', 'ptmcurve v0.6.0', 'sbmlsim-core 0.106.0 (https://github.com/matthiaskoenig/sbmlsim-core), MIT', 'Copyright (c) 2026 Matthias König', 'Lawrence Livermore National Security', 'AMD (SuiteSparse)']) expect(text).toContain(s)
  })
})
