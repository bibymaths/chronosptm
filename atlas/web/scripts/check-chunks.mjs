// After vite build: the main chunk (the page's script and everything it imports statically) stays lean. It holds
// neither the livegraph viewer (Zen mode: a chunk of its own), nor the contract validators and tables (they load with
// the first run bundle opened), nor the Parquet decoder (it runs in the Parquet worker). And the viewer's own chunk is
// there: Zen mode loads it.
//   node scripts/check-chunks.mjs [dist]
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const dist = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '../dist'))
// a string only that code holds, and where it is loaded from instead
const MARKS = [
  ['LiveGraph.mount: no element to draw into', 'the livegraph viewer', 'load it with loadLiveGraph() (src/lib/zen/load.ts)'],
  ['contracts/phoskintime/1.7/manifest.schema.json', 'a contract validator', 'import it lazily (src/vendor/pkv/lib/ui/state.svelte.ts open)'],
  ['Observed and predicted values per state over time', 'the contract tables (tables.ts)', 'import it lazily (src/vendor/pkv/lib/model/check.ts, from model/bundle)'],
  ['parquet file invalid (footer != PAR1)', 'the Parquet decoder (hyparquet)', 'decode in the Parquet worker (src/lib/data/parquet.ts)'],
]

const todo = [...readFileSync(join(dist, 'index.html'), 'utf8').matchAll(/<(?:script|link rel="modulepreload")[^>]*? (?:src|href)="([^"]+\.js)"/g)].map((m) => join(dist, m[1]))
if (!todo.length) throw new Error(`${dist}/index.html names no script`)
const seen = new Set()
while (todo.length) {
  const file = todo.pop()
  if (seen.has(file)) continue
  seen.add(file)
  const code = readFileSync(file, 'utf8')
  for (const [mark, what, instead] of MARKS)
    if (code.includes(mark)) {
      console.error(`${file}: ${what} is in the main chunk; ${instead}`)
      process.exit(1)
    }
  // static imports only: import"./x.js", from"./x.js" (a dynamic import is import("./x.js"))
  for (const m of code.matchAll(/(?:\bfrom|\bimport)\s*["'](\.{1,2}\/[^"']+\.js)["']/g)) todo.push(join(dirname(file), m[1]))
}
// the viewer is in dist/, in a chunk of its own (Zen mode loads it): none would leave Zen without its network
const viewer = readdirSync(join(dist, 'assets')).filter((f) => f.endsWith('.js') && readFileSync(join(dist, 'assets', f), 'utf8').includes(MARKS[0][0]))
if (viewer.length !== 1) {
  console.error(`${dist}/assets: ${viewer.length ? `${viewer.length} chunks hold` : 'no chunk holds'} the livegraph viewer; Zen mode loads it from one of its own (src/lib/zen/load.ts)`)
  process.exit(1)
}
console.log(`the main chunk holds none of: ${MARKS.map((m) => m[1]).join(', ')}; the livegraph viewer is assets/${viewer[0]}`)
