// The Explore page's engine: a run's compiled model (runs/<run_id>/engine/, compiled with sbmlsim-core in Node and
// checked against the run's stored trajectories by the gather, atlas/build/engine.py) simulated in the browser, in a
// pool of sbmlsim-core workers. The engine, its math library and the worker's scripts are the site's own
// (public/wasm/sbmlsim/, scripts/copy-assets.mjs): the modules are compiled only after their sha256 matched
// wasm/manifest.json, the model's files only after theirs matched atlas.json. A model parity.json does not pass is
// never run, and the browser never loads sbmlsim-core's compiler.
//
// One pool per page, made at its first use. A run's model is prepared once, with every parameter a knob or an
// experiment sets (toValues of scenario.ts) as varying; each scenario is then one simulatePrepared over the run's
// output grid, with the solver settings parity.json was checked with. It selects knobs.json's species and the rate of
// every reaction (model.json's rx_* selections: SimResult.fluxes, for σ). Results are cached per run by scenarioKey
// (CACHED of them, the least recently used goes first); a failure is not cached and leaves the cache as it was. A
// newer simulation of a run aborts the older one.
import { createPool, type Pool, type PreparedPoolSimulation, type SimulationTable } from 'sbmlsim-core/pool'
import type { Atlas } from '../data/atlas'
import { scenarioKey, toValues, type Scenario } from '../explore/scenario'
import { wasmSimd } from '../platform/caps'
import { site } from '../state.svelte'
import { WasmRefused, wasmBytes, wasmManifest, type Fetcher } from '../wasm/load'
import type { Knobs, ModelHandle, Parity, SimFailure, SimResult, Unavailable } from './types'

/** The engine as parity.json names the one that checked a model. */
export const ENGINE = 'sbmlsim-core 0.106.0'
export const ENGINE_LABEL = 'simulated by the atlas (sbmlsim-core 0.106.0)'
/** The points of a run's output grid from 0 to t_end, to which its measured times are added. */
export const GRID_POINTS = 241
/** The points of the output grid evenly spaced on log time (grid). */
export const LOG_POINTS = 60
/** The results kept per run. */
const CACHED = 32
/** The runs kept prepared in the pool (a pool holds at most 32 prepared requests). */
const OPEN_RUNS = 8
const WORKER = 'sbmlsim/worker.mjs'

/** Settings of sbmlsim-core's simulation/1 request, as it names them (parity.json `settings`). */
type Settings = Record<string, unknown>

/** Where the engine finds the site's modules and how it makes a worker: the page's own unless a test sets others. */
export interface EngineHost {
  /** the folder of wasm/manifest.json, ending in "/" */
  base: string
  fetcher?: Fetcher
  /** a module Web Worker without it (Node: a worker thread) */
  createWorker?: (url: URL) => unknown
  /** the most workers (without: sbmlsim-core's default, the cores but one, at most 8) */
  workers?: number
}

interface Run {
  /** the model's key in the pool */
  key: string
  atlas: Atlas
  pool: Pool
  /** the ids toValues gives, in its order: the values of a plan */
  varying: string[]
  /** knobs.json's species the compiled model has, by sbml_id */
  species: string[]
  /** the reactions whose rates it reports: every rx_* selection of model.json, in its order */
  reactions: string[]
  request: (settings?: Settings) => object
  /** by the JSON of the settings that replace the run's ("": none) */
  plans: Map<string, Promise<PreparedPoolSimulation>>
  cache: Map<string, SimResult>
  current: AbortController | null
  closed: boolean
}

let host: EngineHost = { base: './' }
let pool: Promise<Pool> | null = null
let serial = 0
let opened = new WeakMap<Atlas, Map<string, Promise<ModelHandle | Unavailable>>>()
const runs = new WeakMap<ModelHandle, Run>()
/** the prepared runs, the least recently used first */
const live = new Map<ModelHandle, Run>()

const sentence = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`)
const unavailable = (reason: Unavailable['reason'], text: string): Unavailable => ({ reason, detail: sentence(text) })
const abort = (why: string) => new DOMException(why, 'AbortError')
/** The error of a run the engine closed (OPEN_RUNS others were opened since): not an abort, which a caller takes for its
 *  own, so the Model page (explore/model.ts simulateHeld) opens the model again and simulates it there. */
const closedRun = (runId: string) => new Error(`The model of run ${runId} was closed (${OPEN_RUNS} other runs were opened since): open it again.`)
/** The beginnings of engine.py's reasons when the model was not lifted, or not compiled and simulated (Node.js or
 *  sbmlsim-core missing, or failing); every other reason is about the comparison with the stored trajectories. */
const NOT_COMPILED = /^(the atlas could not lift|sbmlsim-core|Node\.js)/

/** The page's pool of sbmlsim-core workers, made at its first use. */
export function enginePool(): Promise<Pool> {
  if (!pool) {
    const { base, fetcher, createWorker, workers } = host
    pool = (async () => {
      const [engine, mathlib, manifest] = await Promise.all([wasmBytes('sbmlsim/engine.wasm', base, fetcher), wasmBytes('sbmlsim/mathlib.wasm', base, fetcher), wasmManifest(base, fetcher)])
      const script = manifest.modules[WORKER]
      if (!script?.path || script.missing) throw new WasmRefused(`${WORKER} is not built into this site (scripts/copy-assets.mjs lists it as missing).`)
      return createPool({ engine, mathlib, workerUrl: new URL(base + script.path, globalThis.document?.baseURI), createWorker, workers })
    })()
    pool.catch(() => (pool = null))
  }
  return pool
}

/** Closes the pool and forgets every opened run. A page keeps its pool; tests close theirs. */
export function closeEngine(): void {
  const closing = pool
  pool = null
  opened = new WeakMap()
  for (const r of live.values()) r.closed = true
  live.clear()
  void closing?.then((p) => p.close(), () => {})
}

/** Tests in Node: the modules from a folder, workers as worker threads. Closes the pool and forgets every opened run. */
export function useHost(h: EngineHost): void {
  closeEngine()
  host = h
}

/**
 * A run's compiled model, ready to simulate; or why it cannot run here, checked in this order: no wasm fixed-width
 * SIMD in this browser; no engine model in the snapshot; a model parity.json does not pass, or one the gather could
 * not compile (its reason says which); a passing model whose files the snapshot does not list. The same run of the
 * same snapshot gives the same handle. A file whose sha256 differs from atlas.json is the snapshot's IntegrityError,
 * thrown.
 */
export async function openModel(runId: string, atlas: Atlas | null = site.atlas): Promise<ModelHandle | Unavailable> {
  if (!wasmSimd().simd)
    return unavailable('no-simd', `This browser cannot run the model: ${ENGINE} needs WebAssembly fixed-width SIMD (Chrome 91, Firefox 89, Safari 16.4 or newer)`)
  if (!atlas) throw new Error('openModel: the snapshot is not read yet')
  let of = opened.get(atlas)
  if (!of) opened.set(atlas, (of = new Map()))
  let p = of.get(runId)
  if (!p) {
    const mine = (p = open(atlas, runId))
    of.set(runId, mine)
    mine.catch(() => of.get(runId) === mine && of.delete(runId))
  }
  const h = await p
  const r = 'knobs' in h ? runs.get(h) : undefined
  if (r) touch(h as ModelHandle, r)
  return h
}

async function open(atlas: Atlas, runId: string): Promise<ModelHandle | Unavailable> {
  const snap = atlas.snap
  const entry = await atlas.run(runId)
  if (!entry) return unavailable('no-model', `The snapshot has no run ${runId}`)
  if (!entry.engine) return unavailable('no-model', `The snapshot has no engine model of run ${runId} (runs.json lists none)`)
  const file = (name: string) => `${entry.engine}/${name}`
  if (!snap.has(file('knobs.json'))) return unavailable('no-model', `The snapshot lists no ${file('knobs.json')}, so run ${runId} has no model to simulate`)
  if (!snap.has(file('parity.json'))) return unavailable('parity', `The snapshot lists no ${file('parity.json')}, so the model of run ${runId} was never checked against its stored trajectories`)
  const [knobs, parity] = await Promise.all([snap.json<Knobs>(file('knobs.json')), snap.json<Parity>(file('parity.json'))])
  if (parity.reproduces !== true) {
    const reason = parity.reason ?? 'parity.json gives no reason'
    return NOT_COMPILED.test(reason)
      ? unavailable('compile', `This run's model was not compiled for the browser: ${reason}`)
      : unavailable('parity', `The compiled model was not shown to reproduce this run's stored trajectories, so it is not run: ${reason}`)
  }
  if (parity.engine !== ENGINE) return unavailable('parity', `The compiled model was checked with ${parity.engine}, not with ${ENGINE}, which this page runs`)
  for (const name of ['model.wasm', 'model.json'])
    if (!snap.has(file(name))) return unavailable('no-model', `The run's parity.json says its compiled model reproduces it, but the snapshot lists no ${file(name)}`)
  const end = knobs.t_end
  if (end === null) return unavailable('no-model', `${file('knobs.json')} states no end time, so there is no time course to simulate`)

  const [wasm, description] = await Promise.all([snap.bytes(file('model.wasm')), snap.text(file('model.json'))])
  const engine = await enginePool()
  const key = `${runId}#${++serial}`
  await engine.addModel(key, wasm, description)
  const selections = (JSON.parse(description) as { selections: { id: string }[] }).selections.map((s) => s.id)
  const selectable = new Set(selections)
  const species = knobs.species.map((s) => s.sbml_id).filter((id) => selectable.has(id))
  const reactions = [...new Set(selections.filter((id) => id.startsWith('rx_')))]
  const times = grid(end, knobs.measured_times)
  // the request of parity's check (engine.py request()) on the page's grid
  const request = (settings?: Settings) => ({
    contract: 'simulation/1',
    start: 0,
    end,
    output: { times },
    preinit: [],
    changes: [],
    steady_state: null,
    selections: ['time', ...species, ...reactions],
    settings: { ...parity.settings, ...settings },
  })
  const run: Run = { key, atlas, pool: engine, varying: [...toValues({ experiments: [], params: {} }, knobs).keys()], species, reactions, request, plans: new Map(), cache: new Map(), current: null, closed: false }
  try {
    await planOf(run)
  } catch (error) {
    engine.removeModel(key)
    throw error
  }
  const h: ModelHandle = { runId, knobs, parity }
  runs.set(h, run)
  return h
}

/** GRID_POINTS from 0 to t_end, LOG_POINTS evenly spaced on log time (log(1 + t / t₁), t₁ the first positive measured
 *  time, as the page's log x: transport.ts timeMap), and every measured time, ascending; a grid point this close to a
 *  measured time gives way to it. The log points give log x its early times: on the uniform grid alone the first
 *  measured interval is one straight segment there. Output times only: the solver's steps are its own. */
function grid(end: number, measured: number[]): number[] {
  const at = measured.filter((t) => t >= 0 && t <= end)
  const uniform = Array.from({ length: GRID_POINTS }, (_, i) => (end * i) / (GRID_POINTS - 1))
  const unit = at.find((t) => t > 0) ?? end / (GRID_POINTS - 1)
  const span = Math.log1p(end / unit)
  const logs = end > 0 ? Array.from({ length: LOG_POINTS - 1 }, (_, i) => +(unit * Math.expm1((span * (i + 1)) / LOG_POINTS)).toPrecision(12)) : []
  const near = (t: number, of: number[]) => of.some((m) => Math.abs(m - t) <= 1e-9 * end)
  const kept = [...uniform, ...logs.filter((t) => t < end && !near(t, uniform))].filter((t) => !near(t, at))
  return [...new Set([...kept, ...at])].sort((a, b) => a - b)
}

function planOf(r: Run, settings?: Settings): Promise<PreparedPoolSimulation> {
  const k = settings ? JSON.stringify(settings) : ''
  let p = r.plans.get(k)
  if (!p) {
    const mine = (p = r.pool.prepare(r.key, r.request(settings), { varying: r.varying }))
    r.plans.set(k, mine)
    mine.catch(() => r.plans.get(k) === mine && r.plans.delete(k))
  }
  return p
}

/** The run used last; beyond OPEN_RUNS, the least recently used run is closed: its plans, cache and model go. */
function touch(h: ModelHandle, r: Run) {
  live.delete(h)
  live.set(h, r)
  for (const [old, o] of live) {
    if (live.size <= OPEN_RUNS) break
    live.delete(old)
    o.closed = true
    // a simulation of it in flight rejects as closed, not as aborted
    o.current?.abort(closedRun(old.runId))
    o.cache.clear()
    opened.get(o.atlas)?.delete(old.runId)
    void Promise.allSettled([...o.plans.values()].map((p) => p.then((plan) => plan.close()))).then(() => {
      try {
        o.pool.removeModel(o.key)
      } catch {
        // a job of it still runs in a worker: the model stays registered, unused
      }
    })
  }
}

/**
 * The scenario simulated from 0 to t_end on the run's grid: each species of knobs.json by its sbml_id and the rate of
 * each reaction by its id (fluxes), labelled ENGINE_LABEL; or, when the solver does not finish, where it stopped and
 * why. Rejects with an AbortError when
 * `signal` aborts or a newer simulation of the run replaces this one, and with the closed run's error when the run was
 * closed, before or while it simulates.
 */
export function simulate(h: ModelHandle, s: Scenario, signal?: AbortSignal): Promise<SimResult | SimFailure> {
  return run(h, s, signal)
}

/** `simulate` with sbmlsim-core settings in place of some of the run's, on a plan of their own: the tests' hook that
 *  makes the solver fail (maximum_num_steps). Not for the page. */
export function simulateWith(h: ModelHandle, s: Scenario, settings: Settings, signal?: AbortSignal): Promise<SimResult | SimFailure> {
  return run(h, s, signal, settings)
}

async function run(h: ModelHandle, s: Scenario, signal?: AbortSignal, settings?: Settings): Promise<SimResult | SimFailure> {
  const r = runs.get(h)
  if (!r) throw new Error('simulate: not a model of openModel')
  if (r.closed) throw closedRun(h.runId)
  signal?.throwIfAborted()
  touch(h, r)
  r.current?.abort(abort('a newer simulation of this run replaced it'))
  const mine = new AbortController()
  r.current = mine
  const stop = () => mine.abort(signal!.reason)
  signal?.addEventListener('abort', stop, { once: true })
  try {
    const key = settings ? `${JSON.stringify(settings)} ${scenarioKey(s)}` : scenarioKey(s)
    const hit = r.cache.get(key)
    if (hit) {
      r.cache.delete(key)
      r.cache.set(key, hit)
      return hit
    }
    const plan = await planOf(r, settings)
    mine.signal.throwIfAborted()
    const values = toValues(s, h.knobs)
    let table: SimulationTable
    try {
      table = await r.pool.simulatePrepared(plan, r.varying.map((id) => values.get(id)!), { signal: mine.signal })
    } catch (error) {
      if (mine.signal.aborted) throw mine.signal.reason
      return failure(error, h.knobs.time_unit)
    }
    const result = resultOf(table, r.species, r.reactions)
    r.cache.set(key, result)
    if (r.cache.size > CACHED) r.cache.delete(r.cache.keys().next().value!)
    return result
  } finally {
    signal?.removeEventListener('abort', stop)
    if (r.current === mine) r.current = null
  }
}

function failure(error: unknown, unit: string | null): SimFailure {
  const e = error as { detail?: unknown; message?: unknown; time?: unknown } | null
  const why = String(e?.detail ?? e?.message ?? error)
  const stoppedAt = typeof e?.time === 'number' && Number.isFinite(e.time) ? e.time : null
  if (stoppedAt === null) return { stoppedAt, message: sentence(`${ENGINE} could not simulate this scenario: ${why}`) }
  return { stoppedAt, message: sentence(`The solver stopped at t = ${+stoppedAt.toPrecision(3)}${unit ? ` ${unit}` : ''}: ${why}`) }
}

function resultOf(t: SimulationTable, species: string[], reactions: string[]): SimResult {
  const n = t.columns.length
  const column = (i: number) => {
    const out = new Float64Array(t.nRows)
    for (let row = 0; row < t.nRows; row++) out[row] = t.values[row * n + i]
    return out
  }
  const time = t.columns.indexOf('time')
  if (time < 0) throw new Error(`${ENGINE} returned no time column`)
  const byId = (ids: string[]) => {
    const out = new Map<string, Float64Array>()
    for (const id of ids) {
      const i = t.columns.indexOf(id)
      if (i >= 0) out.set(id, column(i))
    }
    return out
  }
  return { times: column(time), series: byId(species), fluxes: byId(reactions), label: ENGINE_LABEL }
}
