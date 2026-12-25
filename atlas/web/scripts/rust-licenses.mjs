#!/usr/bin/env node
// Writes licenses/ptmcurve-wasm-crates.txt: the Rust crates compiled into ptmcurve's posterior module
// (public/wasm/ptmcurve/, built by scripts/build-ptmcurve-wasm.sh from ptmcurve v0.6.0), each with its version, its
// licence (Cargo.toml) and the licence files of its published package (the local cargo registry). Identical texts
// are printed once. The build (scripts/licenses.ts) puts the file into dist/THIRD_PARTY-LICENSES.txt; the build
// machine needs neither cargo nor the registry.
//
// The list is `cargo tree -e normal,no-proc-macro` for wasm32-unknown-unknown: every crate that is compiled into the
// module (the linker keeps only the code the module uses, so this is a superset). Crates that only run at compile
// time (proc macros and their dependencies) are not in the module and not listed.
//
//   node scripts/rust-licenses.mjs [--repo ~/Documents/ptmcurve]     (needs cargo and the crates in ~/.cargo/registry)
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const web = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const repo = resolve(args.includes('--repo') ? args[args.indexOf('--repo') + 1] : join(homedir(), 'Documents/ptmcurve'))
const tag = 'v0.6.0'
const commit = 'fbd3979c074ffd6564ba7d063a6e5496ba0c0e5e'
const got = execFileSync('git', ['-C', repo, 'rev-parse', `${tag}^{commit}`]).toString().trim()
if (got !== commit) throw new Error(`ptmcurve ${tag} is ${got}, expected ${commit}`)

const scratch = mkdtempSync(join(tmpdir(), 'ptmcurve-licences-'))
try {
  execFileSync('sh', ['-c', `git -C "${repo}" archive --format=tar ${commit} | tar -x -C "${scratch}"`])
  const tree = execFileSync('cargo', ['tree', '--locked', '--offline', '-p', 'ptmcurve-wasm', '--target', 'wasm32-unknown-unknown', '-e', 'normal,no-proc-macro', '--prefix', 'none', '-f', '{p}|{l}|{r}'], { cwd: scratch }).toString()
  const crates = new Map()
  for (const line of tree.split('\n')) {
    if (!line.trim() || line.includes('(*)')) continue
    const [p, licence, repository] = line.split('|')
    const [name, v, ...rest] = p.trim().split(' ')
    if (rest.some((x) => x.startsWith('('))) continue // a path crate of ptmcurve's own workspace: ptmcurve's licence
    crates.set(`${name} ${v}`, { name, version: v.replace(/^v/, ''), licence: licence.trim(), repository: repository?.trim() || null })
  }
  const registry = join(homedir(), '.cargo/registry/src')
  const roots = readdirSync(registry).map((d) => join(registry, d))
  const texts = new Map() // sha256 -> { text, users: [] }
  const out = []
  const problems = []
  const bare = [] // crates whose published package ships no licence file: their licence is the Cargo.toml field only
  for (const c of [...crates.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))) {
    const dir = roots.map((r) => join(r, `${c.name}-${c.version}`)).find((d) => existsSync(d))
    if (!dir) {
      problems.push(`${c.name} ${c.version}: not in the cargo registry`)
      continue
    }
    const files = readdirSync(dir).filter((f) => /^(licen[cs]e|copying|copyright|notice|unlicense)/i.test(f) && statSync(join(dir, f)).isFile()).sort()
    if (!files.length) bare.push(`${c.name} ${c.version}`)
    const refs = files.map((f) => {
      const text = readFileSync(join(dir, f), 'utf8').replace(/\r\n/g, '\n').replace(/\s+$/, '')
      // texts that differ only in white space (line wrapping, indentation) are printed once
      const h = createHash('sha256').update(text.replace(/\s+/g, ' ')).digest('hex').slice(0, 12)
      if (!texts.has(h)) texts.set(h, { text, users: [] })
      texts.get(h).users.push(`${c.name} ${c.version} (${f})`)
      return `${f} [text ${h}]`
    })
    out.push(`${c.name} ${c.version}\n  licence: ${c.licence}${c.repository ? `\n  source: ${c.repository}` : ''}\n  licence files: ${refs.join(', ') || 'none: the published crate ships no licence file, only the Cargo.toml licence field'}`)
  }
  if (problems.length) {
    console.error(problems.join('\n'))
    process.exit(1)
  }
  const doc = [
    `Rust crates compiled into ptmcurve's posterior module (wasm/ptmcurve/ptmcurve-scalar.wasm, ptmcurve-simd128.wasm),`,
    `built from ptmcurve ${tag} (${commit}), crate ptmcurve-wasm, for wasm32-unknown-unknown.`,
    `Listed by: cargo tree --locked -p ptmcurve-wasm --target wasm32-unknown-unknown -e normal,no-proc-macro (${crates.size} crates;`,
    `the linker keeps only the code the module uses). Where a crate offers a choice of licences, every licence file it ships is`,
    `reproduced. Written by atlas/web/scripts/rust-licenses.mjs.`,
    ...(bare.length ? ['', `${bare.length} crates ship no licence file in their published package (their licence is stated only in Cargo.toml, and`, `no text or copyright line is given there to reproduce): ${bare.join(', ')}.`] : []),
    '',
    ...out,
    '',
    ...[...texts.entries()].map(([h, t]) => `${'-'.repeat(78)}\n[text ${h}] used by: ${t.users.join('; ')}\n${'-'.repeat(78)}\n${t.text}\n`),
  ].join('\n')
  mkdirSync(join(web, 'licenses'), { recursive: true })
  writeFileSync(join(web, 'licenses/ptmcurve-wasm-crates.txt'), doc.replace(/[ \t]+$/gm, '').replace(/\n*$/, '\n'))
  console.log(`licenses/ptmcurve-wasm-crates.txt: ${crates.size} crates, ${texts.size} distinct licence texts, ${bare.length} crates without a licence file`)
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
