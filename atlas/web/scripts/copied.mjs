#!/usr/bin/env node
// Writes COPIED.md: every file of atlas/web that was copied or adapted from another repository, with its origin.
//  - copied: the files of scripts/vendor.json. "changed" is computed: the file here, without the one-line origin
//    header, is compared byte for byte with `git show <commit>:<path>` of its origin repository.
//  - adapted: every other file whose header says "chronosptm atlas: adapted from" (or, for the service worker,
//    "Adapted from"); these are changed by definition, and their header says how.
//  - livegraph: the viewer of a zip the user supplied, not a repository: "changed" is computed against the sha256 of
//    the zip's files.
//  - built: the WebAssembly modules built from a released source tree (scripts/build-ptmcurve-wasm.sh).
//   node scripts/copied.mjs            write COPIED.md
//   node scripts/copied.mjs --check    exit 1 if COPIED.md is not what this would write
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, dirname, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { header, show } from './vendor.mjs'
import { createHash } from 'node:crypto'

const here = dirname(dirname(fileURLToPath(import.meta.url)))
const vendor = JSON.parse(readFileSync(join(here, 'scripts/vendor.json'), 'utf8'))
const rows = []
const vendored = new Set()

for (const src of vendor.sources) {
  const lic = `${src.licence}, ${src.copyright}`
  for (const f of src.files) {
    vendored.add(f.to)
    const local = readFileSync(join(here, f.to))
    const h = header(src, f)
    const body = h && local.subarray(0, Buffer.byteLength(h)).toString() === h ? local.subarray(Buffer.byteLength(h)) : local
    let origin
    try {
      origin = show(src, f.from)
    } catch {
      origin = null
    }
    let changed
    if (!origin) changed = 'origin not readable here'
    else if (Buffer.compare(body, origin) === 0) changed = 'no'
    else if (body.toString().replace(/\s+$/, '') === origin.toString().replace(/\s+$/, '')) changed = 'no (a final newline only)'
    else changed = 'yes'
    // the fonts are not phoskintime-vis's code: PKV Sans is Noto Sans and Noto Sans Math, subset and renamed (THIRD_PARTY.md)
    const licence = /\/fonts\/PKVSans-[A-Za-z]+\.ttf$/.test(f.to) ? 'SIL Open Font License 1.1, © 2022 The Noto Project Authors (Noto Sans and Noto Sans Math, subset and renamed PKV Sans; see src/vendor/pkv/THIRD_PARTY.md)' : lic
    rows.push({ here: f.to, origin: `${src.name}:${f.from}`, tag: `${src.tag}, ${src.commit}`, licence, changed })
  }
  if (src.licenceFile) {
    vendored.add(src.licenceFile.to)
    rows.push({ here: src.licenceFile.to, origin: `${src.name}:${src.licenceFile.from}`, tag: `${src.tag}, ${src.commit}`, licence: lic, changed: 'no' })
  }
}

// livegraph's viewer: the files of the zip's livegraph/viewer/, by sha256; later patches are listed in its CHANGES.md
const LIVEGRAPH = {
  origin: 'livegraph 1.0.0, zip supplied by the user on 2026-12-25, sha256 c619132138e3a9ade9527c8f3a037753169977d37338a3fe0e2a4ff1897cdd51',
  licence: 'MIT, Copyright (c) 2026 Aditya Mishra',
  files: {
    'viewer.js': '3814c4f6470d1711177f4c074030c57d48e91c55a68531c824a64e3c620a02ce',
    'viewer.css': 'bdb4ee010ea40fcb0f907b6723b8305a56c383b0bb1c36947e842609cfa21944',
  },
}
for (const [file, sha] of Object.entries(LIVEGRAPH.files)) {
  const to = `src/vendor/livegraph/${file}`
  vendored.add(to)
  const same = createHash('sha256').update(readFileSync(join(here, to))).digest('hex') === sha
  rows.push({ here: to, origin: `livegraph:livegraph/viewer/${file}`, tag: LIVEGRAPH.origin, licence: LIVEGRAPH.licence, changed: same ? 'no' : 'yes (see src/vendor/livegraph/CHANGES.md)' })
}

// adapted files: parse their header (the first lines up to the first blank or code line)
const walk = (d) => readdirSync(d).flatMap((f) => {
  const p = join(d, f)
  if (['node_modules', 'dist', 'generated', 'data', 'wasm', 'test-results'].includes(f)) return []
  return statSync(p).isDirectory() ? walk(p) : [p]
})
const files = ['src', 'scripts', 'tests', 'public'].flatMap((d) => (existsSync(join(here, d)) ? walk(join(here, d)) : [])).filter((p) => /\.(ts|js|mjs|svelte|css)$/.test(p))
const REPOS = {
  'phoskintime-vis': { licence: 'BSD-3-Clause, © 2026 BioVisForge', commit: 'e6263a3b8163899a9e857c7a75c7bf3b79773404', tag: 'v0.6.0' },
  'kinopt-vis': { licence: 'BSD-3-Clause, © 2026 Abhinav Mishra', commit: '3d99228b6a05a2cafe4905691efc8b2ab55c4e83', tag: 'v0.12.0' },
  'tfopt-vis': { licence: 'BSD-3-Clause, © 2026 Abhinav Mishra', commit: 'ad20baaa6a244b830512a1838f59b5a20520c6af', tag: 'v0.3.0' },
  alignwave: { licence: 'MIT, © 2026 Abhinav Mishra', commit: '6efffdedec4e36e7e1b41f4ee7a652b83284ed32', tag: 'v0.1.0' },
  ptmcurve: { licence: 'BSD-3-Clause, © 2025 Abhinav Mishra', commit: 'fbd3979c074ffd6564ba7d063a6e5496ba0c0e5e', tag: 'v0.6.0' },
}
for (const p of files.sort()) {
  const rel = relative(here, p)
  if (vendored.has(rel) || rel === 'scripts/copied.mjs' || rel === 'scripts/vendor.mjs') continue
  const head = readFileSync(p, 'utf8').split('\n').slice(0, 8).join(' ').replace(/^[\s/*<!-]+|(\/\/|\*|<!--|-->)/g, ' ').replace(/\s+/g, ' ')
  if (!/chronosptm atlas: (the site's one service worker\. )?adapted from/i.test(head)) continue
  const coi = /coi-serviceworker v0\.1\.7/.test(head)
  const m = /adapted from (\S+) (v[\d.]+) \(([0-9a-f]{40})\), ([^;]+?)(?:;| \(| and )/i.exec(head) ?? /as vendored in (\S+) (v[\d.]+) \(([0-9a-f]{40})\), ([^. ]+(?:\.[a-z]+)?)/i.exec(head)
  if (!m) throw new Error(`${rel}: an "adapted from" header that names no repository, tag, commit and path`)
  const [, repo, tag, commit, path] = m
  const r = REPOS[repo]
  if (!r || r.commit !== commit || r.tag !== tag) throw new Error(`${rel}: ${repo} ${tag} (${commit}) is not one of the allowed origins`)
  rows.push({
    here: rel,
    origin: `${repo}:${path.trim()}${coi ? ' (coi-serviceworker v0.1.7, MIT, © 2021 Guido Zuidhof and contributors, as vendored there)' : ''}`,
    tag: `${tag}, ${commit}`,
    licence: coi ? `MIT, © 2021 Guido Zuidhof and contributors (notice kept in the file)` : r.licence,
    changed: 'yes (adapted: the file header says how)',
  })
}

const built = [
  ['public/wasm/ptmcurve/ptmcurve-scalar.wasm (not committed; built by scripts/build-ptmcurve-wasm.sh)', 'ptmcurve:crates/ptmcurve-wasm (source tree of the tag)'],
  ['public/wasm/ptmcurve/ptmcurve-simd128.wasm (not committed; built by scripts/build-ptmcurve-wasm.sh)', 'ptmcurve:crates/ptmcurve-wasm (source tree of the tag, +simd128)'],
]
const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/\|/g, '\\|')   // a Markdown table cell: backslash first, then the pipe
const line = (r) => `| ${esc(r.here)} | ${esc(r.origin)} | ${esc(r.tag)} | ${esc(r.licence)} | ${esc(r.changed)} |`
const out = `# Copied and adapted files

Written by \`npm run copied\` (scripts/copied.mjs); do not edit by hand. Every file below carries a header naming its
origin (repository, tag, commit, path) and licence, except JSON files and fonts, which cannot hold a comment; each
vendor folder keeps its origin's LICENSE. "changed" for a copied file is computed by comparing it, without its
one-line header, with \`git show <commit>:<path>\` of the origin. The built site ships the licence texts of everything
it contains, this file included, in THIRD_PARTY-LICENSES.txt (written by the build, scripts/licenses.ts), linked from
the footer of Home and of every study page.

## Copied

| file here | origin repo:path | tag, commit | licence | changed |
|---|---|---|---|---|
${rows.filter((r) => !r.changed.startsWith('yes (adapted')).map(line).join('\n')}

## Adapted

| file here | origin repo:path | tag, commit | licence | changed |
|---|---|---|---|---|
${rows.filter((r) => r.changed.startsWith('yes (adapted')).map(line).join('\n')}

## Built from a released source tree

| file here | origin repo:path | tag, commit | licence | changed |
|---|---|---|---|---|
${built.map(([h, o]) => line({ here: h, origin: o, tag: `${REPOS.ptmcurve.tag}, ${REPOS.ptmcurve.commit}`, licence: REPOS.ptmcurve.licence, changed: 'no (compiled; RUSTFLAGS add --cfg getrandom_backend="unsupported", path remapping and, for simd128, +simd128)' })).join('\n')}

## Notes

- livegraph's viewer comes from a zip, not a repository: this file records the origin, and src/vendor/livegraph holds
  the licence (LICENSE), the patches (CHANGES.md, each with the sha256 it leaves) and our types (livegraph.d.ts).
  viewer.css carries no origin header, so that it stays the zip's bytes; viewer.js, patched, carries one.
- sbmlsim-core (MIT) is an npm dependency, not a copy from these repositories; so is every other package in
  package.json. scripts/copy-assets.mjs copies its engine, its math library and its pool's worker scripts unchanged
  from node_modules/sbmlsim-core into public/wasm/sbmlsim at build time.
`
if (process.argv.includes('--check')) {
  const cur = existsSync(join(here, 'COPIED.md')) ? readFileSync(join(here, 'COPIED.md'), 'utf8') : ''
  if (cur !== out) {
    console.error('COPIED.md is out of date: run npm run copied')
    process.exit(1)
  }
  console.log('COPIED.md is up to date')
} else {
  writeFileSync(join(here, 'COPIED.md'), out)
  console.log(`COPIED.md: ${rows.length} files (${rows.filter((r) => r.changed === 'yes').length} copied and changed, ${rows.filter((r) => r.changed.startsWith('yes (adapted')).length} adapted)`)
}
