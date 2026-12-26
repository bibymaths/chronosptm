// What the Model page reads of a run, once: its entry and its study's runs, its compiled model (openModel) or why it
// cannot run here, its knobs.json and parity.json (read from the snapshot when the model does not run, so the band
// and the stored curves can still be drawn), its stored trajectories, its study's measured values and the baselines
// they are compared over. And a held model's simulation that survives the engine closing it.
import { baselinesOf, type Baselines } from '../compute/residuals'
import { P, type Atlas } from '../data/atlas'
import { IntegrityError } from '../data/snapshot'
import type { Entity, Measurement, RunEntry, Trajectory } from '../data/types'
import { ENGINE, openModel, simulate } from '../engine/engine'
import { WasmRefused } from '../wasm/load'
import type { Knobs, ModelHandle, Parity, SimFailure, SimResult, Unavailable } from '../engine/types'
import type { Scenario } from './scenario'

export interface ModelData {
  run: RunEntry
  /** the runs of the run's study, in runs.json's order (the run among them) */
  siblings: RunEntry[]
  opened: ModelHandle | Unavailable
  knobs: Knobs | null
  parity: Parity | null
  /** the run's rows of runs/trajectories.parquet */
  stored: Trajectory[]
  /** the run's study's rows of export/measurements.parquet */
  measured: Measurement[]
  entities: Entity[]
  /** the baselines the run and its study state (baselinesOf), as the distances compare over them */
  baselines: Baselines
}

export const isHandle = (h: ModelHandle | Unavailable): h is ModelHandle => 'knobs' in h
export const isResult = (r: SimResult | SimFailure): r is SimResult => 'times' in r
export const isAbort = (e: unknown) => (e as { name?: unknown } | null)?.name === 'AbortError'

/** A run of the snapshot and what the page draws of it; null when the snapshot has no such run. */
export async function loadModel(atlas: Atlas, runId: string): Promise<ModelData | null> {
  const runs = (await atlas.runs()).runs
  const run = runs.find((r) => r.run_id === runId)
  if (!run) return null
  const [opened, stored, measured, entities, study] = await Promise.all([
    openSafely(runId, atlas),
    atlas.snap.has(P.trajectories) ? atlas.trajectoriesOfRun(runId) : Promise.resolve([]),
    atlas.snap.has(P.measurements) ? atlas.measurementsOfStudy(run.study_key) : Promise.resolve([]),
    atlas.snap.has(P.entities) ? atlas.entities() : Promise.resolve([]),
    atlas.snap.has(P.studies) ? atlas.study(run.study_key) : Promise.resolve(undefined),
  ])
  let knobs: Knobs | null = null
  let parity: Parity | null = null
  if (isHandle(opened)) ({ knobs, parity } = opened)
  else if (run.engine) {
    const file = (name: string) => `${run.engine}/${name}`
    ;[knobs, parity] = await Promise.all([
      atlas.snap.has(file('knobs.json')) ? atlas.snap.json<Knobs>(file('knobs.json')) : null,
      atlas.snap.has(file('parity.json')) ? atlas.snap.json<Parity>(file('parity.json')) : null,
    ])
  }
  const baselines = baselinesOf(run, study?.baseline_time ?? null)
  return { run, siblings: runs.filter((r) => r.study_key === run.study_key), opened, knobs, parity, stored, measured, entities, baselines }
}

/** Why the engine stopped, as one sentence: it did not start (its worker, or the model in it), or it stopped later. */
export function engineDown(e: unknown, stage: 'start' | 'run'): Unavailable {
  const why = String((e as { message?: unknown } | null)?.message ?? e).trim().replace(/[.!?]+$/, '') || 'no reason was given'
  return {
    reason: 'engine',
    detail: stage === 'start' ? `This browser could not start the model's engine (${ENGINE}), so it is not run: ${why}.` : `The model's engine (${ENGINE}) stopped in this browser, so it is no longer run: ${why}.`,
  }
}

/**
 * openModel, with a failure of the engine itself (a worker that does not start: a browser with wasm SIMD but no module
 * workers, such as Firefox before 114; a model the pool does not take) as a model that does not run here, so the page
 * keeps its stored curves and says why. A refused file (IntegrityError of the snapshot, WasmRefused of the site's own
 * modules) is not the browser's limit: it is thrown, loud. (In Chromium and Firefox a worker that fails rejects at
 * once; work dispatched to a worker that never answers is bounded by the pool's 30-second deadline.)
 */
export async function openSafely(runId: string, atlas: Atlas, open: (runId: string, atlas: Atlas) => Promise<ModelHandle | Unavailable> = openModel): Promise<ModelHandle | Unavailable> {
  try {
    return await open(runId, atlas)
  } catch (e) {
    if (e instanceof IntegrityError || e instanceof WasmRefused) throw e
    return engineDown(e, 'start')
  }
}

export interface EngineCalls {
  simulate: (h: ModelHandle, s: Scenario, signal?: AbortSignal) => Promise<SimResult | SimFailure>
  openModel: (runId: string) => Promise<ModelHandle | Unavailable>
}

/**
 * `simulate` on a held model. The engine closes a model that 8 other runs pushed out (engine.ts), and simulating it
 * then throws: the model is opened again once, held, and the simulation tried again. A second failure, or a model that
 * no longer opens, throws its reason; an abort is thrown as it is.
 */
export async function simulateHeld(held: { handle: ModelHandle }, s: Scenario, signal?: AbortSignal, calls: EngineCalls = { simulate, openModel: (id) => openModel(id) }): Promise<SimResult | SimFailure> {
  try {
    return await calls.simulate(held.handle, s, signal)
  } catch (e) {
    if (isAbort(e) || signal?.aborted) throw e
    const again = await calls.openModel(held.handle.runId)
    if (!isHandle(again)) throw new Error(again.detail, { cause: e })
    held.handle = again
    return await calls.simulate(again, s, signal)
  }
}
