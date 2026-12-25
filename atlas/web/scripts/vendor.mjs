#!/usr/bin/env node
// Copies the files listed in scripts/vendor.json from their released tags (`git show <commit>:<path>`, never the
// working tree, which may be ahead of the tag) and puts a one-line header naming the origin on each file that can carry
// a comment. JSON and fonts cannot: COPIED.md records them, and each vendor folder holds its origin's LICENSE.
//
//   node scripts/vendor.mjs            copy every file (overwrites local changes: run once, then edit)
//   node scripts/vendor.mjs --only <to-path>...
//
// After editing a copied file, run `npm run copied` to rewrite COPIED.md (changed: yes/no is computed, not typed).
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'

const here = dirname(dirname(fileURLToPath(import.meta.url)))
const vendor = JSON.parse(readFileSync(join(here, 'scripts/vendor.json'), 'utf8'))
const only = process.argv.includes('--only') ? new Set(process.argv.slice(process.argv.indexOf('--only') + 1)) : null

export const MARK = 'chronosptm atlas: copied from'

export function header(src, file) {
  const text = `${MARK} ${src.name} ${src.tag} (${src.commit}), ${file.from}; ${src.licence}, ${src.copyright}. See COPIED.md.`
  if (/\.(ts|js|mjs|cjs)$/.test(file.to)) return `// ${text}\n`
  if (/\.(svelte|md|html)$/.test(file.to)) return `<!-- ${text} -->\n`
  if (/\.css$/.test(file.to)) return `/* ${text} */\n`
  return null // JSON, fonts: no comment syntax
}

export function repoPath(src) {
  return src.repo.replace(/^~/, homedir())
}

export function show(src, path) {
  return execFileSync('git', ['-C', repoPath(src), 'show', `${src.commit}:${path}`], { maxBuffer: 64 << 20 })
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let n = 0
  for (const src of vendor.sources) {
    for (const file of src.files) {
      if (only && !only.has(file.to)) continue
      const body = show(src, file.from)
      const h = header(src, file)
      const out = join(here, file.to)
      mkdirSync(dirname(out), { recursive: true })
      writeFileSync(out, h ? Buffer.concat([Buffer.from(h), body]) : body)
      n++
    }
    if (src.licenceFile && !only) {
      const out = join(here, src.licenceFile.to)
      mkdirSync(dirname(out), { recursive: true })
      writeFileSync(out, show(src, src.licenceFile.from))
    }
  }
  console.log(`vendored ${n} files`)
}
