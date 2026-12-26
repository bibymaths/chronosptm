// Words that Home's Study page, the Explorer's header, model switcher and Model card say alike, so that one thing is
// never worded two ways: a number of a distance, a run's distance to measured (runs/distances.json, computed by the
// atlas; null is missing, never 0) and a fit's convergence as its run card states it. Pure, types only: it pulls nothing
// of atlas-core into a chunk.
import type { RunDistances, RunEntry } from './types'

/** A distance, or one of its numbers: 3 significant digits (an exponent below 1e-3); "none compared" where there is
 *  none (null, never 0). */
export function fmtDistance(v: number | null): string {
  if (v === null) return 'none compared'
  return v !== 0 && Math.abs(v) < 1e-3 ? v.toExponential(2) : String(+v.toPrecision(3))
}

/** A run's distance to measured in runs/distances.json: its value in words with the points compared, or why there is
 *  none. `file`: null where the snapshot has none, an Error where it was refused or not read. */
export function runDistance(file: RunDistances | null | undefined | Error, runId: string): { value: string; n: number } | { why: string } {
  if (file instanceof Error) return { why: 'runs/distances.json could not be read' }
  if (!file) return { why: 'the snapshot has no runs/distances.json' }
  const total = file.runs.find((r) => r.run_id === runId)?.total
  if (!total) return { why: 'runs/distances.json does not list it' }
  const rss = total.rss
  return typeof rss === 'number' && Number.isFinite(rss) ? { value: fmtDistance(rss), n: total.n } : { why: 'nothing was compared' }
}

/** A run card's fit_status in words: its status where it states one, else what its flags state (`unconverged: false`
 *  alone says only that the fit is not flagged). */
export function fitWords(fit: { status?: unknown; converged?: unknown; unconverged?: unknown } | null | undefined): string {
  if (typeof fit?.status === 'string') return fit.status
  if (fit?.converged === true) return 'converged'
  if (fit?.converged === false || fit?.unconverged === true) return 'not converged'
  return fit?.unconverged === false ? 'not flagged unconverged' : 'convergence not stated'
}

/** The Explorer header's provenance line of a run, its parts in order: who fitted it, its fit (fitWords, as the model
 *  switcher, the Model card and Study say it), when it was registered. */
export function headerProvenance(run: Pick<RunEntry, 'card' | 'producer'>): string[] {
  const card = run.card ?? {}
  const v = run.producer?.phoskintime_version ?? card.producer?.phoskintime_version
  const version = typeof v === 'string' && v !== '' ? v : null
  const registered = typeof card.registered_utc === 'string' && card.registered_utc !== '' ? card.registered_utc.slice(0, 10) : null
  return [`Fitted by PhosKinTime ${version ?? '(version not stated)'}`, fitWords(card.fit_status), registered ? `registered ${registered}` : 'registration date not stated']
}
