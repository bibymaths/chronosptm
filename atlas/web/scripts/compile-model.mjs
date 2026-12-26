// Compile a run's lifted SBML for the browser, and simulate it once for the gather's parity check (atlas/build/engine.py).
//
//   node scripts/compile-model.mjs <lifted.xml> <outdir> [<request.json> | -]
//
// Writes <outdir>/model.wasm and <outdir>/model.json (the compiled model and its description, sbmlsim-core's compiler).
// With a request (a file, or - for stdin) it then simulates the model and prints {compiler, columns, rows}: one row per
// requested time, from t = 0. A request is {times, settings, preinit, selections}: the output times, sbmlsim-core's
// solver settings (required; the gather passes the run's own tolerances), [id, value] pairs set before the start, and
// the ids to report (null: every one the model has; an id the model does not have is left out of the columns).
//
// Errors are one line on stderr, with no path: exit 2 for the usage, 3 when sbmlsim-core is not installed (or not the
// version the atlas pins), 1 when the model cannot be read, compiled or simulated.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, join } from 'node:path'

const PINNED = '0.106.0'

function fail(code, message) {
  process.stderr.write(`compile-model: ${String(message).split('\n')[0]}\n`)
  process.exit(code)
}

const [lifted, outdir, requestFile] = process.argv.slice(2)
if (!lifted || !outdir || process.argv.length > 5) fail(2, 'usage: compile-model.mjs <lifted.xml> <outdir> [<request.json> | -]')

const require = createRequire(import.meta.url)
let dir
try {
  dir = require.resolve('sbmlsim-core/package.json').replace(/package\.json$/, '')
} catch {
  fail(3, 'sbmlsim-core is not installed: run npm ci in atlas/web')
}
const version = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version
if (version !== PINNED) fail(3, `sbmlsim-core ${version} is installed, the atlas pins ${PINNED}: run npm ci in atlas/web`)
const { createCompiler } = await import(require.resolve('sbmlsim-core/compile'))
const { createRuntime } = await import(require.resolve('sbmlsim-core'))
const wasmOf = (name) => readFileSync(require.resolve(`sbmlsim-core/runtime/${name}.wasm`))

let sbml
try {
  sbml = readFileSync(lifted, 'utf8')
} catch (error) {
  fail(1, `cannot read ${basename(lifted)} (${error.code ?? 'error'})`)
}
let compiled
try {
  const compiler = await createCompiler({ compiler: wasmOf('compiler') })
  compiled = compiler.compile(sbml)
} catch (error) {
  fail(1, `sbmlsim-core ${version} cannot compile ${basename(lifted)}: ${error.message}`)
}
const { wasm, description } = compiled
mkdirSync(outdir, { recursive: true })
writeFileSync(join(outdir, 'model.wasm'), wasm)
writeFileSync(join(outdir, 'model.json'), JSON.stringify(description) + '\n')

if (requestFile !== undefined) {
  let request
  try {
    request = JSON.parse(readFileSync(requestFile === '-' ? 0 : requestFile, 'utf8'))
  } catch (error) {
    fail(1, `the simulation request is not JSON (${error.name})`)
  }
  const times = request.times ?? []
  if (!Array.isArray(times) || times.length === 0) fail(1, 'the simulation request has no times')
  // an id the model does not have is left out of the columns: the gather's parity names that series, and compares the
  // others
  const ids = new Set(description.selections.map((s) => s.id))
  const selections = ['time', ...(request.selections ?? [...ids]).filter((id) => id !== 'time' && ids.has(id))]
  try {
    const runtime = await createRuntime({ engine: wasmOf('engine'), mathlib: wasmOf('mathlib') })
    const model = await runtime.instantiate(wasm, description)
    const result = model.simulate({
      contract: 'simulation/1',
      start: 0,
      end: Math.max(...times),
      output: { times },
      preinit: request.preinit ?? [],
      changes: [],
      steady_state: null,
      selections,
      settings: request.settings,
    })
    const n = result.columns.length
    const rows = []
    for (let i = 0; i < result.nRows; i++) rows.push(Array.from(result.values.subarray(i * n, (i + 1) * n)))
    process.stdout.write(JSON.stringify({ compiler: description.compiler, columns: result.columns, rows }) + '\n')
  } catch (error) {
    fail(1, `sbmlsim-core ${version} cannot simulate ${basename(lifted)}: ${error.message}`)
  }
}
