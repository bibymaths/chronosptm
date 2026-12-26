import { describe, expect, it } from 'vitest'
import { logLine, logTicks, logY, timeTicks } from '../../src/lib/explore/axes'

describe('the curves’ log axes (axes.ts)', () => {
  it('log y: log10 of a positive value; ≤ 0, missing and not finite have no place', () => {
    expect(logY(100)).toBe(2)
    expect(logY(0)).toBeNull()
    expect(logY(-1.64e-10)).toBeNull()
    expect(logY(null)).toBeNull()
    expect(logY(Number.NaN)).toBeNull()
  })

  it('a line on log y keeps its times, gaps where a value is ≤ 0, and counts those (not the missing ones)', () => {
    const r = logLine([{ t: 0, y: 1 }, { t: 1, y: -1.64e-10 }, { t: 2, y: null }, { t: 3, y: 10 }])
    expect(r.pts).toEqual([{ t: 0, y: 0 }, { t: 1, y: null }, { t: 2, y: null }, { t: 3, y: 1 }])
    expect(r.dropped).toBe(1)
    expect(logLine(null)).toEqual({ pts: null, dropped: 0, floor: 0 })
  })

  it('log ticks: decades over two decades or more, else 1, 2 and 5 of each', () => {
    expect(logTicks(-1, 3)).toEqual([-1, 0, 1, 2, 3])
    expect(logTicks(-0.2, 0.6).map((v) => +(10 ** v).toPrecision(3))).toEqual([1, 2])
    expect(logTicks(0, 0)).toEqual([0])
  })

  it('time ticks: t0, middle, t1 on a linear axis; on log x round times, spaced, between t0 and t1', () => {
    expect(timeTicks(0, 240, null, 400)).toEqual([0, 120, 240])
    const ticks = timeTicks(0, 240, 0.5, 400)
    expect(ticks[0]).toBe(0)
    expect(ticks.at(-1)).toBe(240)
    expect(ticks.length).toBeGreaterThan(3)
    for (const t of ticks.slice(1, -1)) expect([1, 2, 5]).toContain(+(t / 10 ** Math.floor(Math.log10(t))).toPrecision(3))
  })
})

describe('log y and the solver’s floor', () => {
  it('values the card marks at the solver’s floor have no point on log y, counted apart from the other values ≤ 0', () => {
    const r = logLine([{ t: 0, y: 1 }, { t: 10, y: 1e-30 }, { t: 20, y: -1e-12 }, { t: 30, y: -2 }], [{ from: 10, to: 20, end: false }])
    expect(r.pts!.map((p) => p.y)).toEqual([0, null, null, null])
    expect(r.floor).toBe(2)
    expect(r.dropped).toBe(1)
  })
})
