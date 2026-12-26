// The words Study, the model switcher and the Model card share (lib/data/words.ts): a number of a distance, a run's
// distance to measured, and a fit's convergence as its run card states it.
import { describe, expect, it } from 'vitest'
import { DISTANCE_WORDS, distanceLine, fitWords, fmtDistance, headerProvenance, runDistance } from '../../src/lib/data/words'
import type { RunDistances, RunEntry } from '../../src/lib/data/types'

const file = { runs: [{ run_id: 'a', total: { rss: 3.14159, n: 12 } }, { run_id: 'b', total: { rss: null, n: 0 } }] } as unknown as RunDistances

describe('a run’s distance to measured, the same on every page', () => {
  it('its value, or why there is none: null is never 0', () => {
    expect(runDistance(file, 'a')).toEqual({ value: '3.14', n: 12 })
    expect(runDistance(file, 'b')).toEqual({ why: 'nothing was compared' })
    expect(runDistance(file, 'c')).toEqual({ why: 'runs/distances.json does not list it' })
    expect(runDistance(null, 'a')).toEqual({ why: 'the snapshot has no runs/distances.json' })
    expect(runDistance(new Error('sha256'), 'a')).toEqual({ why: 'runs/distances.json could not be read' })
    expect(fmtDistance(null)).toBe('none compared')
    expect(fmtDistance(1.5e-5)).toBe('1.50e-5')
  })
})

describe('a fit in words', () => {
  it('states only what the run card states', () => {
    expect(fitWords({ status: 'success', converged: false })).toBe('success')
    expect(fitWords({ converged: true })).toBe('converged')
    expect(fitWords({ converged: false })).toBe('not converged')
    expect(fitWords({ unconverged: true })).toBe('not converged')
    expect(fitWords({ unconverged: false, status: null })).toBe('not flagged unconverged')
    expect(fitWords({ status: null })).toBe('convergence not stated')
    expect(fitWords(null)).toBe('convergence not stated')
  })
})

describe('the Explorer header’s provenance', () => {
  const run = (fit: Record<string, unknown> | undefined, extra: Record<string, unknown> = {}) => ({ run_id: 'r', study_key: 's', card: { fit_status: fit, ...extra } }) as unknown as RunEntry
  it('words the fit as the switcher, the Model card and Study do (fitWords), never from converged alone', () => {
    // a status stated: the status, whatever the flags
    expect(headerProvenance(run({ status: 'success, invented' }))).toEqual(['Fitted by PhosKinTime (version not stated)', 'success, invented', 'registration date not stated'])
    // unconverged false, no converged: not flagged, never "convergence not stated"
    expect(headerProvenance(run({ unconverged: false }))[1]).toBe('not flagged unconverged')
    expect(headerProvenance(run({ unconverged: false }))[1]).toBe(fitWords({ unconverged: false }))
    expect(headerProvenance(run({ converged: true }))[1]).toBe('converged')
    expect(headerProvenance(run(undefined))[1]).toBe('convergence not stated')
  })
  it('names the version and the registration date as the run card states them', () => {
    const r = { ...run({ converged: false }, { registered_utc: '2026-01-01T10:00:00Z' }), producer: { phoskintime_version: '0.7.2' } } as RunEntry
    expect(headerProvenance(r)).toEqual(['Fitted by PhosKinTime 0.7.2', 'not converged', 'registered 2026-01-01'])
  })
})

describe('the distance to measured, one phrase everywhere', () => {
  it('says what it is once, as the spec defines it', () => {
    expect(DISTANCE_WORDS).toBe('distance to measured: Σ (measured − model)² at the measured times of the run’s study, over the points where neither is missing, on the measured scale; computed by the atlas')
  })
  it('a run’s line: its value with the points compared, or why there is none', () => {
    expect(distanceLine(file, 'a')).toBe('distance to measured: 3.14 (12 points)')
    expect(distanceLine(file, 'b')).toBe('distance to measured: none (nothing was compared)')
    expect(distanceLine({ runs: [{ run_id: 'a', total: { rss: 2, n: 1 } }] } as unknown as RunDistances, 'a')).toBe('distance to measured: 2 (1 point)')
  })
  it('three significant digits; a distance of 0 that was computed is 0', () => {
    const d = { runs: [{ run_id: 'a', total: { rss: 97.99483576052181, n: 76 } }, { run_id: 'c', total: { rss: 0.000123456, n: 1 } }, { run_id: 'd', total: { rss: 0, n: 4 } }] } as unknown as RunDistances
    expect(distanceLine(d, 'a')).toBe('distance to measured: 98 (76 points)')
    expect(distanceLine(d, 'c')).toBe('distance to measured: 1.23e-4 (1 point)')
    expect(distanceLine(d, 'd')).toBe('distance to measured: 0 (4 points)')
  })
})
