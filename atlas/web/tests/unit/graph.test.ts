// The network band's graph and its two layouts (src/lib/explore/graph.ts): on the demo snapshot's run-open-1 and on a
// 200-species graph made here (INVENTED names and values in both).
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Knobs, KnobSpecies } from '../../src/lib/engine/types'
import { buildGraph, cascadeLayout, LABEL_PX, sbgnLayout, type Box, type Layout } from '../../src/lib/explore/graph'
import { PT_MM, textWidth } from '../../src/vendor/pkv/lib/tikz/metrics'
import { SNAPSHOT, haveSnapshot } from './helpers'

const BAND = { width: 1200, height: 320 }
const LAYOUTS = [['Cascade', cascadeLayout], ['SBGN', sbgnLayout]] as const

const id = (prefix: string, i: number) => `${prefix}${String(i).padStart(4, '0')}`

/** 20 kinases, 80 sites, 10 TFs, 45 genes (mRNA and protein each): 200 species. */
function invented(): Knobs {
  const kinases = Array.from({ length: 20 }, (_, i) => id('K', i + 1))
  const genes = Array.from({ length: 45 }, (_, i) => id('G', i + 1))
  const sites = Array.from({ length: 80 }, (_, i) => ({ id: `${genes[(i * 7) % 45]}_S_${i + 1}`, gene: genes[(i * 7) % 45], label: `S_${i + 1}` }))
  const tfs = genes.slice(0, 10)
  const edges: Knobs['edges'] = [
    ...sites.flatMap((s, i) => [kinases[i % 20], kinases[(i * 3 + 1) % 20]].map((from, j) => ({ kind: 'kinase-site' as const, from, to: s.id, param: `w${i}_${j}`, value: 1 }))),
    ...genes.map((g, i) => ({ kind: 'tf-gene' as const, from: tfs[(i * 3) % 10], to: g, param: `t${i}`, value: i % 2 ? -0.5 : 1 })),
  ]
  const species: KnobSpecies[] = [
    ...kinases.map((k) => ({ sbml_id: `Kt_${k}`, kind: 'kinase' as const, entity_id: null })),
    ...sites.map((s) => ({ sbml_id: `X_${s.id}`, kind: 'site' as const, entity_id: null })),
    ...tfs.map((g) => ({ sbml_id: `TFD_${g}`, kind: 'tf' as const, entity_id: null })),
    ...genes.map((g) => ({ sbml_id: `R_${g}`, kind: 'mrna' as const, entity_id: null })),
    ...genes.map((g) => ({ sbml_id: `Ptotal_${g}`, kind: 'protein' as const, entity_id: null })),
  ]
  return {
    parameters: [], kinases: kinases.map((k) => ({ id: k, label: null, ck: null, inh: null, ton: null, toff: null, pulse_toff: null, pulse_tau: null })),
    genes: genes.map((g, i) => ({ id: g, label: i === 0 ? 'an invented gene label far too long for any tile' : null, A: null })),
    sites, edges, species, omitted: [], reaction_pairs: [], unpaired: [], t_end: 240, measured_times: [], time_unit: 'min',
    solver: { atol: null, rtol: null, max_steps: null, from: {} },
  }
}

const reference = (): Knobs => JSON.parse(readFileSync(join(SNAPSHOT, 'runs/run-open-1/engine/knobs.json'), 'utf8'))

const fixtures: [string, () => Knobs][] = [['200 invented species', invented]]
if (haveSnapshot) fixtures.push(['run-open-1', reference])

const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

/** Points along a path of M, L and C commands. */
function sample(d: string): [number, number][] {
  const out: [number, number][] = []
  let at: [number, number] = [0, 0]
  for (const [, cmd, args] of d.matchAll(/([MLC])([^MLC]*)/g)) {
    const n = args.trim().split(/[\s,]+/).map(Number)
    const to: [number, number] = [n.at(-2)!, n.at(-1)!]
    if (cmd !== 'M') {
      const [c1, c2] = cmd === 'C' ? [[n[0], n[1]], [n[2], n[3]]] : [at, to]
      for (let i = 0; i <= 200; i++) {
        const t = i / 200, u = 1 - t
        const p = (k: 0 | 1) => cmd === 'L' ? u * at[k] + t * to[k]
          : u * u * u * at[k] + 3 * u * u * t * c1[k] + 3 * u * t * t * c2[k] + t * t * t * to[k]
        out.push([p(0), p(1)])
      }
    }
    at = to
  }
  return out
}

const onEdgeOf = (b: Box, [x, y]: [number, number]) =>
  x >= b.x - 0.01 && x <= b.x + b.w + 0.01 && y >= b.y - 0.01 && y <= b.y + b.h + 0.01 && !inside(b, [x, y])
const inside = (b: Box, [x, y]: [number, number]) => x > b.x + 0.01 && x < b.x + b.w - 0.01 && y > b.y + 0.01 && y < b.y + b.h - 0.01

describe('buildGraph', () => {
  const none = { ck: null, inh: null, ton: null, toff: null, pulse_toff: null, pulse_tau: null }
  const small: Knobs = {
    ...invented(),
    kinases: [{ id: 'K-1', label: 'kinase one', ...none }, { id: 'K2', label: null, ...none }],
    genes: [{ id: 'P1', label: null, A: null }, { id: 'T1', label: null, A: null }],
    sites: [{ id: 'P1_S_5', gene: 'P1', label: 'S_5' }],
    edges: [
      { kind: 'kinase-site', from: 'K-1', to: 'P1_S_5', param: 'a', value: 0 },
      { kind: 'kinase-site', from: 'K2', to: 'P1_S_5', param: 'b', value: null as unknown as number },
      { kind: 'tf-gene', from: 'T1', to: 'P1', param: 'c', value: -2 },
    ],
    species: [
      { sbml_id: 'K_K_1', kind: 'kinase', entity_id: null },
      { sbml_id: 'X_P1_S_5', kind: 'site', entity_id: null },
      { sbml_id: 'Ptotal_T1', kind: 'tf', entity_id: null },
      { sbml_id: 'R_P1', kind: 'mrna', entity_id: null },
      { sbml_id: 'P_P1', kind: 'protein', entity_id: null },
    ],
  }
  const g = buildGraph(small)
  const edge = (from: string, to: string) => g.edges.find((e) => e.from === from && e.to === to)!

  it('has a node per kinase, site, TF, mRNA and protein, with its species id or null', () => {
    expect(Object.fromEntries(g.nodes.map((n) => [n.key, n.sbml_id]))).toEqual({
      'kinase:K-1': 'K_K_1', 'kinase:K2': null, 'site:P1_S_5': 'X_P1_S_5', 'tf:T1': 'Ptotal_T1',
      'mrna:P1': 'R_P1', 'mrna:T1': null, 'protein:P1': 'P_P1', 'protein:T1': null,
    })
    expect(g.nodes.find((n) => n.key === 'kinase:K-1')!.label).toBe('kinase one')
  })

  it('an edge with value 0 or null has sign 0', () => {
    expect(edge('kinase:K-1', 'site:P1_S_5')).toMatchObject({ sign: 0, value: 0, param: 'a' })
    expect(edge('kinase:K2', 'site:P1_S_5')).toMatchObject({ sign: 0, value: null, param: 'b' })
  })

  it('a negative tf-gene edge has sign -1', () => {
    expect(edge('tf:T1', 'mrna:P1')).toMatchObject({ kind: 'tf-gene', sign: -1, value: -2 })
  })

  it('links each mRNA to its protein and each site to its protein', () => {
    expect(edge('mrna:P1', 'protein:P1')).toMatchObject({ kind: 'translation', sign: 1, param: null })
    expect(edge('site:P1_S_5', 'protein:P1')).toMatchObject({ kind: 'site-of', sign: 0, param: null })
  })

  it.skipIf(!haveSnapshot)('finds every species of run-open-1', () => {
    const k = reference()
    const ids = buildGraph(k).nodes.flatMap((n) => n.sbml_id ?? [])
    expect(ids.sort()).toEqual(k.species.map((s) => s.sbml_id).sort())
  })
})

describe('a site tile', () => {
  const k: Knobs = {
    ...invented(),
    kinases: [], edges: [], species: [],
    genes: [{ id: 'P10001', label: null, A: null }, { id: 'P10002', label: null, A: null }],
    sites: [{ id: 'P10001_S_5', gene: 'P10001', label: 'S_5' }, { id: 'P10002_S_5', gene: 'P10002', label: 'S_5' }],
  }

  it('names its gene, so two sites of the same name read differently', () => {
    const g = buildGraph(k)
    for (const [name, layout] of LAYOUTS) {
      const l = layout(g, BAND)
      expect([l.nodes.get('site:P10001_S_5')!.text, l.nodes.get('site:P10002_S_5')!.text], name).toEqual(['P10001 S_5', 'P10002 S_5'])
    }
  })

  it('cuts the gene and keeps the site name, so two sites of one long-named gene read differently', () => {
    const g = buildGraph({
      ...k,
      genes: [{ id: 'P10001', label: 'VERYLONGGENENAMEINVENTED', A: null }],
      sites: [{ id: 'P10001_S_5', gene: 'P10001', label: 'S_5' }, { id: 'P10001_S_6', gene: 'P10001', label: 'S_6' }],
    })
    for (const [name, layout] of LAYOUTS) {
      const l = layout(g, BAND)
      expect(l.nodes.get('site:P10001_S_5')!.text, name).toMatch(/^V[A-Z]*… S_5$/)
      expect(l.nodes.get('site:P10001_S_6')!.text, name).toMatch(/^V[A-Z]*… S_6$/)
    }
  })

  it('cuts the site name at its end only when it alone does not fit', () => {
    const site = 'S_5_and_an_invented_site_name_too_long_for_a_tile'
    const g = buildGraph({ ...k, genes: [k.genes[0]], sites: [{ id: 'P10001_x', gene: 'P10001', label: site }] })
    for (const [name, layout] of LAYOUTS) {
      const { text } = layout(g, BAND).nodes.get('site:P10001_x')!
      expect(text.endsWith('…') && site.startsWith(text.slice(0, -1)) && text.length > 4, `${name}: ${text}`).toBe(true)
    }
  })

  it('takes the gene label where there is one, and the site id where the site has no label', () => {
    const g = buildGraph({ ...k, genes: [{ id: 'P10001', label: 'GeneA', A: null }], sites: [{ id: 'P10001_S_5', gene: 'P10001', label: null }] })
    expect(g.nodes.find((n) => n.kind === 'site')!.label).toBe('GeneA P10001_S_5')
  })
})

describe.each(fixtures)('layouts of %s', (_, knobs) => {
  const g = buildGraph(knobs())

  describe.each(LAYOUTS)('%s', (name, layout) => {
    const l: Layout = layout(g, BAND)

    it('layouts are deterministic', () => {
      expect(layout(buildGraph(knobs()), BAND)).toEqual(l)
    })

    it('gives every node a box inside the layout, and no two node boxes overlap', () => {
      expect([...l.nodes.keys()].sort()).toEqual(g.nodes.map((n) => n.key).sort())
      const boxes = [...l.nodes]
      for (const [i, [ka, a]] of boxes.entries()) {
        expect(a.x >= 0 && a.y >= 0 && a.x + a.w <= l.width && a.y + a.h <= l.height, ka).toBe(true)
        for (const [kb, b] of boxes.slice(i + 1)) expect(overlaps(a, b), `${ka} on ${kb}`).toBe(false)
      }
    })

    it('every label fits its tile', () => {
      for (const n of g.nodes) {
        const box = l.nodes.get(n.key)!
        const full = n.label ?? n.id
        expect(textWidth(box.text, LABEL_PX) / PT_MM, n.key).toBeLessThanOrEqual(box.w - 8)
        if (box.text === full) continue
        // cut at the end, or (a site) before its own name, which stays whole
        const [head, tail = ''] = box.text.split('…')
        expect(box.text.includes('…') && full.startsWith(head) && full.endsWith(tail), `${n.key}: ${box.text}`).toBe(true)
      }
    })

    it('draws each edge from box to box and through none', () => {
      const drawn = g.edges.filter((e) => name === 'SBGN' || e.kind !== 'site-of')
      expect(l.edges.map((p) => [p.from, p.to])).toEqual(drawn.map((e) => [e.from, e.to]))
      for (const p of l.edges) {
        const points = sample(p.d)
        expect(onEdgeOf(l.nodes.get(p.from)!, points[0]), `${p.from} start`).toBe(true)
        expect(onEdgeOf(l.nodes.get(p.to)!, points.at(-1)!), `${p.to} end`).toBe(true)
        const hit = [...l.nodes].find(([, b]) => points.some((pt) => inside(b, pt)))
        expect(hit?.[0], `${p.from} -> ${p.to}`).toBeUndefined()
      }
    })
  })
})

describe('a band too small', () => {
  const g = buildGraph(invented())

  it('a lane longer than the band reports overflow', () => {
    const l = cascadeLayout(g, BAND)
    expect(l.overflow.get('site')).toBe(80 * 56 + 79 * 8)
    expect(l.overflow.get('tf')).toBe(10 * 56 + 9 * 8)
    expect(l.height).toBe(80 * 56 + 79 * 8)
    expect(cascadeLayout(g, { width: 1200, height: 6000 }).overflow.size).toBe(0)
  })

  it('keeps the order of a lane that overflows, one tile under the other', () => {
    const order = (height: number) => [...cascadeLayout(g, { width: 1200, height }).nodes]
      .filter(([k]) => k.startsWith('kinase:')).sort((a, b) => a[1].y - b[1].y).map(([k]) => k)
    expect(order(320)).toHaveLength(20)
    expect(order(320)).toEqual(order(6000))
    const l = cascadeLayout(g, BAND)
    expect(order(320).map((k) => l.nodes.get(k)!.y)).toEqual(order(320).map((_, i) => i * 64))
  })

  it('SBGN reports its vertical extent', () => {
    const l = sbgnLayout(g, BAND)
    expect(l.overflow.get('protein')).toBe(l.height)
    expect(l.overflow.get('tf')).toBeGreaterThan(BAND.height)
  })

  it('layout of 200 species takes under 50 ms (median of 5)', () => {
    const k = invented()
    expect(k.species).toHaveLength(200)
    for (const [name, layout] of LAYOUTS) {
      layout(buildGraph(k), BAND)
      const ms = Array.from({ length: 5 }, () => {
        const start = performance.now()
        layout(buildGraph(k), BAND)
        return performance.now() - start
      }).sort((a, b) => a - b)
      expect(ms[2], name).toBeLessThan(50)
    }
  })
})
