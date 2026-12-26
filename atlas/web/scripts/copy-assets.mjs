// Copy the WebAssembly the site loads into public/wasm/ (gitignored) and write public/wasm/manifest.json with the
// sha256 of every module, computed here at build time: the page checks each module against it before it is compiled.
//
//   public/wasm/atlas/      atlas-core: scalar, simd128, relaxed (scripts/build-atlas-wasm.sh at the repository root,
//                           ATLAS_WASM_DIR, default <repo>/target/atlas-wasm/dist)
//   public/wasm/sbmlsim/    sbmlsim-core (node_modules), the engine and math library that simulate a run's compiled
//                           model, and the script of a worker of its pool with the modules it imports, unchanged
//                           (the Explore page; never the compiler)
//
// A module that is missing is listed as missing in the manifest (the page then says the feature is not built) and
// this script prints how to build it; `--strict` makes a missing module an error.
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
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

// the site ships no DuckDB-WASM and no ptmcurve module any more: copies an older build left in public/wasm would reach
// dist/ unlisted
for (const gone of ['duckdb', 'ptmcurve']) rmSync(join(pub, gone), { recursive: true, force: true })

// a worker of sbmlsim-core's pool loads worker.mjs and imports the modules next to it: loader.mjs, which imports
// calls.mjs and stepper.mjs; calls.mjs imports compile.mjs
const sbmlsim = join(web, 'node_modules/sbmlsim-core')
const sbmlsimVersion = JSON.parse(readFileSync(join(sbmlsim, 'package.json'), 'utf8')).version
for (const f of ['runtime/engine.wasm', 'runtime/mathlib.wasm', 'worker.mjs', 'loader.mjs', 'calls.mjs', 'stepper.mjs', 'compile.mjs'])
  put('sbmlsim', `sbmlsim-core ${sbmlsimVersion}`, join(sbmlsim, f), basename(f))

const atlasDir = resolve(process.env.ATLAS_WASM_DIR ?? join(repo, 'target/atlas-wasm/dist'))
let haveAtlas = true
for (const v of ['scalar', 'simd128', 'relaxed']) haveAtlas = put('atlas', `atlas-core ${v}`, join(atlasDir, `atlas-core-${v}.wasm`), `atlas-core-${v}.wasm`) && haveAtlas
if (!haveAtlas) console.warn(`atlas-core wasm not found in ${atlasDir}: run \`bash scripts/build-atlas-wasm.sh\` at the repository root (or set ATLAS_WASM_DIR).`)

mkdirSync(pub, { recursive: true })
writeFileSync(join(pub, 'manifest.json'), JSON.stringify(manifest, null, 1))
console.log(`wasm manifest: ${Object.keys(manifest.modules).length - missing} modules, ${missing} missing -> public/wasm/manifest.json`)
if (strict && missing) process.exit(1)
