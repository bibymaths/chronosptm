// The words Study, the model switcher and the Model card share (lib/data/words.ts): a number of a distance, a run's
// distance to measured, and a fit's convergence as its run card states it.
import { describe, expect, it } from 'vitest'
import { fitWords, fmtDistance, runDistance } from '../../src/lib/data/words'
import type { RunDistances } from '../../src/lib/data/types'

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
