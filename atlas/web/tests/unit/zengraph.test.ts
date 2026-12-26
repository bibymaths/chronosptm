// Zen mode's document (src/lib/zen/graph.ts) where the measured values have more than one condition. Every name and
// value is INVENTED.
import { describe, expect, it } from 'vitest'
import { replicateMeans } from '../../src/lib/zen/graph'

describe('the measured values of two conditions are never mixed (replicateMeans)', () => {
  // conditions A and B share replicate r1 and the time 30
  const points = [
    { t: 0, y: 1, replicate: 'r1', condition: 'A' }, { t: 30, y: 2, replicate: 'r1', condition: 'A' }, { t: 30, y: 4, replicate: 'r2', condition: 'A' },
    { t: 0, y: 10, replicate: 'r1', condition: 'B' }, { t: 30, y: 20, replicate: 'r1', condition: 'B' },
  ]

  it("the dashed ring is one condition's mean ± SD of its replicates, the first the card has; the label names it and the others", () => {
    const m = replicateMeans(points, 'measured')
    expect(m).toMatchObject({ t: [0, 30], y: [1, 3], sd: [null, Math.SQRT2], n: [1, 2] })
    expect(m.label).toBe('measured, condition A (Zen draws one condition a node: also measured, condition B), mean ± SD of its replicates at each time (computed by the atlas)')
    // the card's order: B first, B drawn
    expect(replicateMeans([...points.slice(3), ...points.slice(0, 3)], 'measured')).toMatchObject({ t: [0, 30], y: [10, 20], sd: [null, null], n: [1, 1] })
  })

  it('the words of the cards, where the atlas put the values on fold change, are said once; no SD, no mean in the words', () => {
    expect(replicateMeans(points, 'measured, as fold change from its log2 values (computed by the atlas)').label)
      .toBe('measured, as fold change from its log2 values, condition A (Zen draws one condition a node: also measured, condition B), and the mean ± SD of its replicates at each time (both computed by the atlas)')
    const one = points.filter((p) => p.replicate === 'r1')
    expect(replicateMeans(one, 'measured').label).toBe('measured, condition A (Zen draws one condition a node: also measured, condition B)')
    expect(replicateMeans(one, 'measured, as fold change from its log2 values (computed by the atlas)').label)
      .toBe('measured, as fold change from its log2 values, condition A (Zen draws one condition a node: also measured, condition B) (computed by the atlas)')
  })

  it('values with no condition stated are a condition of their own, named so; three conditions are listed', () => {
    const m = replicateMeans([{ t: 0, y: 1, replicate: null, condition: null }, { t: 0, y: 5, replicate: null, condition: 'B' }, { t: 0, y: 7, replicate: null, condition: 'C' }], 'measured')
    expect(m).toMatchObject({ t: [0], y: [1] })
    expect(m.label).toBe('measured, with no condition stated (Zen draws one condition a node: also measured, condition B and condition C)')
  })

  it('one condition (or none stated) is not named: the mean ± SD of its replicates, as before', () => {
    const a = points.filter((p) => p.condition === 'A')
    expect(replicateMeans(a, 'measured').label).toBe('measured, mean ± SD of the replicates at each time (computed by the atlas)')
    expect(replicateMeans(a.map((p) => ({ ...p, condition: null })), 'measured')).toEqual(replicateMeans(a, 'measured'))
  })
})
