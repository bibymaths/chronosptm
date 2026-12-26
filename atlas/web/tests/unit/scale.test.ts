// The Explorer's one scale (src/lib/explore/scale.ts): fold change by default, log2 fold change as an option. Model
// output and measured data are positive in general, so a fold change is drawn as it is; a log2 fold change is drawn as
// 2^value on fold change; on log2 fold change a fold change has a log2 only above 0 and above the solver's tolerance.
// INVENTED numbers throughout.
import { describe, expect, it } from 'vitest'
import { AT_FLOOR, DEFAULT_SCALE, kindOf, measuredLabel, NO_LOG2, NOT_FINITE, SCALES, SCALE_NAME, toView } from '../../src/lib/explore/scale'

describe('the scale', () => {
  it('fold change is the default and every line is positive', () => {
    expect(DEFAULT_SCALE).toBe('fc')
    expect(SCALES.map(([v, words]) => [v, words])).toEqual([['fc', 'Fold change'], ['log2', 'log2 fold change']])
    expect(SCALE_NAME).toEqual({ fc: 'fold change', log2: 'log2 fold change' })
    // a fold change is drawn as it is; a log2 fold change as 2^value: positive either way
    for (const v of [0.25, 1, 4, 1e-12]) expect(toView(v, 'fc', 'fc', 1e-8)).toEqual({ v })
    for (const v of [-2, 0, 2, -40]) {
      const got = toView(v, 'log2fc', 'fc', null)
      expect(got.v).toBe(2 ** v)
      expect(got.v!).toBeGreaterThan(0)
    }
    // null stays null (missing, never zero); a value that is not finite has none, and says why
    expect(toView(null, 'fc', 'fc', 1e-8)).toEqual({ v: null })
    expect(toView(null, 'log2fc', 'log2', null)).toEqual({ v: null })
    expect(toView(Number.NaN, 'fc', 'fc', null)).toEqual({ v: null, why: NOT_FINITE })
    expect(toView(Infinity, 'log2fc', 'fc', null)).toEqual({ v: null, why: NOT_FINITE })
  })

  it('measured log2 values are drawn as 2^value on fold change and named so', () => {
    expect(toView(1, 'log2fc', 'fc', null)).toEqual({ v: 2 })
    expect(toView(-1, 'log2fc', 'fc', null)).toEqual({ v: 0.5 })
    // on log2 fold change they are drawn as they are
    expect(toView(-1, 'log2fc', 'log2', null)).toEqual({ v: -1 })
    // and named so in words: what was computed, and by whom
    expect(measuredLabel('log2fc', 'fc')).toBe('measured, as fold change from its log2 values (computed by the atlas)')
    expect(measuredLabel('log2fc', 'log2')).toBe('measured')
    expect(measuredLabel('fc', 'fc')).toBe('measured')
    expect(measuredLabel('fc', 'log2')).toBe('measured, as log2 of its fold change values (computed by the atlas)')
    expect(measuredLabel(null, 'log2')).toBe('measured')
    // the value types and units the atlas knows as a fold change or its log2 (as compute/residuals.ts compares them)
    expect(['log2_fc', 'log2 FC', 'log2 fold change', 'log2-fold-change'].map(kindOf)).toEqual(['log2fc', 'log2fc', 'log2fc', 'log2fc'])
    expect(['fc', 'fold change', 'Fold_Change', 'fold change over t = 0'].map(kindOf)).toEqual(['fc', 'fc', 'fc', 'fc'])
    expect(['invented unit', null, '', 'intensity'].map(kindOf)).toEqual([null, null, null, null])
  })

  it('on log2 a value at or below atol is a gap with its note, on fold change it is drawn', () => {
    expect(toView(5e-9, 'fc', 'log2', 1e-8)).toEqual({ v: null, why: AT_FLOOR })
    expect(toView(1e-8, 'fc', 'log2', 1e-8)).toEqual({ v: null, why: AT_FLOOR })
    expect(toView(5e-9, 'fc', 'fc', 1e-8)).toEqual({ v: 5e-9 })
    // just above it: its log2
    expect(toView(2e-8, 'fc', 'log2', 1e-8)).toEqual({ v: Math.log2(2e-8) })
    expect(toView(8, 'fc', 'log2', 1e-8)).toEqual({ v: 3 })
    // the solver's noise below 0 is the solver's noise too, not a value ≤ 0
    expect(toView(-1e-12, 'fc', 'log2', 1e-8)).toEqual({ v: null, why: AT_FLOOR })
    expect(AT_FLOOR).toBe("is at or below the solver's tolerance, so it has no log2")
  })

  it('a measured value ≤ 0 has no log2 and is counted', () => {
    // a measured value is not the solver's: no tolerance (null), only ≤ 0 has no log2
    expect(toView(0, 'fc', 'log2', null)).toEqual({ v: null, why: NO_LOG2 })
    expect(toView(-0.5, 'fc', 'log2', null)).toEqual({ v: null, why: NO_LOG2 })
    expect(toView(1e-12, 'fc', 'log2', null)).toEqual({ v: Math.log2(1e-12) })
    expect(NO_LOG2).toBe('is ≤ 0, so it has no log2')
    // on fold change it is drawn as it is
    expect(toView(0, 'fc', 'fc', null)).toEqual({ v: 0 })
  })
})
