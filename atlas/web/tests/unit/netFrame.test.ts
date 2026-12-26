// The network band's frame (src/lib/explore/netFrame.ts) and edge evidence (src/lib/explore/evidence.ts), in node: the
// attributes a time t gives (levels, playhead, halos, ▲ or ▼, dimming), the writer that only sets attributes, the hover
// card's rows, and the evidence rows of an edge. INVENTED names and values throughout.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Atlas as AtlasClass, type Atlas } from '../../src/lib/data/atlas'
import { Snapshot } from '../../src/lib/data/snapshot'
import type { Edge as NetEdge } from '../../src/lib/data/types'
import type { Knobs, Parity, SimResult } from '../../src/lib/engine/types'
import { scaledCurves } from '../../src/lib/explore/cards'
import type { ViewScale } from '../../src/lib/explore/scale'
import { buildGraph, cascadeLayout, sbgnLayout, type Graph, type Layout } from '../../src/lib/explore/graph'
import {
  applyFrame, cardStyle, DIM, EDGE_DIM, edgeId, frameAttrs, levelBar, nearest, isMeasuredRow, nodeCard, nodeId, nodeRowsThatFit, rowsThatFit, SPARK_SCALE, sparkArea, sparkPath, tickXs, tickY,
  type Frame, type FrameOptions,
} from '../../src/lib/explore/netFrame'
import { entityIds, evidenceLookup, evidenceOf, indexEvidence } from '../../src/lib/explore/evidence'
import { SNAPSHOT, folderFetcher, haveSnapshot } from './helpers'

const none = { ck: null, inh: null, ton: null, toff: null, pulse_toff: null, pulse_tau: null }
/** One kinase, two sites of P1 (one with no species), a TF T1 that represses P1. */
const KNOBS: Knobs = {
  parameters: [],
  kinases: [{ id: 'K1', label: 'kinase one', ...none }],
  genes: [{ id: 'P1', label: null, A: null }, { id: 'T1', label: null, A: null }],
  sites: [{ id: 'P1_S_5', gene: 'P1', label: 'S_5' }, { id: 'P1_T_9', gene: 'P1', label: 'T_9' }],
  edges: [
    { kind: 'kinase-site', from: 'K1', to: 'P1_S_5', param: 'w_K1_S5', value: 0.9 },
    { kind: 'kinase-site', from: 'K1', to: 'P1_T_9', param: 'w_K1_T9', value: 1.2 },
    { kind: 'tf-gene', from: 'T1', to: 'P1', param: 'w_T1_P1', value: -0.5 },
  ],
  species: [
    { sbml_id: 'Kt_K1', kind: 'kinase', entity_id: null },
    { sbml_id: 'X_P1_S_5', kind: 'site', entity_id: 'P1-S-5-phospho' },
    { sbml_id: 'TFD_T1', kind: 'tf', entity_id: 'T1' },
    { sbml_id: 'R_P1', kind: 'mrna', entity_id: 'P1' },
    { sbml_id: 'R_T1', kind: 'mrna', entity_id: null },
    { sbml_id: 'Ptotal_P1', kind: 'protein', entity_id: 'P1' },
    { sbml_id: 'Ptotal_T1', kind: 'protein', entity_id: null },
  ],
  omitted: [], reaction_pairs: [], unpaired: [], t_end: 30, measured_times: [0, 10, 30], time_unit: 'min',
  solver: { atol: 1e-8, rtol: 1e-8, max_steps: null, from: {} },
}
const TOL = { atol: 1e-8, rtol: 1e-8, factor: 100 }
const TIMES = [0, 10, 20, 30]

function result(series: Record<string, number[]>, times = TIMES): SimResult {
  return { times: Float64Array.from(times), series: new Map(Object.entries(series).map(([k, v]) => [k, Float64Array.from(v)])), label: 'simulated by the atlas (sbmlsim-core 0.106.0)' }
}
const FITTED = result({
  Kt_K1: [1, 2, 3, 4], X_P1_S_5: [1, 1, 2, 2], TFD_T1: [1, 1, 1, 1], R_P1: [0, 1, 2, 4], R_T1: [1, 2, 3, 4], Ptotal_P1: [0, 1, 2, 4],
  // flat: no range, so no level
  Ptotal_T1: [2, 2, 2, 2],
})

const graph = buildGraph(KNOBS)
const key = (k: string) => graph.nodes.findIndex((n) => n.key === k)
const BAND = { width: 1200, height: 320 }
const LAYOUTS: [FrameOptions['style'], Layout][] = [['cascade', cascadeLayout(graph, BAND)], ['sbgn', sbgnLayout(graph, BAND)]]
const opts = (style: FrameOptions['style'], extra: Partial<FrameOptions> = {}): FrameOptions => ({ graph, prefix: 'net-t', style, tolerance: TOL, ...extra })
const r2 = (v: number) => String(Math.round(v * 100) / 100)

describe('nearest', () => {
  it('picks the simulated time nearest t, the earlier on a tie, and the ends outside', () => {
    const times = Float64Array.from(TIMES)
    expect(nearest(times, 0)).toBe(0)
    expect(nearest(times, 4.9)).toBe(0)
    expect(nearest(times, 5)).toBe(0)
    expect(nearest(times, 5.1)).toBe(1)
    expect(nearest(times, 29)).toBe(3)
    expect(nearest(times, -3)).toBe(0)
    expect(nearest(times, 99)).toBe(3)
    expect(nearest(times, Number.NaN)).toBe(-1)
    expect(nearest(new Float64Array(0), 1)).toBe(-1)
  })
})

describe('frameAttrs', () => {
  it('a level is the value at t on the range of both curves (SBGN bar and site ring)', () => {
    const [, layout] = LAYOUTS[1]
    const f = frameAttrs(layout, FITTED, null, 10, opts('sbgn'))
    const p = key('protein:P1'), box = layout.nodes.get('protein:P1')!
    // 1 on 0..4
    expect(f.get(nodeId('net-t', p, 'level'))).toEqual({ visibility: 'visible', width: r2(levelBar(box).w * 0.25) })
    const s = key('site:P1_S_5')
    // 1 on 1..2: the ring's dash is the level in hundredths of the outline
    expect(f.get(nodeId('net-t', s, 'level'))).toEqual({ visibility: 'visible', 'stroke-dasharray': '0 100' })
    expect(frameAttrs(layout, FITTED, null, 20, opts('sbgn')).get(nodeId('net-t', s, 'level'))).toEqual({ visibility: 'visible', 'stroke-dasharray': '100 100' })
  })

  it('the level is of your change when there is one, on the range of both curves', () => {
    const [, layout] = LAYOUTS[1]
    const changed = result({ ...Object.fromEntries(FITTED.series), Ptotal_P1: [0, 3, 6, 8] } as any)
    const box = layout.nodes.get('protein:P1')!
    const f = frameAttrs(layout, FITTED, changed, 10, opts('sbgn'))
    // 3 on 0..8
    expect(f.get(nodeId('net-t', key('protein:P1'), 'level'))!.width).toBe(r2(levelBar(box).w * 3 / 8))
  })

  it('no value draws no level and no track, so it never looks like a level at its least', () => {
    const [, layout] = LAYOUTS[1]
    const missing = result({ Kt_K1: [1, 2, 3, 4] })
    // a value the solver did not reach is missing, not zero
    const gap = result({ ...Object.fromEntries(FITTED.series), Ptotal_P1: [0, Number.NaN, 2, 4], X_P1_S_5: [1, Number.NaN, 2, 2] } as any)
    for (const [r, k] of [[FITTED, 'site:P1_T_9'], [missing, 'protein:P1'], [gap, 'protein:P1'], [gap, 'site:P1_S_5']] as const) {
      const f = frameAttrs(layout, r, null, 10, opts('sbgn'))
      for (const part of ['level', 'track', 'halo'] as const) expect(f.get(nodeId('net-t', key(k), part)), `${k} ${part}`).toEqual({ visibility: 'hidden' })
    }
    // at its least a level is empty, its track shown
    const least = frameAttrs(layout, FITTED, null, 0, opts('sbgn'))
    expect(least.get(nodeId('net-t', key('protein:P1'), 'level'))).toEqual({ visibility: 'visible', width: '0' })
    expect(least.get(nodeId('net-t', key('protein:P1'), 'track'))).toEqual({ visibility: 'visible' })
    expect(least.get(nodeId('net-t', key('site:P1_S_5'), 'level'))).toEqual({ visibility: 'visible', 'stroke-dasharray': '0 100' })
    expect(least.get(nodeId('net-t', key('site:P1_S_5'), 'track'))).toEqual({ visibility: 'visible' })
  })

  it('a constant curve has a level: half full, its track shown', () => {
    const [, layout] = LAYOUTS[1]
    const flat = result({ ...Object.fromEntries(FITTED.series), X_P1_S_5: [3, 3, 3, 3] } as any)
    const box = layout.nodes.get('protein:T1')!
    for (const t of [0, 10, 30]) {
      const f = frameAttrs(layout, flat, null, t, opts('sbgn'))
      // Ptotal_T1 is 2 throughout
      expect(f.get(nodeId('net-t', key('protein:T1'), 'level'))).toEqual({ visibility: 'visible', width: r2(levelBar(box).w / 2) })
      expect(f.get(nodeId('net-t', key('protein:T1'), 'track'))).toEqual({ visibility: 'visible' })
      expect(f.get(nodeId('net-t', key('site:P1_S_5'), 'level'))).toEqual({ visibility: 'visible', 'stroke-dasharray': '50 100' })
    }
  })

  it('the playhead moves with t across the sparkline and stops at its ends (Cascade)', () => {
    const [, layout] = LAYOUTS[0]
    const k = key('kinase:K1'), a = sparkArea(layout.nodes.get('kinase:K1')!)
    for (const [t, u] of [[0, 0], [7.5, 0.25], [30, 1], [-5, 0], [45, 1]]) {
      const x = r2(a.x + a.w * u)
      expect(frameAttrs(layout, FITTED, null, t, opts('cascade')).get(nodeId('net-t', k, 'head')), String(t)).toEqual({ visibility: 'visible', x1: x, x2: x })
    }
    // no curve, no playhead
    expect(frameAttrs(layout, FITTED, null, 10, opts('cascade')).get(nodeId('net-t', key('site:P1_T_9'), 'head'))).toEqual({ visibility: 'hidden' })
  })

  it('a halo and ▲ or ▼ only where your change leaves the engine tolerance', () => {
    for (const [style, layout] of LAYOUTS) {
      const changed = result({
        ...Object.fromEntries(FITTED.series),
        // within 100 · (1e-8 + 1e-8 · 2) of 2: not a change
        Kt_K1: [1, 2 + 1e-6, 3, 4],
        // higher by a tenth: ▲, halo 0.05 · 16 = 0.8, at least 2.5
        R_P1: [0, 1.05, 2, 4],
        // lower: ▼, halo at most 6
        Ptotal_P1: [0, 0.2, 2, 4],
      } as any)
      const f = frameAttrs(layout, FITTED, changed, 10, opts(style))
      const at = (k: string, part: 'halo' | 'up' | 'down') => f.get(nodeId('net-t', key(k), part))
      expect(at('kinase:K1', 'halo'), style).toEqual({ visibility: 'hidden' })
      expect(at('kinase:K1', 'up')).toEqual({ visibility: 'hidden' })
      expect(at('kinase:K1', 'down')).toEqual({ visibility: 'hidden' })
      expect(at('mrna:P1', 'halo')).toEqual({ visibility: 'visible', 'data-dir': 'up', 'stroke-width': '2.5' })
      expect(at('mrna:P1', 'up')).toEqual({ visibility: 'visible' })
      expect(at('mrna:P1', 'down')).toEqual({ visibility: 'hidden' })
      expect(at('protein:P1', 'halo')).toEqual({ visibility: 'visible', 'data-dir': 'down', 'stroke-width': '6' })
      expect(at('protein:P1', 'up')).toEqual({ visibility: 'hidden' })
      expect(at('protein:P1', 'down')).toEqual({ visibility: 'visible' })
      // without your change nothing is changed
      const plain = frameAttrs(layout, FITTED, null, 10, opts(style))
      expect([...plain].filter(([id, a]) => /-(halo|up|down)$/.test(id) && a.visibility !== 'hidden')).toEqual([])
    }
  })

  it('a change from zero is a change, its halo the widest', () => {
    const [, layout] = LAYOUTS[0]
    const changed = result({ ...Object.fromEntries(FITTED.series), R_P1: [0.5, 1, 2, 4] } as any)
    expect(frameAttrs(layout, FITTED, changed, 0, opts('cascade')).get(nodeId('net-t', key('mrna:P1'), 'halo'))).toEqual({ visibility: 'visible', 'data-dir': 'up', 'stroke-width': '6' })
  })

  it('the tolerance is parity.json\'s: its factor, atol and rtol', () => {
    const [, layout] = LAYOUTS[0]
    const changed = result({ ...Object.fromEntries(FITTED.series), Kt_K1: [1, 2.01, 3, 4] } as any)
    const halo = (tolerance: FrameOptions['tolerance']) => frameAttrs(layout, FITTED, changed, 10, opts('cascade', { tolerance })).get(nodeId('net-t', key('kinase:K1'), 'halo'))!.visibility
    expect(halo(TOL)).toBe('visible')
    // 1 · (0.001 + 0.01 · 2) = 0.021 > 0.01
    expect(halo({ atol: 0.001, rtol: 0.01, factor: 1 })).toBe('hidden')
    // 0.1 · 0.021 < 0.01
    expect(halo({ atol: 0.001, rtol: 0.01, factor: 0.1 })).toBe('visible')
  })

  it('dims the nodes asked and every edge that touches one', () => {
    for (const [style, layout] of LAYOUTS) {
      const dim = new Set(['kinase:K1'])
      const f = frameAttrs(layout, FITTED, null, 10, opts(style, { dim }))
      expect(f.get(nodeId('net-t', key('kinase:K1')))).toEqual({ opacity: DIM })
      expect(f.get(nodeId('net-t', key('site:P1_S_5')))).toEqual({ opacity: '1' })
      layout.edges.forEach((e, j) => expect(f.get(edgeId('net-t', j)), `${e.from} ${e.to}`).toEqual({ opacity: e.from === 'kinase:K1' ? EDGE_DIM : '1' }))
      const bright = frameAttrs(layout, FITTED, null, 10, opts(style))
      expect([...bright].filter(([, a]) => a.opacity !== undefined && a.opacity !== '1')).toEqual([])
    }
  })

  it('every frame writes the same elements, with or without your change', () => {
    for (const [style, layout] of LAYOUTS) {
      const changed = result({ ...Object.fromEntries(FITTED.series), R_P1: [0, 3, 2, 4] } as any)
      const ids = (f: Frame) => [...f.keys()].sort()
      const first = ids(frameAttrs(layout, FITTED, null, 0, opts(style)))
      for (let i = 0; i < 100; i++) {
        const t = (i / 99) * 30
        expect(ids(frameAttrs(layout, FITTED, i % 2 ? changed : null, t, opts(style)))).toEqual(first)
      }
      // a group, halo, ▲ and ▼ per node, a playhead (Cascade) or a level and its track (SBGN) each; one per edge
      const per = ['', '-halo', '-up', '-down', ...(style === 'cascade' ? ['-head'] : ['-level', '-track'])]
      const want = graph.nodes.flatMap((n, i) => (layout.nodes.has(n.key) ? per.map((s) => nodeId('net-t', i) + s) : []))
      expect(first).toEqual([...want, ...layout.edges.map((_, j) => edgeId('net-t', j))].sort())
    }
  })
})

/** An element that records what is written to it; anything but get/setAttribute (a child added, moved, removed or a
 *  text changed) throws. */
function fakeElement(id: string, log: string[]) {
  const attrs = new Map([['id', id]])
  const el = {
    isConnected: true,
    getAttribute: (n: string) => attrs.get(n) ?? null,
    setAttribute: (n: string, v: string) => {
      log.push(`${id} ${n}`)
      attrs.set(n, v)
    },
  }
  return new Proxy(el, {
    get(target, k) {
      if (k in target) return (target as any)[k]
      throw new Error(`applyFrame touched ${String(k)} of an element`)
    },
    set(_t, k) {
      throw new Error(`applyFrame set ${String(k)} of an element`)
    },
  })
}
function fakeRoot(ids: string[], log: string[]) {
  let els = ids.map((id) => fakeElement(id, log))
  let queries = 0
  const root = {
    querySelectorAll: (sel: string) => {
      expect(sel).toBe('[id]')
      queries++
      return els
    },
  }
  return {
    root: new Proxy(root, { get: (t, k) => (k in t ? (t as any)[k] : (() => { throw new Error(`applyFrame touched ${String(k)} of the root`) })()) }) as unknown as ParentNode,
    queries: () => queries,
    /** what a re-render does: the element with this id is replaced by a new one */
    replace(id: string) {
      els = els.map((e) => (e.getAttribute('id') === id ? (Object.defineProperty(e, 'isConnected', { value: false }), fakeElement(id, log)) : e))
    },
    get: (id: string) => els.find((e) => e.getAttribute('id') === id)!,
  }
}

describe('applyFrame', () => {
  it('applyFrame writes attributes only', () => {
    for (const [style, layout] of LAYOUTS) {
      const changed = result({ ...Object.fromEntries(FITTED.series), R_P1: [0, 3, 0.1, 4], Ptotal_P1: [0, 0.1, 5, 4] } as any)
      const log: string[] = []
      const ids = [...frameAttrs(layout, FITTED, changed, 0, opts(style)).keys()]
      const dom = fakeRoot(ids, log)
      for (let i = 0; i < 100; i++) {
        const t = (i / 99) * 30
        applyFrame(dom.root, frameAttrs(layout, FITTED, changed, t, opts(style, { dim: i % 3 ? undefined : new Set(['mrna:P1']) })))
      }
      // the elements are found once, then only attributes change
      expect(dom.queries()).toBe(1)
      expect(log.length).toBeGreaterThan(0)
      const head = nodeId('net-t', key('kinase:K1'), style === 'cascade' ? 'head' : 'level')
      expect(dom.get(head).getAttribute('visibility')).toBe('visible')
    }
  })

  it('writes only what differs from the element', () => {
    const [, layout] = LAYOUTS[0]
    const frame = frameAttrs(layout, FITTED, null, 10, opts('cascade'))
    const log: string[] = []
    const dom = fakeRoot([...frame.keys()], log)
    applyFrame(dom.root, frame)
    const n = log.length
    expect(n).toBe([...frame.values()].reduce((s, a) => s + Object.keys(a).length, 0))
    applyFrame(dom.root, frame)
    expect(log.length).toBe(n)
  })

  it('finds an element again after a re-render, and skips an id it does not hold', () => {
    const [, layout] = LAYOUTS[0]
    const frame = frameAttrs(layout, FITTED, null, 10, opts('cascade'))
    const log: string[] = []
    const head = nodeId('net-t', key('kinase:K1'), 'head')
    const dom = fakeRoot([...frame.keys()].filter((id) => id !== nodeId('net-t', key('mrna:P1'), 'halo')), log)
    // the missing id asks for the elements once in a frame, not once per id
    applyFrame(dom.root, frame)
    expect(dom.queries()).toBe(1)
    dom.replace(head)
    const next = frameAttrs(layout, FITTED, null, 20, opts('cascade'))
    applyFrame(dom.root, next)
    expect(dom.queries()).toBe(2)
    expect(dom.get(head).getAttribute('x1')).toBe(next.get(head)!.x1)
  })

  it('never writes into an element a re-render gave another id', () => {
    const a = nodeId('net-t', 0, 'head'), b = nodeId('net-t', 1, 'head')
    const log: string[] = []
    const dom = fakeRoot([a, b], log)
    applyFrame(dom.root, new Map([[a, { x1: '1' }], [b, { x1: '2' }]]))
    // a keyed each moved the elements: the one that was `a` is now `b` and the other is gone
    dom.get(b).setAttribute('id', 'gone')
    dom.get(a).setAttribute('id', b)
    log.length = 0
    applyFrame(dom.root, new Map([[a, { x1: '3' }], [b, { x1: '4' }]]))
    expect(dom.get(b).getAttribute('x1')).toBe('4')
    expect(log).toEqual([`${a} x1`])
  })
})

describe('the hover card', () => {
  const n = (k: string) => graph.nodes[key(k)]
  const measuredAt = (k: string, t: number) => (k === 'mrna:P1' ? { t: t < 20 ? 10 : 30, label: 'measured', points: [{ value: 1.234567, of: '' }] } : null)

  it('names as fitted, your change with ▲ or ▼, and the measured value nearest in time', () => {
    const changed = result({ ...Object.fromEntries(FITTED.series), R_P1: [0, 1.5, 2, 4] } as any)
    expect(nodeCard(n('mrna:P1'), FITTED, changed, 12, { tolerance: TOL, measuredAt, timeUnit: 'min' })).toEqual({
      title: 'P1', kind: 'mRNA',
      rows: [
        { label: 'as fitted', value: '1' },
        { label: 'your change', value: '1.5', dir: 1 },
        { label: 'measured, 10 min', value: '1.235' },
      ],
    })
    // every value at that time, each named by its condition and replicate; the curve cards' label when it is not plain
    const two = () => ({ t: 30, label: 'measured, as fold change from its log2 values (computed by the atlas)', points: [{ value: 2, of: 'condition A, replicate r1' }, { value: 0.5, of: 'condition B, replicate r1' }] })
    expect(nodeCard(n('mrna:P1'), FITTED, null, 28, { tolerance: TOL, measuredAt: two, timeUnit: 'min' })).toEqual({
      title: 'P1', kind: 'mRNA',
      rows: [
        { label: 'as fitted', value: '4' },
        { label: 'measured, condition A, replicate r1, 30 min', value: '2', wrap: true },
        { label: 'measured, condition B, replicate r1, 30 min', value: '0.5', wrap: true },
      ],
      measured: 'measured, as fold change from its log2 values (computed by the atlas)',
    })
    // within the tolerance: no ▲ or ▼
    expect(nodeCard(n('mrna:P1'), FITTED, FITTED, 12, { tolerance: TOL, timeUnit: 'min' }).rows[1]).toEqual({ label: 'your change', value: '1' })
  })

  it('says "no value" where there is none, and has no your change row without one', () => {
    expect(nodeCard(n('site:P1_T_9'), FITTED, null, 10, { tolerance: TOL, measuredAt, timeUnit: 'min' })).toEqual({
      title: 'P1 T_9', kind: 'site', rows: [{ label: 'as fitted', value: 'no value' }, { label: 'measured', value: 'no measured value' }],
    })
    // measured values the card does not draw: why, as the card says it
    const notDrawn = () => ({ notDrawn: 'not drawn: the measured value has no log2 (≤ 0)' })
    expect(nodeCard(n('site:P1_T_9'), FITTED, null, 28, { tolerance: TOL, measuredAt: notDrawn, timeUnit: 'min' }).rows.at(-1)).toEqual({ label: 'measured', value: 'not drawn: the measured value has no log2 (≤ 0)' })
    // the run gives no time unit: none is invented
    expect(nodeCard(n('mrna:P1'), FITTED, null, 30, { tolerance: TOL, measuredAt, timeUnit: null }).rows).toEqual([
      { label: 'as fitted', value: '4' }, { label: 'measured, 30', value: '1.235' },
    ])
    expect(nodeCard(n('kinase:K1'), FITTED, null, 30, { tolerance: TOL, timeUnit: 'min' })).toEqual({ title: 'kinase one', kind: 'kinase', rows: [{ label: 'as fitted', value: '4' }] })
  })

  it('says when a curve is constant (its level is drawn half full)', () => {
    // Ptotal_T1 is 2 throughout, as fitted and in your change
    expect(nodeCard(n('protein:T1'), FITTED, FITTED, 10, { tolerance: TOL, timeUnit: 'min' }).rows).toEqual([
      { label: 'as fitted', value: '2' }, { label: 'your change', value: '2' }, { label: 'over time', value: 'constant' },
    ])
    // constant in each, at two values: not constant
    const other = result({ ...Object.fromEntries(FITTED.series), Ptotal_T1: [3, 3, 3, 3] } as any)
    expect(nodeCard(n('protein:T1'), FITTED, other, 10, { tolerance: TOL, timeUnit: 'min' }).rows.map((r) => r.label)).toEqual(['as fitted', 'your change'])
  })

  it('goes right of its anchor and below it where there is room, else left and above; never taller than the drawing has room for', () => {
    expect(cardStyle({ x: 10, y: 10, w: 100, h: 50 }, 1200, 320)).toBe('left: 118px; top: 10px; max-height: 310px')
    expect(cardStyle({ x: 1100, y: 250, w: 100, h: 50 }, 1200, 320)).toBe('right: 108px; bottom: 20px; max-height: 300px')
  })
})

describe('the band on a scale', () => {
  // parity compared S5 and mRNA P1 as fold change over t = 0; the kinase is in the model's own amounts
  const series = (sbml_id: string) => ({ layer: 'phospho', protein: 'P1', psite: null, role: 'observed', sbml_id, scale: 'fold change over t = 0', n: 4, n_failed: 0, max_abs_diff: 0 })
  const PARITY = { reproduces: true, atol: 1e-8, rtol: 1e-8, factor: 100, series: [series('X_P1_S_5'), series('R_P1')] } as unknown as Parity
  const on = (scale: ViewScale, changed: SimResult | null) => scaledCurves(FITTED, changed, { knobs: KNOBS, parity: PARITY, units: {}, fittedFrom: 'simulated', scale })
  const n = (k: string) => graph.nodes[key(k)]
  // S5 as fitted 1, 1, 2, 2 (a fold change of itself); your change falls to the solver's noise at 30
  const changed = result({ ...Object.fromEntries(FITTED.series), X_P1_S_5: [1, 0.5, 4, 1e-12] } as any)

  it("sparklines, levels and the node card's numbers follow the scale; halos compare the engine's amounts", () => {
    const fc = on('fc', changed), lg = on('log2', changed)
    expect([...fc.changed!.series.get('X_P1_S_5')!]).toEqual([1, 0.5, 4, 1e-12])
    expect([...lg.fitted.series.get('X_P1_S_5')!]).toEqual([0, 0, 1, 1])
    expect([...lg.changed!.series.get('X_P1_S_5')!]).toEqual([0, -1, 2, NaN])
    // a curve in its own unit is drawn as it is on both scales; one with no fold change (its amount 0 at the baseline
    // time) has no value on either
    expect([...lg.fitted.series.get('Kt_K1')!]).toEqual([1, 2, 3, 4])
    expect([...fc.fitted.series.get('R_P1')!]).toEqual([NaN, NaN, NaN, NaN])
    expect([fc.words('X_P1_S_5'), lg.words('X_P1_S_5'), lg.words('Kt_K1')]).toEqual(['fold change over t = 0', 'log2 of fold change over t = 0, computed by the atlas', "the model's own amounts, as simulated"])
    const layout = LAYOUTS[1][1], s5 = nodeId('net-t', key('site:P1_S_5'), 'level'), halo = nodeId('net-t', key('site:P1_S_5'), 'halo')
    // the level of your change on the range of both curves, on the scale: at t = 10 it is 0.5 of [1e-12, 4] on fold
    // change, the least of [−1, 2] on log2; at t = 30 it has no log2, so no level
    const level = (scaled: ReturnType<typeof on>, t: number) => frameAttrs(layout, FITTED, changed, t, opts('sbgn', { scaled })).get(s5)
    expect(level(fc, 10)).toEqual({ visibility: 'visible', 'stroke-dasharray': `${r2(((0.5 - 1e-12) / (4 - 1e-12)) * 100)} 100` })
    expect(level(lg, 10)).toEqual({ visibility: 'visible', 'stroke-dasharray': '0 100' })
    expect(level(lg, 30)).toEqual({ visibility: 'hidden' })
    // the halo and ▼ compare the engine's amounts: the same on both scales
    for (const scaled of [fc, lg]) expect(frameAttrs(layout, FITTED, changed, 30, opts('sbgn', { scaled })).get(halo)).toMatchObject({ visibility: 'visible', 'data-dir': 'down' })
    // no fold change: no sparkline, so no playhead on it
    const head = nodeId('net-t', key('mrna:P1'), 'head')
    expect(frameAttrs(LAYOUTS[0][1], FITTED, changed, 10, opts('cascade', { scaled: fc })).get(head)).toEqual({ visibility: 'hidden' })
    // the node card: its numbers on the scale, the scale in words, and why a value has none there; ▲ ▼ from the amounts
    expect(nodeCard(n('site:P1_S_5'), FITTED, changed, 30, { tolerance: TOL, timeUnit: 'min', scaled: lg })).toEqual({
      title: 'P1 S_5', kind: 'site', scale: 'log2 of fold change over t = 0, computed by the atlas',
      rows: [{ label: 'as fitted', value: '1' }, { label: 'your change', value: "no log2: at or below the solver's tolerance (atol 1e-8)", dir: -1 }],
    })
    // on fold change, drawn as it is but never shown as digits: at the solver's floor, judged on the amount
    expect(nodeCard(n('site:P1_S_5'), FITTED, changed, 30, { tolerance: TOL, timeUnit: 'min', scaled: fc }).rows).toEqual([
      { label: 'as fitted', value: '2' }, { label: 'your change', value: "at the solver's floor (≤ atol 1e-8)", dir: -1 },
    ])
    // the legend's words: the atlas computed the log2
    expect([fc.name, lg.name]).toEqual(['fold change', 'log2 fold change (computed by the atlas)'])
    expect(nodeCard(n('mrna:P1'), FITTED, null, 10, { tolerance: TOL, timeUnit: 'min', scaled: on('fc', null) }).rows).toEqual([
      { label: 'as fitted', value: 'no fold change: its amount at the baseline time t = 0 is 0' },
    ])
  })
})

describe('the sparkline', () => {
  const a = { x: 10, y: 20, w: 90, h: 30 }

  it('scales both curves into its area on one range, broken where a value is missing', () => {
    // whole tenths of a px (drawn under scale(1 / SPARK_SCALE)): integers are quick to write for every node at once
    expect(SPARK_SCALE).toBe(10)
    const times = Float64Array.from(TIMES)
    expect(sparkPath(times, Float64Array.from([0, 1, 2, 4]), a, 0, 30, 0, 4)).toBe('M100 500 L400 425 L700 350 L1000 200')
    expect(sparkPath(times, Float64Array.from([0, Number.NaN, 2, 4]), a, 0, 30, 0, 4)).toBe('M100 500 M700 350 L1000 200')
    // a flat curve runs through the middle
    expect(sparkPath(times, Float64Array.from([2, 2, 2, 2]), a, 0, 30, 2, 2)).toBe('M100 350 L400 350 L700 350 L1000 350')
    // times outside [t0, t1] stay on the area's sides
    expect(sparkPath(Float64Array.from([-5, 35]), Float64Array.from([1, 3]), a, 0, 30, 0, 4)).toBe('M100 425 L1000 275')
    expect(sparkPath(times, Float64Array.from([Number.NaN, Number.NaN, Number.NaN, Number.NaN]), a, 0, 30, 0, 4)).toBe('')
  })

  it('ticks a change point at the time of its index', () => {
    expect(tickXs([{ at: 1, from: 0, to: 2 }, { at: 3, from: 2, to: 3 }], FITTED, a, 0, 30)).toEqual([40, 100])
    expect(tickXs([{ at: 9, from: 0, to: 9 }], FITTED, a, 0, 30)).toEqual([])
    expect(tickXs(undefined, FITTED, a, 0, 30)).toEqual([])
    expect(tickXs([{ at: 1, from: 0, to: 2 }], null, a, 0, 30)).toEqual([])
  })

  it('ticks of as fitted stand on the foot, of your change hang from the top: apart even at one time', () => {
    const [f0, f1] = tickY(a, 'fitted'), [c0, c1] = tickY(a, 'changed')
    expect([f0, f1]).toEqual([45, 50])
    expect([c0, c1]).toEqual([20, 25])
    expect(c1).toBeLessThan(f0)
  })
})

// ------------------------------------------------------------------ evidence
const row = (source_id: string, target_id: string, extra: Partial<NetEdge> = {}): NetEdge => ({
  network_key: 'network-invented', source_id, target_id, edge_type: 'enzyme->site', sign: 1, score: null, evidence_class: 'curated',
  source_db: 'InventedDB', db_version: '1.0', reference: null, licence: 'CC BY 4.0', ...extra,
})

describe('evidence', () => {
  it('maps each node to its network id through knobs.species', () => {
    const ids = entityIds(graph, KNOBS)
    expect(ids.get('site:P1_S_5')).toBe('P1-S-5-phospho')
    expect(ids.get('tf:T1')).toBe('T1')
    expect(ids.get('mrna:P1')).toBe('P1')
    expect(ids.get('kinase:K1')).toBeNull()
    // no species at all
    expect(ids.get('site:P1_T_9')).toBeNull()
  })

  it('finds the rows that join two entities, either way round, in the file\'s order', () => {
    const rows = [row('T1', 'P1', { edge_type: 'tf->gene' }), row('X', 'P1'), row('P1', 'T1', { edge_type: 'ptm<->ptm' }), row('T1', 'P2')]
    const ix = indexEvidence(rows)
    expect(evidenceOf(ix, 'T1', 'P1')).toEqual([rows[0], rows[2]])
    expect(evidenceOf(ix, 'P1', 'T1')).toEqual([rows[0], rows[2]])
    expect(evidenceOf(ix, 'T1', 'P9')).toEqual([])
    expect(evidenceOf(ix, null, 'P1')).toEqual([])
  })

  function fakeAtlas(rows: NetEdge[] | null) {
    let reads = 0
    const atlas = {
      snap: { has: (p: string) => p === 'network/edges.parquet' && rows !== null },
      edges: async () => {
        reads++
        return rows!
      },
    } as unknown as Atlas
    return { atlas, reads: () => reads }
  }
  const tfGene = graph.edges.find((e) => e.kind === 'tf-gene')!
  const kinaseSite = graph.edges.find((e) => e.kind === 'kinase-site')!

  it('reads the network edges once, at the first edge asked', async () => {
    const rows = [row('T1', 'P1', { edge_type: 'tf->gene' })]
    const { atlas, reads } = fakeAtlas(rows)
    const of = evidenceLookup(atlas, graph, KNOBS)
    expect(reads()).toBe(0)
    expect(await of(tfGene)).toEqual(rows)
    // the kinase has no network id: no row
    expect(await of(kinaseSite)).toEqual([])
    expect(of(tfGene)).toBe(of(tfGene))
    expect(reads()).toBe(1)
  })

  it('a snapshot without network edges has no evidence row', async () => {
    const { atlas, reads } = fakeAtlas(null)
    expect(await evidenceLookup(atlas, graph, KNOBS)(tfGene)).toEqual([])
    expect(reads()).toBe(0)
  })

  it.skipIf(!haveSnapshot)('the demo snapshot: run-open-1\'s edges join no network row', async () => {
    const knobs: Knobs = JSON.parse(readFileSync(join(SNAPSHOT, 'runs/run-open-1/engine/knobs.json'), 'utf8'))
    const g: Graph = buildGraph(knobs)
    const snap = await Snapshot.load({ base: './data/', fetcher: folderFetcher(SNAPSHOT), cache: null })
    const atlas = new AtlasClass(snap)
    // the network has rows, but none between the model's entities (the kinase and the TF have no network id)
    expect((await atlas.edges()).length).toBeGreaterThan(0)
    const of = evidenceLookup(atlas, g, knobs)
    for (const e of g.edges) expect(await of(e), `${e.from} ${e.to}`).toEqual([])
  })
})

describe('an edge card cut at the band’s edge says how many rows it leaves out', () => {
  it('shows every row that fits, and with fewer, room for "N more" after the last shown', () => {
    // all fit: all, and no "N more"
    expect(rowsThatFit([100, 180, 260], 260, 16)).toBe(3)
    expect(rowsThatFit([], 50, 16)).toBe(0)
    // the third does not fit: two, if "N more" fits after the second
    expect(rowsThatFit([100, 180, 260], 259, 16)).toBe(2)
    // the second fits, but not with "N more" after it: one
    expect(rowsThatFit([100, 180, 260], 190, 16)).toBe(1)
    // no row fits with it: none, the card says only how many there are
    expect(rowsThatFit([100, 180], 90, 16)).toBe(0)
  })
})

describe('a node card’s rows that fit (nodeRowsThatFit)', () => {
  // rows 20 px tall from 40 (as fitted, then measured); "N more" 20 px; the measured values' label line 30 px
  const bottoms = [60, 80, 100, 120, 140]
  it('shows every row, with the label line, where they fit', () => {
    expect(nodeRowsThatFit(bottoms, 170, 20, 30, 1)).toBe(5)
  })
  it('else the rows that leave room for "N more" and the label line under them', () => {
    // 100 + 20 + 30 = 150 ≤ 155; 120 + 50 > 155
    expect(nodeRowsThatFit(bottoms, 155, 20, 30, 1)).toBe(3)
  })
  it('the label line only with a measured row: where none fits with it, neither is shown, and the model rows stay', () => {
    // 80 + 20 + 30 = 130 > 110: no measured row; as fitted with "N more": 60 + 20 = 80 ≤ 110
    expect(nodeRowsThatFit(bottoms, 110, 20, 30, 1)).toBe(1)
    // no label line (the values as stored): the rows that leave room for "N more"
    expect(nodeRowsThatFit(bottoms, 110, 20, 0, 1)).toBe(2)
    // no measured row at all: as rowsThatFit
    expect(nodeRowsThatFit([60, 80], 70, 20, 0, -1)).toBe(0)
  })
  it('names the measured rows by their label', () => {
    expect([{ label: 'as fitted', value: '1' }, { label: 'measured', value: 'no measured value' }, { label: 'measured, replicate r1, 30 min', value: '2' }].map(isMeasuredRow)).toEqual([false, true, true])
  })
})
