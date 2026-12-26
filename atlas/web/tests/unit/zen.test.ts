// Zen mode's orbital network (src/lib/zen/graph.ts, the patched livegraph viewer of CHANGES.md, src/lib/zen/layout.ts):
// the livegraph/1 document a model's graph becomes, a node's three layers on one scale (its as-fitted peak), and the
// layout off the page's thread. Every name and value is INVENTED.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Knobs, SimResult } from '../../src/lib/engine/types'
import { buildGraph } from '../../src/lib/explore/graph'
import { FILL_CAP, replicateMeans, ZEN_LEGEND, zenGraph, type ZenOptions } from '../../src/lib/zen/graph'
import { layoutKernel } from '../../src/lib/zen/layout'
import type { ForceInput, Positions } from '../../src/lib/zen/force'
import type { Graph as Doc, LiveGraphApi, View } from '../../src/vendor/livegraph/livegraph'
import { domStub } from './helpers'

/** one kinase on two sites (one edge activates, one inhibits), a TF that inhibits its target, two genes */
const knobs: Knobs = {
  parameters: [],
  kinases: [{ id: 'K1', label: null, ck: null, inh: null, ton: null, toff: null, pulse_toff: null, pulse_tau: null }],
  genes: [{ id: 'G1', label: null, A: null }, { id: 'G2', label: null, A: null }],
  sites: [{ id: 'G1_S_1', gene: 'G1', label: 'S_1' }, { id: 'G2_Y_2', gene: 'G2', label: 'Y_2' }],
  edges: [
    { kind: 'kinase-site', from: 'K1', to: 'G1_S_1', param: 'w1', value: 2 },
    { kind: 'kinase-site', from: 'K1', to: 'G2_Y_2', param: 'w2', value: -0.5 },
    { kind: 'tf-gene', from: 'G1', to: 'G2', param: 'w3', value: -1 },
  ],
  species: [
    { sbml_id: 'Kt_K1', kind: 'kinase', entity_id: null },
    { sbml_id: 'X_G1_S_1', kind: 'site', entity_id: null },
    { sbml_id: 'X_G2_Y_2', kind: 'site', entity_id: null },
    { sbml_id: 'R_G1', kind: 'mrna', entity_id: null },
    { sbml_id: 'R_G2', kind: 'mrna', entity_id: null },
    { sbml_id: 'Ptotal_G1', kind: 'protein', entity_id: null },
    { sbml_id: 'Ptotal_G2', kind: 'protein', entity_id: null },
  ],
  omitted: [], reaction_pairs: [], unpaired: [], t_end: 30, measured_times: [], time_unit: 'min',
  solver: { atol: null, rtol: null, max_steps: null, from: {} },
}
const graph = buildGraph(knobs)
const SITE = 'site:G1_S_1'
const times = Float64Array.from([0, 10, 20, 30])
const result = (series: Record<string, number[]>): SimResult => ({
  times, series: new Map(Object.entries(series).map(([k, v]) => [k, Float64Array.from(v)])), label: 'simulated by the atlas (sbmlsim-core 0.106.0)',
})
const fitted = result({ X_G1_S_1: [1, 2, 4, 2], X_G2_Y_2: [1, 1, 1, 1], Kt_K1: [1, 1, 1, 1] })
const OPTS: ZenOptions = { title: 'run-invented', subtitle: 'no change: the model as fitted', fittedFrom: 'simulated', timeUnit: 'min' }

describe('the document of Zen mode (zenGraph)', () => {
  it('groups and link signs follow the model', () => {
    const doc = zenGraph(graph, fitted, null, new Map(), OPTS)
    expect(doc.format).toBe('livegraph/1')
    // the five lanes of the Explorer's Cascade, in their order
    expect(doc.groups!.map((g) => [g.id, g.label, g.order])).toEqual([['kinase', 'Kinases', 0], ['site', 'Sites', 1], ['tf', 'TF activity', 2], ['mrna', 'mRNA', 3], ['protein', 'Protein', 4]])
    expect(new Set(doc.groups!.map((g) => g.shape)).size).toBe(5)
    // every node of the model, in the group of its kind, named in words
    expect(doc.nodes.map((n) => [n.id, n.group, n.label])).toEqual([
      ['kinase:K1', 'kinase', 'K1'], [SITE, 'site', 'G1 S_1'], ['site:G2_Y_2', 'site', 'G2 Y_2'], ['tf:G1', 'tf', 'G1 activity'],
      ['mrna:G1', 'mrna', 'G1 mRNA'], ['mrna:G2', 'mrna', 'G2 mRNA'], ['protein:G1', 'protein', 'G1 protein'], ['protein:G2', 'protein', 'G2 protein'],
    ])
    // the model's edges, signed by the edge value's sign; mRNA -> protein activates; a site's link to its protein is not one
    expect(doc.links!.map((l) => [l.source, l.target, l.sign])).toEqual([
      ['kinase:K1', SITE, 1], ['kinase:K1', 'site:G2_Y_2', -1], ['tf:G1', 'mrna:G2', -1], ['mrna:G1', 'protein:G1', 1], ['mrna:G2', 'protein:G2', 1],
    ])
    expect(doc.meta!.links).toEqual({ positive: '+ activates', negative: '− inhibits' })
    // the legend line, exactly; each node against its own as-fitted peak, the fill capped at 1.5x
    expect(ZEN_LEGEND).toBe('ring: as fitted · fill: your change · dashed: measured')
    expect((doc.meta as Record<string, unknown>).legend).toBe(ZEN_LEGEND)
    expect(doc.meta!.value).toMatchObject({ norm: 'fitted', cap: 1.5 })
    expect(FILL_CAP).toBe(1.5)
    // simulated values are named so (and stored ones too)
    expect(doc.meta!.note).toContain('simulated by the atlas (sbmlsim-core 0.106.0)')
    expect(zenGraph(graph, fitted, null, new Map(), { ...OPTS, fittedFrom: 'stored' }).meta!.note).toContain('stored trajectories')
  })

  it('takes your change as the series, as fitted when nothing is changed, and nulls where a value is missing', () => {
    const changed = result({ X_G1_S_1: [1, NaN, 8, 7], X_G2_Y_2: [1, 1, 1, 1], Kt_K1: [1, 1, 1, 1] })
    const doc = zenGraph(graph, fitted, changed, new Map(), OPTS)
    expect(doc.time).toEqual([0, 10, 20, 30])
    expect(doc.fitted![SITE]).toEqual([1, 2, 4, 2])
    expect(doc.series![SITE]).toEqual([1, null, 8, 7])
    expect(zenGraph(graph, fitted, null, new Map(), OPTS).series![SITE]).toEqual([1, 2, 4, 2])
    // a node the model has no value for has no series at all (the TF's activity: no species here)
    expect(doc.series!['tf:G1']).toBeUndefined()
    expect(doc.fitted!['tf:G1']).toBeUndefined()
  })

  it('measured: the replicates at each time, their mean and SD computed by the atlas, nothing imputed', () => {
    const m = replicateMeans([{ t: 10, y: 2, replicate: 'r1' }, { t: 0, y: 1, replicate: 'r1' }, { t: 10, y: 4, replicate: 'r2' }, { t: 0, y: 3, replicate: 'r2' }, { t: 20, y: 5, replicate: 'r1' }], 'measured')
    expect(m.t).toEqual([0, 10, 20])
    expect(m.y).toEqual([2, 3, 5])
    expect(m.sd).toEqual([Math.SQRT2, Math.SQRT2, null])
    expect(m.n).toEqual([2, 2, 1])
    expect(m.label).toBe('measured, mean ± SD of the replicates at each time (computed by the atlas)')
    expect(replicateMeans([{ t: 0, y: 1, replicate: 'r1' }, { t: 5, y: 2, replicate: 'r1' }], 'measured').label).toBe('measured')
    // the cards' words where the atlas put them on fold change: said once that the atlas computed both
    expect(replicateMeans([{ t: 0, y: 1, replicate: 'r1' }, { t: 0, y: 2, replicate: 'r2' }], 'measured, as fold change from its log2 values (computed by the atlas)').label)
      .toBe('measured, as fold change from its log2 values, and the mean ± SD of the replicates at each time (both computed by the atlas)')
    // a value that is not a number is left out, never counted as 0
    expect(replicateMeans([{ t: 0, y: Number.NaN, replicate: 'r1' }, { t: 0, y: 4, replicate: 'r2' }], 'measured')).toMatchObject({ t: [0], y: [4], sd: [null], n: [1] })
  })
})

describe('the patched viewer draws a node in three layers on one scale', () => {
  class Observer {
    observe() {}
    disconnect() {}
  }
  let api: LiveGraphApi
  beforeAll(async () => {
    vi.stubGlobal('window', globalThis)
    vi.stubGlobal('addEventListener', () => {})
    vi.stubGlobal('devicePixelRatio', 1)
    vi.stubGlobal('document', domStub())
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    vi.stubGlobal('getComputedStyle', () => domStub())
    vi.stubGlobal('ResizeObserver', Observer)
    vi.stubGlobal('IntersectionObserver', Observer)
    vi.stubGlobal('requestAnimationFrame', () => 1)
    vi.stubGlobal('cancelAnimationFrame', () => {})
    const { loadLiveGraph } = await import('../../src/lib/zen/load.ts')
    api = await loadLiveGraph()
  })
  afterAll(() => vi.unstubAllGlobals())

  type Levels = Record<string, { ring: number | null; fill: number | null; dashed: number | null }>
  type Row = { label: string; value: string }
  const mount = (doc: Doc): View => api.mount(domStub(), doc, { theme: 'midnight', lockTheme: true, mode: 'orbit' })
  const levelsAt = (view: View, t: number) => {
    view.seek(t)
    return (view.state().levels as Levels)
  }
  const cardAt = (view: View, id: string, t: number) => {
    view.select(id)
    view.seek(t)
    return view.state().card as Row[]
  }

  it('ring and fill share the node\'s as-fitted peak; the fill is capped at 1.5x', () => {
    const changed = result({ X_G1_S_1: [1, 1, 8, 7], X_G2_Y_2: [1, 1, 1, 1], Kt_K1: [1, 1, 1, 1] })
    const measured = new Map([[SITE, { t: [10, 30], y: [2, 6], sd: [null, null], n: [1, 1], label: 'measured' }]])
    const view = mount(zenGraph(graph, fitted, changed, measured, OPTS))
    // the peak of as fitted is 4: ring 2 / 4, fill 1 / 4
    expect(levelsAt(view, 10)[SITE]).toEqual({ ring: 0.5, fill: 0.25, dashed: 0.5 })
    // fill 8 / 4 = 2 is capped at 1.5; the measured value is a straight line between its samples, 4 at t = 20
    expect(levelsAt(view, 20)[SITE]).toEqual({ ring: 1, fill: 1.5, dashed: 1 })
    expect(levelsAt(view, 30)[SITE]).toEqual({ ring: 0.5, fill: 1.5, dashed: 1.5 })
    // between the samples of the model, the drawing follows a straight line too
    expect(levelsAt(view, 15)[SITE].ring).toBeCloseTo(0.75, 12)
    // before the first measurement there is no dashed ring
    expect(levelsAt(view, 0)[SITE]).toEqual({ ring: 0.25, fill: 0.25, dashed: null })
    // a node of its own peak: a flat curve at 1 is a full ring
    expect(levelsAt(view, 20)['site:G2_Y_2']).toEqual({ ring: 1, fill: 1, dashed: null })
    view.destroy()
    // nothing changed: the fill is the ring at every time
    const same = mount(zenGraph(graph, fitted, null, new Map(), OPTS))
    for (const t of [0, 5, 10, 20, 27]) {
      const l = levelsAt(same, t)[SITE]
      expect(l.fill).toBe(l.ring)
    }
    same.destroy()
  })

  it('a null value draws no fill', () => {
    const changed = result({ X_G1_S_1: [1, NaN, 8, 7], X_G2_Y_2: [1, 1, 1, 1], Kt_K1: [1, 1, 1, 1] })
    const view = mount(zenGraph(graph, fitted, changed, new Map(), OPTS))
    // at t = 10 your change has no value: the ring stays, no fill, and the card says "no value", never 0
    expect(levelsAt(view, 10)[SITE]).toEqual({ ring: 0.5, fill: null, dashed: null })
    expect(cardAt(view, SITE, 10)).toEqual([
      { label: 'ring · as fitted', value: '2' }, { label: 'fill · your change', value: 'no value' }, { label: 'dashed · measured', value: 'no value (not measured)' },
    ])
    expect(cardAt(view, SITE, 20)[1]).toEqual({ label: 'fill · your change', value: '8' })
    // a node the model has no value for: no layer at all, and every value in words
    expect(levelsAt(view, 20)['tf:G1']).toEqual({ ring: null, fill: null, dashed: null })
    expect(cardAt(view, 'tf:G1', 20).map((r) => r.value)).toEqual(['no value', 'no value', 'no value (not measured)'])
    view.destroy()
  })

  it('a value at the solver\'s floor is named in words on the card, in place of its digits', () => {
    const floor = "at the solver's floor (≤ atol 1e-8)"
    const changed = result({ X_G1_S_1: [1, 1e-12, 8, 7], X_G2_Y_2: [1, 1, 1, 1], Kt_K1: [1, 1, 1, 1] })
    const why: ZenOptions['why'] = (sbml, which, i) => (sbml === 'X_G1_S_1' && which === 'changed' && i === 1 ? floor : null)
    const view = mount(zenGraph(graph, fitted, changed, new Map(), { ...OPTS, why }))
    expect(cardAt(view, SITE, 10)[1]).toEqual({ label: 'fill · your change', value: floor })
    // drawn as it is: a fill at its value
    expect(levelsAt(view, 10)[SITE].fill).toBeCloseTo(1e-12 / 4, 20)
    view.destroy()
  })

  type Listener = (ev: unknown) => void
  interface OnCanvas {
    /** runs one frame of the network at time t (ms) */
    frame: (t: number) => void
    /** each sprite drawn (a node's glow, a group title's): its x, y, width and height, and whether it was drawn as it is
     *  (a copy at its size, at whole pixels) */
    sprites: number[][]
    /** the node layers drawn from a shape's copy (zenShape), by how: fill, line or dash */
    shapes: string[]
    /** the sprites drawn scaled */
    scaled: number
    /** the panel's element for a selector, kept once asked for */
    el: (sel: string) => any
    /** the elements made, by tag */
    made: Record<string, number>
    /** the canvas's listeners, by event */
    on: Record<string, Listener[]>
    /** the hover tip */
    tip: { innerHTML: string; hidden: boolean }
    /** the words a node card's small plot writes (its ticks) */
    plotText: string[]
  }
  /** The viewer on a canvas that records what it draws and its listeners, its frames run by hand, with reduced motion
   *  (no sparks along the links): a node card's plot is 300 x 120 px. */
  function onCanvas(body: (c: OnCanvas) => void) {
    let step: FrameRequestCallback | null = null
    vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => ((step = f), 1))
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    vi.stubGlobal('Path2D', class { moveTo() {} quadraticCurveTo() {} })
    const kept: Record<string, any> = {}
    const c: OnCanvas = { frame: (t) => step!(t), sprites: [], shapes: [], scaled: 0, el: (sel) => (kept[sel] ??= domStub()), made: {}, tip: { innerHTML: '', hidden: true }, plotText: [], on: {} }
    const draw = (img: { width: number; height: number; zshape?: string }, ...a: number[]) => {
      if (typeof img.zshape === 'string') c.shapes.push(img.zshape)
      else if (a.length === 2) c.sprites.push([a[0], a[1], img.width, img.height])
      else {
        c.scaled++
        c.sprites.push(a)
      }
    }
    const ctx = new Proxy(domStub(), { get: (t, k) => (k === 'drawImage' ? draw : t[k]) })
    const canvas = domStub()
    canvas.getContext = () => ctx
    canvas.addEventListener = (type: string, fn: Listener) => void (c.on[type] ??= []).push(fn)
    const plotCtx = new Proxy(domStub(), { get: (t, k) => (k === 'fillText' ? (text: string) => void c.plotText.push(text) : t[k]) })
    const plot = Object.assign(domStub(), { clientWidth: 300, clientHeight: 120, width: 0, height: 0, getContext: () => plotCtx })
    const card = domStub()
    const val = domStub()
    card.querySelector = (sel: string) => (sel === 'canvas' ? plot : sel === '.val' ? val : domStub())
    const tip = Object.assign(c.tip, { style: {}, offsetWidth: 0, offsetHeight: 0 })
    const root = domStub()
    root.querySelector = (sel: string) => (sel === '.lg-cv' ? canvas : sel === '.lg-tip' ? tip : sel === '.lg-card' ? card : c.el(sel))
    const doc = document as unknown as { createElement: unknown; hidden: unknown }
    const [make, hidden] = [doc.createElement, doc.hidden]
    doc.createElement = (tag: string) => ((c.made[tag] = (c.made[tag] ?? 0) + 1), tag === 'div' ? root : domStub())
    doc.hidden = false
    try {
      body(c)
    } finally {
      doc.createElement = make
      doc.hidden = hidden
      vi.stubGlobal('requestAnimationFrame', () => 1)
      vi.stubGlobal('matchMedia', () => ({ matches: false }))
    }
  }

  it('a node with no value in any layer draws no glow, as it draws no fill', () => {
    onCanvas(({ frame, sprites, shapes }) => {
      // as fitted for the kinase and its two sites; none for the TF, the mRNAs and the proteins
      const d = zenGraph(graph, fitted, null, new Map(), OPTS)
      expect(d.nodes.length).toBe(8)
      const view = api.mount(domStub(), d, { theme: 'midnight', lockTheme: true, mode: 'orbit' })
      for (const t of [16, 32, 48]) frame(t)
      sprites.length = 0
      shapes.length = 0
      frame(64)
      // a glow for each group's title and for the three nodes with a value; none for the five without
      expect(sprites.length).toBe(d.groups!.length + 3)
      // the three with a value drawn from their shape's copies: the ground and the fill filled, as fitted outlined
      expect(shapes.slice().sort()).toEqual(['fill', 'fill', 'fill', 'fill', 'fill', 'fill', 'line', 'line', 'line'])
      view.destroy()
    })
  })

  it('the hover tip and the card\'s plot never show the solver\'s floor as digits', () => {
    const floor = "at the solver's floor (≤ atol 1e-8)"
    const changed = result({ X_G1_S_1: [1, -1.64e-10, 8, 7], X_G2_Y_2: [1, 1, 1, 1], Kt_K1: [1, 1, 1, 1] })
    const why: ZenOptions['why'] = (sbml, which, i) => (sbml === 'X_G1_S_1' && which === 'changed' && i === 1 ? floor : null)
    onCanvas(({ frame, sprites, on, tip, plotText }) => {
      const view = api.mount(domStub(), zenGraph(graph, fitted, changed, new Map(), { ...OPTS, why }), { theme: 'midnight', lockTheme: true, mode: 'orbit' })
      view.pause()
      view.seek(10)
      for (const t of [16, 32, 48]) frame(t)
      sprites.length = 0
      frame(64)
      // the pointer over each glow in turn (each centred on its node), until the tip names the site
      const tips: string[] = []
      for (const [x, y, w, h] of sprites) {
        for (const move of on.pointermove ?? []) move({ clientX: x + w / 2, clientY: y + h / 2, pointerId: 1, pointerType: 'mouse' })
        if (!tip.hidden) tips.push(tip.innerHTML)
      }
      const site = tips.find((t) => t.includes('S_1'))
      expect(site, tips.join(' | ')).toBeDefined()
      expect(site).toContain('your change at the solver&#39;s floor (≤ atol 1e-8)')
      expect(site).toContain('as fitted 2')
      expect(site).not.toMatch(/e-1\d/)
      // the site's card: its plot's lower tick is 0, never the solver's value a hair below it
      view.select(SITE)
      frame(80)
      expect(plotText.length).toBeGreaterThan(0)
      expect(plotText).toContain('0')
      expect(plotText.join(' ')).not.toMatch(/e-1\d/)
      view.destroy()
    })
  })

  it('a sprite size is to the pixel up to 48 px, then in steps under 4 % off, and never smaller for a larger size', () => {
    for (let px = 1; px <= 48; px++) expect(api.spriteSize(px)).toBe(px)
    expect(api.spriteSize(0.2)).toBe(1)
    let last = 0
    const sizes = new Set<number>()
    for (let px = 48; px <= 400; px += 0.25) {
      const d = api.spriteSize(px)
      expect(Math.abs(d - px) / px).toBeLessThan(0.04)
      expect(d).toBeGreaterThanOrEqual(last)
      last = d
      if (px <= 128) sizes.add(d)
    }
    // the copies a sprite may have from 48 to 128 px: few
    expect(sizes.size).toBeLessThanOrEqual(20)
  })

  it('in zen, every glow is a copy of its sprite at its size, drawn as it is at whole pixels', () => {
    onCanvas(({ frame, sprites, scaled }) => {
      const view = api.mount(domStub(), zenGraph(graph, fitted, null, new Map(), OPTS), { theme: 'midnight', lockTheme: true, mode: 'orbit' })
      for (const t of [16, 32, 48, 64]) frame(t)
      expect(sprites.length).toBeGreaterThan(0)
      expect(scaled).toBe(0)
      for (const [x, y, w, h] of sprites) {
        expect(Number.isInteger(x) && Number.isInteger(y)).toBe(true)
        expect(w).toBe(h)
        expect(api.spriteSize(w)).toBe(w)
      }
      view.destroy()
    })
  })

  it('new words alone (setMeta) set the panel\'s words in place; more than words rebuild its lists', () => {
    onCanvas(({ frame, el, made }) => {
      const d = zenGraph(graph, fitted, null, new Map(), OPTS)
      const view = api.mount(domStub(), d, { theme: 'midnight', lockTheme: true, mode: 'orbit' })
      frame(16)
      const buttons = made.button ?? 0
      view.setMeta({ ...d.meta, subtitle: 'Inhibit K1 · 60 %' })
      expect(el('.lg-sub').textContent).toBe('Inhibit K1 · 60 %')
      expect(made.button ?? 0).toBe(buttons)
      // the same words again: nothing to do
      view.setMeta({ ...d.meta, subtitle: 'Inhibit K1 · 60 %' })
      expect(made.button ?? 0).toBe(buttons)
      // a legend of its own: the key and the groups are rebuilt (a button a group)
      view.setMeta({ ...d.meta, subtitle: 'Inhibit K1 · 60 %', legend: 'another legend' })
      expect((made.button ?? 0) - buttons).toBe(d.groups!.length)
      view.destroy()
    })
  })

  it('keeps its layout when new values come (setValues): only the values change', async () => {
    const flush = () => new Promise((r) => setTimeout(r, 0))
    const seen: ForceInput[] = []
    const kernel = async (input: ForceInput) => {
      seen.push(input)
      return { x: Float64Array.from(input.x), y: Float64Array.from(input.y), z: Float64Array.from(input.z) }
    }
    const view = api.mount(domStub(), zenGraph(graph, fitted, null, new Map(), OPTS), { theme: 'midnight', lockTheme: true, layoutKernel: kernel })
    await flush()
    expect(seen.length).toBe(1)
    view.seek(20)
    const changed = result({ X_G1_S_1: [1, 1, 2, 7], X_G2_Y_2: [1, 1, 1, 1], Kt_K1: [1, 1, 1, 1] })
    view.setValues(zenGraph(graph, fitted, changed, new Map(), { ...OPTS, subtitle: 'your change: 1 knob' }))
    await flush()
    expect(seen.length).toBe(1)
    expect(view.state().t).toBe(20)
    expect((view.state().levels as Levels)[SITE]).toEqual({ ring: 1, fill: 0.5, dashed: null })
    view.destroy()
  })
})

describe('the layout off the page\'s thread (layout.ts)', () => {
  const input: ForceInput = { x: [0, 1], y: [0, 1], z: [0, 1], r: [4, 4], role: [0, 0], group: [0, 0], anchors: [0, 0, 0], links: [], spread: 1, alpha: 1, iters: 3 }
  const core = async () => ({ module: 'the page\'s module' as unknown as WebAssembly.Module, isa: 'scalar' as const, isaCode: 0 })
  /** a worker that answers as layout.worker.ts does: init, then each layout with positions moved by `by` */
  function fakeWorker(by: number, fail = false) {
    const posted: { type: string; module?: unknown }[] = []
    const w = {
      onmessage: null as ((ev: { data: unknown }) => void) | null,
      onerror: null as ((ev: { message: string; preventDefault: () => void }) => void) | null,
      onmessageerror: null,
      terminated: false,
      postMessage(m: { id: number; type: string; input?: ForceInput; module?: unknown }) {
        posted.push(m)
        queueMicrotask(() => {
          if (fail && m.type === 'layout') return w.onerror?.({ message: 'an invented failure', preventDefault() {} })
          const positions = m.type === 'layout' ? { x: Float64Array.from(m.input!.x, (v) => v + by), y: Float64Array.from(m.input!.y), z: Float64Array.from(m.input!.z) } : null
          w.onmessage?.({ data: { id: m.id, positions } })
        })
      },
      terminate() {
        w.terminated = true
      },
    }
    return { w, posted }
  }

  it('lays out in a worker of its own, which gets the module the page compiled', async () => {
    const { w, posted } = fakeWorker(100)
    const local = vi.fn(async (i: ForceInput): Promise<Positions> => ({ x: Float64Array.from(i.x), y: Float64Array.from(i.y), z: Float64Array.from(i.z) }))
    const k = layoutKernel({ spawn: () => w as unknown as Worker, core, local })
    expect([...(await k.run(input)).x]).toEqual([100, 101])
    expect([...(await k.run(input)).x]).toEqual([100, 101])
    expect(posted.map((m) => m.type)).toEqual(['init', 'layout', 'layout'])
    expect(posted[0].module).toBe('the page\'s module')
    expect(local).not.toHaveBeenCalled()
    k.close()
    expect(w.terminated).toBe(true)
  })

  it('closed during a layout, it never lays out on the page: the layout is refused, as is any after', async () => {
    // a worker that answers its init and holds every layout
    const posted: { id: number; type: string }[] = []
    const w = {
      onmessage: null as ((ev: { data: unknown }) => void) | null,
      onerror: null,
      terminated: false,
      postMessage(m: { id: number; type: string }) {
        posted.push(m)
        if (m.type === 'init') queueMicrotask(() => w.onmessage?.({ data: { id: m.id, positions: null } }))
      },
      terminate() {
        w.terminated = true
      },
    }
    const local = vi.fn(async (i: ForceInput): Promise<Positions> => ({ x: Float64Array.from(i.x), y: Float64Array.from(i.y), z: Float64Array.from(i.z) }))
    const k = layoutKernel({ spawn: () => w as unknown as Worker, core, local })
    const pending = k.run(input)
    await vi.waitFor(() => expect(posted.map((m) => m.type)).toEqual(['init', 'layout']))
    k.close()
    await expect(pending).rejects.toThrow('the layout worker was closed')
    await expect(k.run(input)).rejects.toThrow('the layout worker was closed')
    expect(w.terminated).toBe(true)
    expect(local).not.toHaveBeenCalled()
    // closed while the worker is still being made ready: the same
    const slow = layoutKernel({ spawn: () => w as unknown as Worker, core: () => new Promise(() => {}), local })
    const held = slow.run(input)
    slow.close()
    await expect(held).rejects.toThrow('the layout worker was closed')
    expect(local).not.toHaveBeenCalled()
  })

  it('lays out on the page when the worker fails, and from then on', async () => {
    const { w, posted } = fakeWorker(100, true)
    const local = vi.fn(async (i: ForceInput): Promise<Positions> => ({ x: Float64Array.from(i.x, (v) => v - 1), y: Float64Array.from(i.y), z: Float64Array.from(i.z) }))
    const k = layoutKernel({ spawn: () => w as unknown as Worker, core, local })
    expect([...(await k.run(input)).x]).toEqual([-1, 0])
    expect([...(await k.run(input)).x]).toEqual([-1, 0])
    expect(posted.filter((m) => m.type === 'layout').length).toBe(1)
    expect(local).toHaveBeenCalledTimes(2)
    const none = layoutKernel({ spawn: () => null, core, local })
    expect([...(await none.run(input)).x]).toEqual([-1, 0])
  })
})
