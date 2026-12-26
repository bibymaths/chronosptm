// The dose response's fan on a card (src/lib/explore/dosefan.ts): the labels never overlap and keep their order,
// lines that end together share a label, and a line that would stretch the y axis more than 3× runs off the chart
// with its value in words. Invented numbers, modelled on the S5 card of the demo run (100 % plunging toward −20).
import { describe, expect, it } from 'vitest'
import { deltaDomain, fanDomain, fitLabels, flatPad, labelText, leaderOf, offWords, placeLabels, shareLabels, tickWords } from '../../src/lib/explore/dosefan'

describe('the dose fan', () => {
  it('labels: spread apart by at least the gap, in their order, inside the plot; a moved label has a leader', () => {
    const placed = placeLabels([{ y: 50, text: '25 %' }, { y: 52, text: '50 %' }, { y: 53, text: '75 %' }, { y: 120, text: '100 %' }], 10, 140, 13)
    expect(placed.map((p) => p.text)).toEqual(['25 %', '50 %', '75 %', '100 %'])
    for (let i = 1; i < placed.length; i++) expect(placed[i].y - placed[i - 1].y).toBeGreaterThanOrEqual(13 - 1e-9)
    for (const p of placed) {
      expect(p.y).toBeGreaterThanOrEqual(10)
      expect(p.y).toBeLessThanOrEqual(140)
    }
    // one that needs no room keeps its place and has no leader
    expect(placed[3]).toMatchObject({ y: 120, end: 120, leader: false })
    expect(placed.slice(0, 3).some((p) => p.leader)).toBe(true)
    expect(placed.map((p) => p.end)).toEqual([50, 52, 53, 120])
  })

  it('labels: clamped inside the plot from both ends, still apart, in their order', () => {
    const low = placeLabels([{ y: 200, text: 'a' }, { y: 201, text: 'b' }, { y: 199, text: 'c' }], 0, 100, 13)
    expect(low.map((p) => p.text)).toEqual(['c', 'a', 'b'])
    expect(low.map((p) => p.y)).toEqual([74, 87, 100])
    const high = placeLabels([{ y: -40, text: 'a' }, { y: -39, text: 'b' }], 0, 100, 13)
    expect(high.map((p) => p.y)).toEqual([0, 13])
    // no room for the gap: spread evenly over the plot, never on top of each other
    const tight = placeLabels([{ y: 5, text: 'a' }, { y: 5, text: 'b' }, { y: 5, text: 'c' }], 0, 20, 13)
    expect(tight.map((p) => p.y)).toEqual([0, 10, 20])
    expect(placeLabels([], 0, 100, 13)).toEqual([])
  })

  it('lines that end within a pixel of each other share one label: a range when 3 or more doses run on, else a list', () => {
    expect(labelText([25, 50, 75, 100])).toBe('25–100 %')
    expect(labelText([50, 75, 100])).toBe('50–100 %')
    expect(labelText([25, 50])).toBe('25, 50 %')
    expect(labelText([25, 75])).toBe('25, 75 %')
    expect(labelText([100])).toBe('100 %')
    const shared = shareLabels([{ y: 40.2, pct: 50 }, { y: 40, pct: 25 }, { y: 40.9, pct: 75 }, { y: 80, pct: 100 }])
    expect(shared).toEqual([{ y: 40, pcts: [25, 50, 75], text: '25–75 %' }, { y: 80, pcts: [100], text: '100 %' }])
    // within a pixel of the one before, by turns
    expect(shareLabels([{ y: 10, pct: 25 }, { y: 12, pct: 50 }]).map((s) => s.text)).toEqual(['25 %', '50 %'])
  })

  it('a column too short for every label a line apart: the two nearest share one, until it holds them', () => {
    const groups = shareLabels([{ y: 10, pct: 25 }, { y: 12, pct: 50 }, { y: 30, pct: 75 }, { y: 50, pct: 100 }])
    expect(fitLabels(groups, 0, 60, 14)).toEqual(groups)
    const fit = fitLabels(groups, 0, 30, 14)
    expect(fit.map((g) => g.text)).toEqual(['25, 50 %', '75 %', '100 %'])
    expect(fit[0]).toMatchObject({ y: 11, pcts: [25, 50] })
    expect(fitLabels(groups, 0, 10, 14).map((g) => g.text)).toEqual(['25–100 %'])
    // the labels it gives fit a line apart
    const placed = placeLabels(fit.map((g) => ({ y: g.y, text: g.text })), 0, 30, 14)
    for (let i = 1; i < placed.length; i++) expect(placed[i].y - placed[i - 1].y).toBeGreaterThanOrEqual(14)
  })

  it('the y axis takes measured, as fitted and your change, and a dose line unless it makes the span more than 3× wider', () => {
    // the S5 card: measured and the model lines between −1.4 and 1.9; the 100 % line plunges to −20.3 by 10 min
    const base = [0, 1.1, 1.9, 1.5, 0.6, 0.2, -1.4, -1.2]
    const times = [0, 5, 10, 120, 240]
    const doses = [
      [0, -0.2, -0.4, -0.5, -0.5],
      [0, -0.5, -0.9, -1.1, -1.2],
      [0, -0.9, -1.6, -2.1, -2.3],
      [0, -12.1, -20.3, null, null],
    ]
    const d = fanDomain(base, doses)
    expect(d.off).toEqual([false, false, false, true])
    expect(d.lo).toBe(-2.3)
    expect(d.hi).toBe(1.9)
    // its label says where it goes, in words, with the card's time unit
    expect(offWords(100, times, doses[3], d, 'min')).toEqual({ dir: 'down', text: '100 % ↓ to −20.3 by 10 min', t: 10, exit: expect.closeTo(5 * (2.3 / 12.1), 9) })
    // going up, and at the end of the run
    const up = fanDomain([0, 1], [[0, 2, 9.25]])
    expect(up.off).toEqual([true])
    expect(offWords(75, [0, 120, 240], [0, 2, 9.25], up, 'min').text).toBe('75 % ↑ to 9.25 by 240 min')
    // within 3× it is taken
    expect(fanDomain([0, 1], [[0, -2]]).off).toEqual([false])
    // nothing else to go by: every dose line is taken
    expect(fanDomain([], [[0, -20]])).toEqual({ lo: -20, hi: 0, off: [false] })
  })

  it('the 3× rule on both scales: the S5 plunge runs off on log2 fold change, and is taken on fold change', () => {
    // the S5 card as fold changes over t = 0: as fitted and measured between 0.38 and 3.7; the 100 % dose falls to 8e-7
    // of its baseline. On fold change that is a line to near 0, inside 3× the span; on log2 fold change, to −20.3.
    const base = [1, 2.1, 3.7, 2.8, 1.5, 1.15, 0.38, 0.44]
    const doses = [[1, 0.87, 0.76, 0.7, 0.7], [1, 0.7, 0.54, 0.47, 0.44], [1, 0.54, 0.33, 0.23, 0.2], [1, 2.3e-4, 7.9e-7, null, null]]
    const log2 = (ys: (number | null)[]) => ys.map((y) => (y === null ? null : Math.log2(y)))
    const fc = fanDomain(base, doses)
    expect(fc.off).toEqual([false, false, false, false])
    expect(fc.lo).toBe(7.9e-7)
    const lg = fanDomain(log2(base) as number[], doses.map(log2))
    expect(lg.off).toEqual([false, false, false, true])
    expect(offWords(100, [0, 5, 10, 120, 240], log2(doses[3]), lg, 'min').text).toBe('100 % ↓ to −20.3 by 10 min')
  })

  it('Δ: the axis is the dose lines’ own (from the 25 % line), each next line taken unless it makes that span more than 3× wider', () => {
    // a response that grows with the dose: every line is taken, whatever the card's size (raw amounts, a large fold change)
    const linear = [[0, -0.25, -0.5], [0, -0.5, -1], [0, -0.75, -1.5], [0, -1, -2]]
    expect(deltaDomain(linear, false)).toEqual({ lo: -2, hi: 0, off: [false, false, false, false] })
    for (const k of [1e-4, 1000]) {
      const d = deltaDomain(linear.map((l) => l.map((v) => v * k)), false)
      expect(d.off, String(k)).toEqual([false, false, false, false])
      expect(d.lo).toBeCloseTo(-2 * k, 12)
    }
    // the S5 plunge on log2 fold change: the 100 % line runs off, the others are taken
    const plunge = [[0, -0.2, -0.4], [0, -0.5, -0.9], [0, -0.9, -1.6], [0, -12.1, -20.3]]
    expect(deltaDomain(plunge, false)).toEqual({ lo: -1.6, hi: 0, off: [false, false, false, true] })
    // a 25 % line without a value: the first line that has one sets the span
    expect(deltaDomain([[null, null], [0, -1], [0, -2]], false)).toEqual({ lo: -2, hi: 0, off: [false, false, false] })
    // no dose moves the curve beyond the engine's tolerance: the zero line's own axis while every line fits in it …
    expect(flatPad(0)).toBe(1)
    expect(deltaDomain([[0, 2e-7], [0, -1e-7]], true)).toEqual({ lo: 0, hi: 0, off: [false, false] })
    // … and never a line clipped without words: one that would leave it widens the axis
    expect(deltaDomain([[0, 500], [0, -20]], true)).toEqual({ lo: -20, hi: 500, off: [false, false] })
  })

  it('Δ: the rule compounds, each dose line weighed against the span of the lines drawn before it (25 % first)', () => {
    // each line under 3× the span of the lines before it: all are taken, though the last is 20× the 25 % line's span
    expect(deltaDomain([[0, -1], [0, -2.5], [0, -7], [0, -20]], false)).toEqual({ lo: -20, hi: 0, off: [false, false, false, false] })
    // a line that alone would widen that span more than 3× runs to the edge; the next is weighed against the lines drawn
    expect(deltaDomain([[0, -1], [0, -2], [0, -6.1], [0, -5]], false)).toEqual({ lo: -5, hi: 0, off: [false, false, true, false] })
  })

  it('a leader joins its label to its line’s last point inside the plot, also for a line that ends before the run', () => {
    // the plot's right edge at x 300; a line whose last value is at x 120: the leader starts there, at its height, never
    // at the plot's edge at a height the line does not reach
    expect(leaderOf({ x: 120, y: 80 }, 50, 300, false)).toEqual({ x1: 122, y1: 80, x2: 303, y2: 50 })
    // at the label's own height too: a line that stops short is still joined to its label
    expect(leaderOf({ x: 120, y: 50 }, 50, 300, false)).toEqual({ x1: 122, y1: 50, x2: 303, y2: 50 })
    // a line that runs to the edge with its label at its end: none; moved or shared: a short one from its end
    expect(leaderOf({ x: 300, y: 50 }, 50.3, 300, false)).toBeNull()
    expect(leaderOf({ x: 300, y: 50 }, 62, 300, false)).toEqual({ x1: 302, y1: 50, x2: 303, y2: 62 })
    expect(leaderOf({ x: 300, y: 50 }, 50, 300, true)).toEqual({ x1: 302, y1: 50, x2: 303, y2: 50 })
  })
})

describe('a y tick', () => {
  it('is written with the minus sign the words beside the chart use, its exponent’s too', () => {
    expect([tickWords(-2.5), tickWords(0), tickWords(-12000), tickWords(2e-4)]).toEqual(['−2.5', '0', '−1.2e+4', '2.0e−4'])
  })
})
