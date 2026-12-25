// The size of what GitHub Pages serves: dist/ (which holds the copied snapshot under dist/data/). Warns above
// 500 MB and fails above 900 MB (atlas/web brief; GitHub Pages' published-site limit is 1 GB).
import { readdirSync, statSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const dist = resolve(dirname(fileURLToPath(import.meta.url)), '../dist')
const MB = 1e6
function size(d) {
  let n = 0
  for (const e of readdirSync(d, { withFileTypes: true })) n += e.isDirectory() ? size(join(d, e.name)) : statSync(join(d, e.name)).size
  return n
}
const total = size(dist)
let data = 0
try {
  data = size(join(dist, 'data'))
} catch {
  /* no snapshot copied */
}
const line = `dist ${(total / MB).toFixed(1)} MB (of which the snapshot in dist/data ${(data / MB).toFixed(1)} MB)`
if (total > 900 * MB) {
  console.error(`${line}: above the 900 MB limit`)
  process.exit(1)
}
if (total > 500 * MB) console.warn(`${line}: WARNING, above 500 MB`)
else console.log(line)
