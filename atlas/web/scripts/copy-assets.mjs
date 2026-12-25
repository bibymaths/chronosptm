// Copy the WebAssembly the site loads into public/wasm/ (gitignored) and write public/wasm/manifest.json with the
// sha256 of every module, computed here at build time: the page checks each module against it before it is compiled.
//
//   public/wasm/duckdb/     DuckDB-WASM 1.33.1-dev57.0 (node_modules), mvp, eh and coi bundles (SQL page only)
//   public/wasm/atlas/      atlas-core: scalar, simd128, relaxed (scripts/build-atlas-wasm.sh at the repository root,
//                           ATLAS_WASM_DIR, default <repo>/target/atlas-wasm/dist)
//   public/wasm/ptmcurve/   ptmcurve's posterior: scalar, simd128 (scripts/build-ptmcurve-wasm.sh)
//
// A module that is missing is listed as missing in the manifest (the page then says the feature is not built) and
// this script prints how to build it; `--strict` makes a missing module an error.
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const web = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(web, '../..')
const pub = join(web, 'public/wasm')
const strict = process.argv.includes('--strict')
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')
const manifest = { format: 'chronosptm-atlas-wasm/1', modules: {} }
let missing = 0

function put(group, name, from, to) {
  const dest = join(pub, group, to)
  if (!existsSync(from)) {
    if (!existsSync(dest)) {
      manifest.modules[`${group}/${to}`] = { missing: true }
      missing++
      return false
    }
  } else if (resolve(from) !== resolve(dest)) {
    mkdirSync(dirname(dest), { recursive: true })
    copyFileSync(from, dest)
  }
  manifest.modules[`${group}/${to}`] = { path: `wasm/${group}/${to}`, bytes: statSync(dest).size, sha256: sha(dest), name }
  return true
}

const duck = join(web, 'node_modules/@duckdb/duckdb-wasm/dist')
const duckVersion = JSON.parse(readFileSync(join(web, 'node_modules/@duckdb/duckdb-wasm/package.json'), 'utf8')).version
for (const f of ['duckdb-mvp.wasm', 'duckdb-eh.wasm', 'duckdb-coi.wasm', 'duckdb-browser-mvp.worker.js', 'duckdb-browser-eh.worker.js', 'duckdb-browser-coi.worker.js', 'duckdb-browser-coi.pthread.worker.js'])
  put('duckdb', `@duckdb/duckdb-wasm ${duckVersion}`, join(duck, f), f)

const atlasDir = resolve(process.env.ATLAS_WASM_DIR ?? join(repo, 'target/atlas-wasm/dist'))
let haveAtlas = true
for (const v of ['scalar', 'simd128', 'relaxed']) haveAtlas = put('atlas', `atlas-core ${v}`, join(atlasDir, `atlas-core-${v}.wasm`), `atlas-core-${v}.wasm`) && haveAtlas
if (!haveAtlas) console.warn(`atlas-core wasm not found in ${atlasDir}: run \`bash scripts/build-atlas-wasm.sh\` at the repository root (or set ATLAS_WASM_DIR).`)

let havePtm = true
for (const v of ['scalar', 'simd128']) havePtm = put('ptmcurve', `ptmcurve v0.6.0 posterior ${v}`, join(pub, 'ptmcurve', `ptmcurve-${v}.wasm`), `ptmcurve-${v}.wasm`) && havePtm
if (!havePtm) console.warn('ptmcurve wasm not built: run `bash scripts/build-ptmcurve-wasm.sh` in atlas/web.')

mkdirSync(pub, { recursive: true })
writeFileSync(join(pub, 'manifest.json'), JSON.stringify(manifest, null, 1))
console.log(`wasm manifest: ${Object.keys(manifest.modules).length - missing} modules, ${missing} missing -> public/wasm/manifest.json`)
if (strict && missing) process.exit(1)
