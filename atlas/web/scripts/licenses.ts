// The third-party licences of the built site: dist/THIRD_PARTY-LICENSES.txt, written by the build (vite.config.ts).
// A minified bundle drops the header comments of the files it is made from, so the licence texts travel in this file:
//   - the site's own licence (the repository's LICENSE);
//   - the repositories COPIED.md copies or adapts from (atlas/LICENSES/<repo>.txt, verbatim at their tags), and
//     coi-serviceworker (as quoted in alignwave's vendored copy), and livegraph's viewer (src/vendor/livegraph);
//   - PKV Sans (Noto Sans and Noto Sans Math, subset and renamed by phoskintime-vis): SIL Open Font License 1.1;
//   - every npm package rollup bundled into dist/ (main build and workers), with name, version, licence and the
//     licence files of its package in node_modules;
//   - the WebAssembly modules in dist/wasm/: atlas-core, with the code it adapts and each one's licence text, or where
//     in the file it is (libm's log, ptmcurve's alloc and free exports, PhosKinTime's cpdust, livegraph's relayout,
//     alignwave's lanes);
//   - sbmlsim-core, which compiles each run's model (runs/<run_id>/engine/model.wasm) and simulates it, with its
//     runtime's third-party notices (SUNDIALS, AMD and the rest of its runtime/THIRD_PARTY.md);
//   - COPIED.md itself.
// The build fails, naming the package, when a bundled package states no licence, one outside ALLOWED, or ships no
// licence text and has none in licenses/ (NO_FILE below).
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Plugin } from 'vite'

/**
 * Licences a bundled package may have (SPDX ids); an expression passes when it can be met with these only. Zlib is
 * here for pako (jspdf -> fast-png -> pako, "MIT AND Zlib": its port of zlib keeps zlib's permissive notice).
 */
export const ALLOWED = ['MIT', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', 'Apache-2.0', '0BSD', 'OFL-1.1', 'Unlicense', 'Zlib']

/** notices a package keeps in its source headers only (the minified bundle drops them): file, and lines to take */
const HEADER_NOTICE: Record<string, { file: string; note: string }> = {
  pako: { file: 'lib/zlib/deflate.js', note: 'The zlib notice of pako\'s port of zlib, from the header of its files (lib/zlib/*.js).' },
}

/** npm packages whose package ships no licence file: the text kept in licenses/, and where it was read */
const NO_FILE: Record<string, { file: string; note: string }> = {}

/** Can the SPDX expression be satisfied with ALLOWED licences only? AND needs both sides, OR either; WITH never. */
export function allowedLicence(expr: string | null | undefined, allowed: readonly string[] = ALLOWED): boolean {
  if (!expr || typeof expr !== 'string') return false
  const tokens = expr.replace(/\//g, ' OR ').match(/\(|\)|[^\s()]+/g) ?? []
  let i = 0
  const primary = (): boolean => {
    const t = tokens[i++]
    if (t === '(') {
      const v = or()
      if (tokens[i++] !== ')') throw new Error('unbalanced')
      return v
    }
    if (!t || t === ')' || /^(AND|OR|WITH)$/i.test(t)) throw new Error('unexpected token')
    if (/^WITH$/i.test(tokens[i] ?? '')) {
      i += 2
      return false
    }
    return allowed.includes(t.replace(/\+$/, ''))
  }
  const and = (): boolean => {
    let v = primary()
    while (/^AND$/i.test(tokens[i] ?? '')) {
      i++
      v = primary() && v
    }
    return v
  }
  const or = (): boolean => {
    let v = and()
    while (/^OR$/i.test(tokens[i] ?? '')) {
      i++
      v = and() || v
    }
    return v
  }
  try {
    const v = or()
    return i === tokens.length && v
  } catch {
    return false
  }
}

/** the folder of the npm package a module id belongs to (the last node_modules/<name> in its path), or null */
export function packageDir(id: string): string | null {
  const path = id.replace(/^\0+/, '').replace(/\?.*$/, '').split('\\').join('/')
  const m = /^(.*\/node_modules\/)((?:@[^/]+\/)?[^/]+)\//.exec(path)
  return m ? m[1] + m[2] : null
}

export interface BundledPackage {
  name: string
  version: string
  licence: string | null
  repository: string | null
  texts: { file: string; text: string }[]
  note: string | null
}

const licenceFiles = (dir: string) => readdirSync(dir).filter((f) => /^(licen[cs]e|copying|notice|unlicense)([.\-_].*)?$/i.test(f) && statSync(join(dir, f)).isFile()).sort()
const clean = (t: string) => t.replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '').replace(/\s+$/, '')

/** the bundled packages of a set of module ids, and what is wrong with any of them */
export function collect(ids: Iterable<string>, web: string): { packages: BundledPackage[]; problems: string[] } {
  const dirs = new Set<string>()
  for (const id of ids) {
    const d = packageDir(id)
    if (d) dirs.add(d)
  }
  const packages: BundledPackage[] = []
  const problems: string[] = []
  for (const dir of [...dirs].sort()) {
    const pj = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    const lic = typeof pj.license === 'string' ? pj.license : pj.license?.type ?? (Array.isArray(pj.licenses) ? pj.licenses.map((l: { type?: string }) => l.type).join(' OR ') : null)
    const repo = typeof pj.repository === 'string' ? pj.repository : pj.repository?.url ?? null
    const p: BundledPackage = { name: pj.name, version: pj.version, licence: lic || null, repository: repo, texts: licenceFiles(dir).map((f) => ({ file: f, text: clean(readFileSync(join(dir, f), 'utf8')) })), note: null }
    const h = HEADER_NOTICE[p.name]
    if (h) {
      const lines = readFileSync(join(dir, h.file), 'utf8').split('\n').filter((l) => l.startsWith('//')).map((l) => l.replace(/^\/\/ ?/, ''))
      p.texts.push({ file: `${h.file} (header comment)`, text: clean(lines.join('\n')) })
      p.note = h.note
    }
    if (!p.texts.length && NO_FILE[p.name]) {
      p.texts.push({ file: NO_FILE[p.name].file, text: clean(readFileSync(join(web, NO_FILE[p.name].file), 'utf8')) })
      p.note = NO_FILE[p.name].note
    }
    if (packages.some((q) => q.name === p.name && q.version === p.version)) continue
    if (!p.licence) problems.push(`${p.name}@${p.version}: states no licence`)
    else if (!allowedLicence(p.licence)) problems.push(`${p.name}@${p.version}: licence ${p.licence} is not one of ${ALLOWED.join(', ')}`)
    if (!p.texts.length) problems.push(`${p.name}@${p.version}: ships no licence text (add one to licenses/ and to NO_FILE in scripts/licenses.ts)`)
    packages.push(p)
  }
  return { packages, problems }
}

const rule = '='.repeat(78)
const sub = '-'.repeat(78)
const section = (title: string, body: string) => `${rule}\n${title}\n${rule}\n\n${body.replace(/\s+$/, '')}\n\n`
const read = (p: string) => clean(readFileSync(p, 'utf8'))

/** the SIL OFL 1.1 text as phoskintime-vis v0.6.0's THIRD_PARTY.md gives it (the fenced block under its heading) */
export function oflText(web: string): string {
  const md = readFileSync(join(web, 'src/vendor/pkv/THIRD_PARTY.md'), 'utf8')
  const m = /## SIL Open Font License 1\.1\s*\n```[^\n]*\n([\s\S]*?)\n```/.exec(md)
  if (!m) throw new Error('src/vendor/pkv/THIRD_PARTY.md: the SIL Open Font License 1.1 block was not found')
  return clean(m[1])
}

/**
 * sbmlsim-core, whose compiler made every runs/<run_id>/engine/model.wasm of the snapshot and whose runtime simulates
 * them: its LICENSE and its runtime/THIRD_PARTY.md (SUNDIALS and AMD under BSD-3-Clause, and the rest it lists), as
 * the npm package in node_modules carries them.
 */
export function sbmlsimCore(web: string): string {
  const dir = join(web, 'node_modules/sbmlsim-core')
  if (!existsSync(join(dir, 'package.json'))) throw new Error('node_modules/sbmlsim-core is not installed: run npm ci in atlas/web')
  const pj = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  let out = `${sub}\nsbmlsim-core ${pj.version} (https://github.com/matthiaskoenig/sbmlsim-core), ${pj.license}\n${sub}\n`
  out += 'The gather compiles each run\'s model with its compiler (runs/<run_id>/engine/model.wasm and model.json of the\n'
  out += 'snapshot; the compiled model contains no third-party code), and its runtime simulates it (engine.wasm, which\n'
  out += 'links SUNDIALS and a port of AMD, and mathlib.wasm). Its LICENSE and runtime/THIRD_PARTY.md:\n\n'
  out += `[LICENSE]\n${read(join(dir, 'LICENSE'))}\n\n[runtime/THIRD_PARTY.md]\n${read(join(dir, 'runtime/THIRD_PARTY.md'))}\n`
  return out
}

/** the text of dist/THIRD_PARTY-LICENSES.txt */
export function render(packages: BundledPackage[], web: string, version: string): string {
  const repoRoot = resolve(web, '../..')
  const copied = readFileSync(join(web, 'COPIED.md'), 'utf8')
  const repos = new Set([...copied.matchAll(/^\| [^|]+ \| ([A-Za-z0-9_-]+):/gm)].map((m) => m[1]))
  const tags: Record<string, string> = {}
  for (const m of copied.matchAll(/^\| [^|]+ \| ([A-Za-z0-9_-]+):[^|]+\| ([^|]+) \|/gm)) tags[m[1]] ??= m[2].trim()
  const manifest = existsSync(join(web, 'public/wasm/manifest.json')) ? JSON.parse(readFileSync(join(web, 'public/wasm/manifest.json'), 'utf8')) : { modules: {} }
  const shipped = (group: string) => Object.entries(manifest.modules as Record<string, { missing?: boolean }>).filter(([k, v]) => k.startsWith(`${group}/`) && !v.missing).map(([k]) => `wasm/${k}`)
  let out = `Third-party licences of the chronosptm atlas site ${version}\n\n`
  out += 'This file goes with the built site (dist/). The minified files drop the header comments of the sources they are made\n'
  out += 'from, so the copyright notices and licence texts of everything the site ships are reproduced here:\n'
  out += '  1. the site itself;\n  2. code copied or adapted from other repositories (COPIED.md, reproduced in part 7, lists every file);\n'
  out += '  3. the PKV Sans font;\n  4. the npm packages bundled into the site;\n  5. the WebAssembly modules;\n  6. notes;\n  7. COPIED.md.\n\n'
  out += section('1. The chronosptm atlas site (atlas/web) and atlas-core: MIT', `${read(join(repoRoot, 'LICENSE'))}`)
  let part2 = ''
  for (const r of ['phoskintime-vis', 'alignwave'].filter((x) => repos.has(x))) {
    part2 += `${sub}\n${r} ${tags[r] ?? ''} (LICENSE at that tag, from atlas/LICENSES/${r}.txt)\n${sub}\n${read(join(repoRoot, 'atlas/LICENSES', `${r}.txt`))}\n\n`
  }
  part2 += `${sub}\ncoi-serviceworker v0.1.7 (https://github.com/gzuidhof/coi-serviceworker), adapted in sw.js from the copy vendored in\nalignwave v0.1.0 (web/public/coi-serviceworker.js), whose banner reads "Guido Zuidhof and contributors, licensed under MIT"\n${sub}\n${read(join(web, 'licenses/coi-serviceworker.LICENSE'))}\n`
  if (repos.has('livegraph')) {
    part2 += `\n${sub}\nlivegraph 1.0.0 by Aditya Mishra, its viewer (src/vendor/livegraph; COPIED.md names the zip), MIT\n${sub}\n${read(join(web, 'src/vendor/livegraph/LICENSE'))}\n`
  }
  out += section('2. Code copied or adapted from other repositories', part2)
  out += section(
    '3. PKV Sans (assets of phoskintime-vis v0.6.0): SIL Open Font License 1.1',
    'PKV Sans Regular and Bold are subsets of Noto Sans Regular and Bold and of Noto Sans Math Regular, made and renamed\n' +
      'PKV Sans by phoskintime-vis (scripts/build_font.py there). Copyright 2022 The Noto Project Authors\n' +
      '(https://github.com/notofonts/latin-greek-cyrillic, https://github.com/notofonts/math). PKV Sans is not a Reserved\n' +
      'Font Name of the originals; it is the name of the modified version.\n\n' +
      oflText(web),
  )
  let part4 = `${packages.length} packages, as rollup bundled them (main build and workers):\n\n`
  part4 += packages.map((p) => `  ${p.name}@${p.version}  ${p.licence}`).join('\n') + '\n\n'
  for (const p of packages) {
    part4 += `${sub}\n${p.name}@${p.version}\nlicence: ${p.licence}${p.repository ? `\nsource: ${p.repository}` : ''}\n${p.note ? `note: ${p.note}\n` : ''}${sub}\n`
    for (const t of p.texts) part4 += `[${t.file}]\n${t.text}\n\n`
  }
  out += section('4. npm packages bundled into the site', part4)
  let part5 = ''
  const atlas = shipped('atlas')
  part5 += `${sub}\natlas-core (${atlas.join(', ') || 'not shipped in this build'})\n${sub}\nBuilt from crates/atlas-core of this repository, which has no dependencies: the licence of part 1.\n`
  part5 += 'Its natural log (src/ln.rs) is adapted from libm 0.2.16 (https://github.com/rust-lang/compiler-builtins, libm/src/math/log.rs,\n'
  part5 += 'commit dfd2203a4d6110820ad7bb65cafe1bf331a03a3d), itself from musl and FreeBSD msun\'s e_log.c, which carries this notice:\n\n'
  part5 += '  Copyright (C) 1993 by Sun Microsystems, Inc. All rights reserved.\n\n  Developed at SunSoft, a Sun Microsystems, Inc. business.\n'
  part5 += '  Permission to use, copy, modify, and distribute this software is freely granted, provided that this notice\n  is preserved.\n\n'
  part5 += `libm's LICENSE.txt (atlas/LICENSES/libm.txt):\n\n${read(join(repoRoot, 'atlas/LICENSES/libm.txt'))}\n\n`
  part5 += 'Its alloc and free exports (src/wasm_abi.rs) are adapted from ptmcurve v0.6.0, ptmcurve-wasm/src/lib.rs, under\n'
  part5 += `ptmcurve's licence (atlas/LICENSES/ptmcurve.txt):\n\n${read(join(repoRoot, 'atlas/LICENSES/ptmcurve.txt'))}\n\n`
  part5 += 'Its change-point detector (src/changepoint/) is adapted from PhosKinTime v0.8.0, rust/cpdust/src/lib.rs (the crate\n'
  part5 += `cpdust), under PhosKinTime's licence (atlas/LICENSES/phoskintime.txt):\n\n${read(join(repoRoot, 'atlas/LICENSES/phoskintime.txt'))}\n\n`
  // a licence text part 2 already reproduces is pointed to, else reproduced here
  const livegraph = read(join(web, 'src/vendor/livegraph/LICENSE'))
  part5 += 'Its force layout (src/force.rs) is adapted from livegraph 1.0.0 by Aditya Mishra: the iterations of the function\n'
  part5 += 'relayout of livegraph/viewer/viewer.js, in the zip supplied by the user on 2026-12-25 (sha256\n'
  part5 += 'c619132138e3a9ade9527c8f3a037753169977d37338a3fe0e2a4ff1897cdd51), MIT, Copyright (c) 2026 Aditya Mishra. '
  part5 += repos.has('livegraph') ? 'Its LICENSE is reproduced\nin part 2 (livegraph 1.0.0).\n\n' : `Its LICENSE\n(src/vendor/livegraph/LICENSE):\n\n${livegraph}\n\n`
  part5 += 'Its WebAssembly lanes (src/lanes/wasm.rs) are adapted from alignwave v0.1.0 (6efffdedec4e36e7e1b41f4ee7a652b83284ed32),\n'
  part5 += 'crates/alignwave-core/src/dp/kernel/simd128.rs: the pattern of a zero-sized ISA token and of a #[target_feature] entry\n'
  part5 += 'calling an #[inline(always)] kernel (its AVX2 and NEON lanes, adapted from avx2.rs and neon.rs there, are in no\n'
  part5 += 'WebAssembly module), MIT, Copyright (c) 2026 Abhinav Mishra. '
  part5 += repos.has('alignwave') ? "alignwave's LICENSE is reproduced in part 2 (alignwave\nv0.1.0).\n\n" : `alignwave's LICENSE\n(atlas/LICENSES/alignwave.txt):\n\n${read(join(repoRoot, 'atlas/LICENSES/alignwave.txt'))}\n\n`
  part5 += sbmlsimCore(web)
  out += section('5. WebAssembly modules (dist/wasm/, and the compiled models of the snapshot)', part5)
  out += section('6. Notes', 'The snapshot data (dist/data/) carries its own licences: see Data sources on Home and each study and run.')
  out += section('7. COPIED.md', copied)
  return out.replace(/[ \t]+$/gm, '').replace(/\n*$/, '\n')
}

/** module ids of a rollup/rolldown output bundle */
function moduleIdsOf(bundle: Record<string, unknown>): string[] {
  const ids: string[] = []
  for (const c of Object.values(bundle) as { type: string; moduleIds?: string[]; modules?: Record<string, unknown> }[]) {
    if (c.type !== 'chunk') continue
    ids.push(...(c.moduleIds ?? Object.keys(c.modules ?? {})))
  }
  return ids
}

/**
 * The build plugins: `worker()` goes into `worker.plugins` (it records the modules of each worker bundle), `main` into
 * `plugins` (it adds the main bundle's modules and emits THIRD_PARTY-LICENSES.txt, or fails the build).
 */
export function thirdPartyLicences(web: string, version: string): { main: Plugin; worker: () => Plugin } {
  const ids = new Set<string>()
  return {
    worker: () => ({
      name: 'atlas-licences-worker',
      apply: 'build',
      generateBundle(_o, bundle) {
        for (const id of moduleIdsOf(bundle as Record<string, unknown>)) ids.add(id)
      },
    }),
    main: {
      name: 'atlas-licences',
      apply: 'build',
      generateBundle(_o, bundle) {
        for (const id of moduleIdsOf(bundle as Record<string, unknown>)) ids.add(id)
        const { packages, problems } = collect(ids, web)
        if (problems.length) this.error(`third-party licences:\n  ${problems.join('\n  ')}`)
        this.emitFile({ type: 'asset', fileName: 'THIRD_PARTY-LICENSES.txt', source: render(packages, web, version) })
      },
    },
  }
}
