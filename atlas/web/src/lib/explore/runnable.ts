// Whether a run's model runs in the Explorer (Study's primary "Explore the model") or only its stored curves are drawn
// there, and why, in words. It runs where the snapshot holds its engine's files and the atlas's compiled model
// reproduced the run's stored trajectories (engine/parity.json); a browser that cannot run the engine is the Explorer's
// own to say. Pure.
import type { RunEntry } from '../data/types'
import type { Parity } from '../engine/types'

/** The engine's files the Explorer needs to run a model (atlas/FORMAT.md, runs/<run_id>/engine/). */
export const ENGINE_FILES = ['model.wasm', 'model.json', 'knobs.json', 'parity.json'] as const

const list = (xs: string[]) => (xs.length < 2 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`)

/** `has`: whether the snapshot lists a path; `parity`: the run's engine/parity.json, null where it was not read (none,
 *  or no engine), an Error where it could not be read. */
export function exploreChoice(run: Pick<RunEntry, 'engine'>, has: (path: string) => boolean, parity: Parity | null | Error): { runs: true } | { runs: false; why: string } {
  if (!run.engine) return { runs: false, why: 'the atlas cannot run this model (runs.json gives it no engine)' }
  const missing = ENGINE_FILES.filter((f) => !has(`${run.engine}/${f}`))
  if (missing.length) return { runs: false, why: `the snapshot does not hold its engine’s ${list(missing)}` }
  if (parity instanceof Error) return { runs: false, why: `its engine/parity.json could not be read: ${parity.message}` }
  if (parity?.reproduces !== true) {
    const reason = (parity?.reason ?? 'parity.json gives no reason').trim().replace(/[.!?]+$/, '')
    return { runs: false, why: `the atlas’s compiled model did not reproduce the run’s stored trajectories (engine/parity.json): ${reason}` }
  }
  return { runs: true }
}
