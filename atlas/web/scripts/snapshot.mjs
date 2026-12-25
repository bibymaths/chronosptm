#!/usr/bin/env node
// npm run snapshot -- <sealed snapshot folder> [--out public/data]
// Copies a sealed atlas snapshot (atlas/FORMAT.md) into public/data/, which the site reads as ./data/. Every file
// listed in atlas.json is checked against its sha256 first; nothing is copied if one differs or is missing.
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(dirname(fileURLToPath(import.meta.url)))
const args = process.argv.slice(2)
const src = args.find((a) => !a.startsWith('--'))
const outIdx = args.indexOf('--out')
const out = resolve(here, outIdx >= 0 ? args[outIdx + 1] : 'public/data')
if (!src) {
  console.error('usage: npm run snapshot -- <sealed snapshot folder>')
  process.exit(2)
}
const atlas = JSON.parse(readFileSync(join(src, 'atlas.json'), 'utf8'))
if (atlas.format !== 'chronosptm-atlas/1') throw new Error(`atlas.json format ${atlas.format}`)
if (!Array.isArray(atlas.files)) throw new Error('atlas.json has no files[]: seal the snapshot first (python -m atlas.build seal <dir>)')
const bad = []
for (const f of atlas.files) {
  const p = join(src, f.path)
  if (!existsSync(p)) bad.push(`${f.path}: missing`)
  else if (createHash('sha256').update(readFileSync(p)).digest('hex') !== f.sha256) bad.push(`${f.path}: sha256 differs`)
}
if (bad.length) {
  console.error(`refused, nothing copied:\n  ${bad.join('\n  ')}`)
  process.exit(1)
}
rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
for (const f of [...atlas.files.map((x) => x.path), 'atlas.json', 'SHA256SUMS']) {
  if (!existsSync(join(src, f))) continue
  mkdirSync(dirname(join(out, f)), { recursive: true })
  cpSync(join(src, f), join(out, f))
}
console.log(`snapshot ${atlas.snapshot}: ${atlas.files.length} files, ${atlas.bytes} bytes -> ${out}`)
