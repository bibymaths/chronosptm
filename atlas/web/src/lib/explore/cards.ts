// The Explorer's curves: the model's entities (the picker), the cards chosen | changed | all, the values each card
// draws, and the cards' CSV. Pure: the page gives the snapshot's rows and the engine's results.
//
// A card draws one species of knobs.json: measured (the export's rows of the run's study, each replicate apart), as
// fitted and your change, the dose response's lines and, behind its chip, the derived (ptmcurve) curve. Every curve of
// a card is on the page's one scale (scale.ts: fold change by default, log2 fold change as an option):
// - the model lines start on the model's scale as parity.json compared it: a fold change over the baseline time (a
//   simulation divided by its own value at that time, as engine.py compared it), the stored unit, or the model's own
//   amounts for a species parity did not compare (a kinase's activity). A fold change is then put on the page's scale
//   (on log2 fold change: its log2, computed by the atlas, said in the card); any other unit is drawn as it is.
// - measured values are drawn where compute/residuals.ts compares them with the model (comparisonScale), put on the
//   page's scale the same way (a log2 fold change on fold change: 2^value, computed by the atlas, named so in the
//   legend). The distance to the measured data stays on residuals.ts's comparison scale, whatever the page's scale.
// - A model amount at or below the solver's absolute tolerance (solverAtol) is the solver's noise, judged on the
//   engine's amounts on both scales (scale.ts atFloor): on log2 fold change it has no point (the line breaks there, and
//   the card names the interval(s)); on fold change, and in a unit drawn as it is, it is drawn as it is, the card says
//   so once, the CSV names the floor in its column and the band's hover card says "at the solver's floor" in place of
//   its digits.
// - A fold change needs an amount at the baseline time above the solver's tolerance: where it is 0 or at or below
//   atol, that line has no fold change at all, and the card and the CSV say so.
// As fitted is the engine's simulation of the fitted model, which parity.json showed reproduces the stored fit; where
// the model does not run here, it is the stored trajectories themselves. Nothing is interpolated or filled in: a null
// stays a gap, and a measured value the card cannot place is counted with its reason.
import { P, parseSiteId } from '../data/atlas'
import type { CurveRow, DerivedSource, Entity, Measurement, Trajectory } from '../data/types'
import { comparisonScale, fittedTrajectories, isMinutes, LAYER_KIND } from '../compute/residuals'
import { ENGINE_LABEL } from '../engine/engine'
import type { Knobs, KnobSpecies, Parity, SimResult } from '../engine/types'
import { toCsv } from '../../vendor/pkv/lib/transforms/table'
import { entityIds } from './evidence'
import type { Graph, Node } from './graph'
import { direction, nearest, type MeasuredAt, type ScaledCurves, type Tolerance } from './netFrame'
import { AT_FLOOR, atFloor, computedWords, converts, DEFAULT_SCALE, floorWords, kindOf, lineNote, lineWords, measuredLabel, NO_LOG2, noneWords, SCALE_NAME, toView, type ValueKind, type ViewScale } from './scale'

export type CurveView = 'chosen' | 'changed' | 'all'

/** The export's entity kind of a species kind (the join of runs/trajectories.parquet, FORMAT.md); a kinase's or a TF's
 *  activity has none. */
export const ENTITY_KIND: Partial<Record<KnobSpecies['kind'], string>> = { site: 'ptm_site', mrna: 'transcript', protein: 'protein' }
const finite = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v)
const seriesKey = (layer: string | null, protein: string | null, psite: string | null, role: string | null) => [layer, protein, psite, role].map((x) => x ?? '').join('\u0000')

// ------------------------------------------------------------------ the stored fit
/** By sbml_id, the stored trajectory rows of the fit (scenario fit, the run's best sample, no condition), matched to
 *  the species as parity.json matched them, else by entity id and layer. */
function storedBySpecies(stored: Trajectory[], parity: Parity | null, knobs: Knobs): Map<string, Trajectory[]> {
  const bySeries = new Map((parity?.series ?? []).map((s) => [seriesKey(s.layer, s.protein, s.psite, s.role), s.sbml_id]))
  const byEntity = new Map(knobs.species.filter((s) => s.entity_id && ENTITY_KIND[s.kind]).map((s) => [`${ENTITY_KIND[s.kind]}\u0000${s.entity_id}`, s.sbml_id]))
  const out = new Map<string, Trajectory[]>()
  for (const r of fittedTrajectories(stored)) {
    if (r.condition) continue
    const id = bySeries.get(seriesKey(r.layer, r.protein, r.psite, r.role)) ?? (r.entity_id && r.layer ? byEntity.get(`${LAYER_KIND[r.layer]}\u0000${r.entity_id}`) : undefined)
    if (!id) continue
    const rows = out.get(id)
    if (rows) rows.push(r)
    else out.set(id, [r])
  }
  return out
}

/** The stored fit as a result by species, on the stored times (minutes, which must be the run's unit); a missing value
 *  is NaN. null when the run stores no fitted row the page can place. */
export function storedResult(stored: Trajectory[], parity: Parity | null, knobs: Knobs): SimResult | null {
  if (!isMinutes(knobs.time_unit)) return null
  const by = storedBySpecies(stored, parity, knobs)
  if (!by.size) return null
  const times = [...new Set([...by.values()].flatMap((rows) => rows.map((r) => r.time_min)))].sort((a, b) => a - b)
  const at = new Map(times.map((t, i) => [t, i]))
  const series = new Map<string, Float64Array>()
  for (const [id, rows] of by) {
    const v = new Float64Array(times.length).fill(NaN)
    for (const r of rows) if (finite(r.value_pred) && Number.isNaN(v[at.get(r.time_min)!])) v[at.get(r.time_min)!] = r.value_pred
    series.set(id, v)
  }
  return { times: Float64Array.from(times), series, label: 'as fitted, stored trajectories' }
}

/** The unit each species' stored trajectory states (for a series parity compared as stored). */
export function storedUnits(stored: Trajectory[], parity: Parity | null, knobs: Knobs): Record<string, string | null> {
  return Object.fromEntries([...storedBySpecies(stored, parity, knobs)].map(([id, rows]) => [id, rows.find((r) => r.unit)?.unit ?? null]))
}

// ------------------------------------------------------------------ the entities
export interface ModelEntity {
  /** the link's value: the export's entity id of its protein (else mRNA) species, else the model's id */
  key: string
  /** the gene's or kinase's id in knobs.json */
  id: string
  /** the export's gene name, else knobs.json's label, else the id */
  name: string
  kind: 'gene' | 'kinase'
  /** a gene whose product is a TF of the model */
  tf: boolean
  /** UniProt, as the export states it; null where it states none */
  accession: string | null
  /** the graph's node keys, in the cards' order: kinase or TF activity, sites, mRNA, protein */
  nodes: string[]
  /** each export entity id of its species, and the node that carries it */
  aliases: Record<string, string>
}

/** One entity per gene of the model (its sites, mRNA, protein and TF activity) and one per kinase that is not a gene;
 *  names and accessions only as the export states them. */
export function modelEntities(g: Graph, k: Knobs, exported: Entity[]): ModelEntity[] {
  const ids = entityIds(g, k)
  const has = new Set(g.nodes.map((n) => n.key))
  const make = (id: string, kind: 'gene' | 'kinase', nodes: string[], label: string | null): ModelEntity => {
    nodes = nodes.filter((n) => has.has(n))
    const aliases: Record<string, string> = {}
    for (const n of nodes) {
      const e = ids.get(n)
      if (e && !(e in aliases)) aliases[e] = n
    }
    const key = ids.get(`protein:${id}`) ?? ids.get(`mrna:${id}`) ?? ids.get(`kinase:${id}`) ?? id
    const ex = exported.find((e) => e.entity_id === key)
    return { key, id, name: ex?.gene ?? label ?? id, kind, tf: has.has(`tf:${id}`), accession: ex?.uniprot_id ?? null, nodes, aliases }
  }
  const genes = new Set(k.genes.map((x) => x.id))
  const out = k.genes.map((gene) =>
    make(gene.id, 'gene', [`kinase:${gene.id}`, `tf:${gene.id}`, ...k.sites.filter((s) => s.gene === gene.id).map((s) => `site:${s.id}`), `mrna:${gene.id}`, `protein:${gene.id}`], gene.label),
  )
  for (const kinase of k.kinases) if (!genes.has(kinase.id)) out.push(make(kinase.id, 'kinase', [`kinase:${kinase.id}`], kinase.label))
  return out
}

/** The entity a link asks for: by its key or model id, or by an export id of one of its species (that node's card
 *  first); otherwise the first entity, with a notice naming what was asked. */
export function resolveEntity(list: ModelEntity[], want: string | null): { entity: ModelEntity | null; focus: string | null; notice: string | null } {
  if (!list.length) return { entity: null, focus: null, notice: null }
  if (want === null) return { entity: list[0], focus: null, notice: null }
  const direct = list.find((e) => e.key === want) ?? list.find((e) => e.id === want)
  if (direct) return { entity: direct, focus: null, notice: null }
  const by = list.find((e) => want in e.aliases)
  if (by) return { entity: by, focus: by.aliases[want], notice: null }
  return { entity: list[0], focus: null, notice: `entity=${want} is not in this model, so ${list[0].name} is shown` }
}

/** The entities a search finds: by name, id, accession or an export id, case aside. */
export function searchEntities(list: ModelEntity[], text: string): ModelEntity[] {
  const q = text.trim().toLowerCase()
  if (!q) return list
  return list.filter((e) => [e.name, e.id, e.key, e.accession ?? '', ...Object.keys(e.aliases)].some((s) => s.toLowerCase().includes(q)))
}

// ------------------------------------------------------------------ the cards
/** Whether a simulation (your change, a dose line) departs from as fitted somewhere beyond the engine's comparison
 *  tolerance, on the engine's amounts (where the tolerance is stated), whatever the page's scale; `compared`: how many
 *  times both have a value. */
function departsBy(n: Node, fitted: SimResult, other: SimResult, tol: Tolerance): { departs: boolean; compared: number } {
  if (n.sbml_id === null) return { departs: false, compared: 0 }
  const f = fitted.series.get(n.sbml_id), c = other.series.get(n.sbml_id)
  if (!f || !c) return { departs: false, compared: 0 }
  const same = fitted.times.length === other.times.length
  let compared = 0
  for (let i = 0; i < c.length; i++) {
    const j = same ? i : nearest(fitted.times, other.times[i])
    const a = Number.isNaN(f[j]) ? null : f[j], b = Number.isNaN(c[i]) ? null : c[i]
    if (a === null || b === null) continue
    compared++
    if (direction(a, b, tol) !== 0) return { departs: true, compared }
  }
  return { departs: false, compared }
}
const departs = (n: Node, fitted: SimResult, changed: SimResult, tol: Tolerance) => departsBy(n, fitted, changed, tol).departs

/** The nodes that get a card: the chosen entity's (the focused one first), those your change moves, or all. */
export function cardNodes(view: CurveView, entity: ModelEntity | null, focus: string | null, g: Graph, fitted: SimResult | null, changed: SimResult | null, tol: Tolerance): Node[] {
  const byKey = new Map(g.nodes.map((n) => [n.key, n]))
  if (view === 'all') return g.nodes
  if (view === 'changed') return fitted && changed ? g.nodes.filter((n) => departs(n, fitted, changed, tol)) : []
  if (!entity) return []
  const keys = focus && entity.nodes.includes(focus) ? [focus, ...entity.nodes.filter((k) => k !== focus)] : entity.nodes
  return keys.map((k) => byKey.get(k)!).filter(Boolean)
}

export interface Pt {
  t: number
  y: number | null
}

/** Samples of a model line one after another at or below the solver's tolerance: from t … to t; `end` when the run
 *  ends there. */
export interface Low {
  from: number
  to: number
  end: boolean
}

/** A line of the dose response (the dose's fraction of the experiment, in %), on the card's scale. */
export interface DoseLine {
  /** "<its row>, dose N %" ("K10001 inhibited, dose 25 %"): the doses are that row alone on the model as fitted */
  label: string
  pct: number
  pts: Pt[]
  below: Low[]
  /** where it is at the solver's floor and drawn as it is (not on log2 fold change, where that is a gap: below) */
  atFloor: Low[]
  /** where a value ≤ 0 has no log2 and is no solver's floor (stored, or no tolerance stated): a gap */
  noLog: Low[]
  /** why the line has no fold change at all (its amount at the baseline time), null where it has one */
  noFold: string | null
}

/**
 * The Δ view of the dose response: each dose line as its change from as fitted at each time, on the card's scale — the
 * difference of the two values there, so on fold change FC_dose(t) − FC_fitted(t) and on log2 fold change the
 * difference of the log2 values (log2 of their ratio, the baseline being shared). As fitted is the zero line. A time
 * where either value is missing (as fitted has no value there, below the solver's tolerance, no fold change, not
 * finite) is a gap, never zero; no value is interpolated.
 */
export function deltaLines(fitted: Pt[] | null, doses: DoseLine[]): DoseLine[] {
  const at = new Map<number, number>()
  for (const p of fitted ?? []) if (finite(p.y)) at.set(p.t, p.y)
  return doses.map((d) => ({
    ...d,
    pts: d.pts.map((p) => {
      const f = at.get(p.t)
      return { t: p.t, y: finite(p.y) && f !== undefined ? p.y - f : null }
    }),
  }))
}

/** The Δ view's axis, in words, on a scale's noun ("fold change", "amount (the model's own units)"). */
export const deltaAxisWords = (noun: string) => `Δ ${noun} from as fitted (computed by the atlas)`
export const DELTA_NOTE = 'Δ view: only the dose response is drawn, as change from as fitted; your change, measured values and change points are not shown'
/** with the derived (ptmcurve) chip on, the line names it too */
const DELTA_NOTE_DERIVED = 'Δ view: only the dose response is drawn, as change from as fitted; your change, measured values, the derived (ptmcurve) curve and change points are not shown'

/** A card's measured values as stored (never on the page's scale), one replicate (and condition) over time, ascending:
 *  what change points are found on (changes.ts). A null is a value that is missing or not finite: it splits the runs. */
export interface MeasuredSeries {
  replicate: string | null
  condition: string | null
  times: number[]
  values: (number | null)[]
}

/** A measured point as a card draws it, with the condition and the replicate it is of. */
export interface MeasuredPoint {
  t: number
  y: number
  replicate: string | null
  condition: string | null
}

/** The condition and the replicate of a measured value in words: "condition A, replicate r1"; a part not stated is
 *  left out (the spec says nothing of conditions: each is shown, and named). */
export function sampleWords(m: { condition: string | null; replicate: string | null }): string {
  return [m.condition !== null && m.condition !== '' ? `condition ${m.condition}` : null, m.replicate !== null && m.replicate !== '' ? `replicate ${m.replicate}` : null].filter(Boolean).join(', ')
}

export interface CardCurves {
  /** the node's key */
  key: string
  /** the node's species in the model (knobs.json), null where it has none */
  sbml: string | null
  /** the card's title under its entity ("S5 phospho", "mRNA") and with it ("GENEP1 S5 phospho") */
  title: string
  long: string
  /** the export entity id of the node's species, null where it has none */
  entityId: string | null
  /** its kind (ptm_site, protein, transcript), as the measured rows and the distances name it */
  entityKind: string | null
  /** the page's scale (scale.ts) the card is drawn on */
  view: ViewScale
  /** the y axis in words: the measured value type where measured values are drawn as stored, else the model lines' */
  scale: string
  /** the model lines' scale in words: the model's own ("fold change over t = 0"), or "log2 of <it>, computed by the
   *  atlas" where the atlas put them on the page's scale */
  lineScale: string
  /** how the model lines were put on that scale, when the atlas computed it (and why measured values are not drawn) */
  note: string | null
  /** what the atlas computed to draw this card, in a few words each (for the CSV's provenance) */
  computed: string[]
  /** a value of the run's stored trajectories (runs/trajectories.parquet) is in what it draws: the stored fit, or the
   *  stored unit a model line is drawn in (for the CSV's files) */
  trajectories: boolean
  /** the solver's absolute tolerance (solverAtol); null where the run states none */
  atol: number | null
  /** where each model line is at or below atol where it is drawn on log2 fold change (no point there) */
  below: { fitted: Low[]; changed: Low[] }
  /** those, in words, for the card */
  floorNotes: string[]
  /** where each model line is at the solver's floor and drawn as it is (fold change, or a unit drawn as it is) */
  atFloor: { fitted: Low[]; changed: Low[] }
  /** the card's one line that such values are drawn as they are, when it has any; null otherwise */
  floorDrawn: string | null
  /** why a model line has no fold change at all (its amount at the baseline time), null where it has one */
  noFold: { fitted: string | null; changed: string | null }
  /** those, in words, for the card */
  foldNotes: string[]
  /** each point with the replicate and the condition it is of (sampleWords names them) */
  measured: MeasuredPoint[]
  /** the measured values as stored, by condition and replicate, where the card draws them (on any scale); empty where
   *  it does not */
  measuredSeries: MeasuredSeries[]
  /** measured values of the node not drawn, by reason */
  measuredLeftOut: { reason: string; count: number }[]
  fitted: Pt[] | null
  changed: Pt[] | null
  /** your change on the scale the similarity index holds the run's model curves on (FORMAT.md "similarity/": the stored
   *  unit; a fold change over the baseline time where parity.json compared one), before the page's scale: what the top-k
   *  search (topk.ts) searches live. null without your change; `why` where it is on no scale of the index */
  changedStored: { unit: string; times: Float64Array; values: Float64Array } | { why: string } | null
  derived: Pt[] | null
  /** the key of the derived (ptmcurve) source drawn (derived/sources.json); null where none is */
  derivedSource: string | null
  /** by line, where a value ≤ 0 has no log2 and is no solver's floor */
  noLog: { fitted: Low[]; changed: Low[] }
  /** the dose response's lines (25, 50, 75, 100 %), when it is on */
  doses: DoseLine[] | null
  /** why there is no derived curve, when it was asked for */
  derivedWhy: string | null
  /** each curve named in words, as the legend and the CSV name it; doses: "dose response of <its row> alone on the
   *  model as fitted" */
  labels: { measured: string; fitted: string; changed: string; derived: string; doses: string | null }
  /** with the dose response: why it has no 0 % line ("dose 0 % is the model as fitted"); null without */
  doseNote: string | null
  /** the Δ view (CardContext.delta, with the dose response): each dose line as its change from as fitted (deltaLines);
   *  null without */
  deltas: DoseLine[] | null
  /** the Δ view's axis in words ("Δ fold change from as fitted (computed by the atlas)"); null without */
  deltaAxis: string | null
  /** the Δ view's line on the card: what is not drawn in it; null without */
  deltaNote: string | null
  /** in the Δ view, when no dose moves this curve beyond the engine's tolerance (parity.json's, as the Changed view
   *  judges), judged on the engine's amounts whatever the page's scale: said in words, and the axis is the zero line's
   *  own while every line fits in it (never a line cut off unsaid); null otherwise */
  deltaStill: string | null
  /** the Δ view's lines under its legend: deltaNote, deltaStill, then the notes of the lines it draws (as fitted, the
   *  dose lines; never your change's); null without */
  deltaNotes: string[] | null
  /** why the card has no model curve */
  empty: string | null
}

export interface CardContext {
  knobs: Knobs
  parity: Parity | null
  graph: Graph
  /** the export's entities (names) */
  entities: Entity[]
  /** the run's study: its measured rows are the ones drawn */
  studyKey: string
  measured: Measurement[]
  /** as fitted: the engine's simulation of the fitted model, or the stored fit (storedResult) */
  fitted: SimResult | null
  fittedFrom: 'simulated' | 'stored'
  changed: SimResult | null
  /** the page's scale (scale.ts); fold change when not given */
  scale?: ViewScale
  /** the dose response: a simulation per dose, when it is on */
  doses?: { fraction: number; result: SimResult }[] | null
  // (a dose of 0 % is the model as fitted: it is never drawn)
  /** the dose response's row in words (knobrows.ts doseRowWords: "K10001 inhibited"), which names its lines */
  doseRow?: string | null
  /** the Δ view of the dose response (the link's dd=1) */
  delta?: boolean
  /** the engine's comparison tolerance (parity.json), to tell a dose response from solver noise in the Δ view */
  tol?: Tolerance | null
  /** the stored unit of each species (storedUnits) */
  units: Record<string, string | null>
  /** when the derived (ptmcurve) chip is on: the rows read (derived/curves.parquet) and the sources (their value type) */
  derived?: { rows: CurveRow[]; sources: DerivedSource[] } | null
}

const TITLE: Record<string, string> = { kinase: 'Kinase activity', tf: 'TF activity', mrna: 'mRNA', protein: 'Protein' }

/** The absolute tolerance the engine's solver runs with: parity.json's `settings` (the request engine.ts sends), as a
 *  number or { scalar }, else knobs.json's solver; null where neither states one. */
export function solverAtol(parity: Parity | null, knobs: Knobs | null): number | null {
  const a = parity?.settings?.absolute_tolerance as unknown
  const set = typeof a === 'number' ? a : typeof a === 'object' && a !== null ? (a as { scalar?: unknown }).scalar : undefined
  const v = typeof set === 'number' ? set : (knobs?.solver?.atol ?? null)
  return finite(v) && v >= 0 ? v : null
}

/** The name of the entity a node belongs to: its gene's, or its kinase's. */
function ownerName(n: Node, c: CardContext): string {
  const id = n.kind === 'site' ? (c.knobs.sites.find((s) => s.id === n.id)?.gene ?? n.id) : n.id
  const ids = entityIds(c.graph, c.knobs)
  const ex = [`protein:${id}`, `mrna:${id}`, `kinase:${id}`].map((k) => ids.get(k)).find((e) => e) ?? null
  const label = c.knobs.genes.find((x) => x.id === id)?.label ?? c.knobs.kinases.find((x) => x.id === id)?.label ?? null
  return (ex ? c.entities.find((e) => e.entity_id === ex)?.gene : null) ?? label ?? id
}

// ------------------------------------------------------------------ a model line on the page's scale
/** A species' model line as parity.json compared it: a fold change over a baseline time, the stored unit, or the
 *  model's own amounts (a species parity did not compare); the kind of value that is for the page's scale (scale.ts). */
interface ModelLine {
  /** the baseline time of a fold change (a simulation is divided by its own value there); null: none */
  base: number | null
  /** the unit it is compared with measured values in (compute/residuals.ts); null: the model's own amounts */
  unit: string | null
  /** in words: "fold change over t = 0", "invented unit, as stored", "the model's own amounts, as simulated" */
  words: string
  /** the model's own amounts (a simulation of a species parity did not compare) */
  own: boolean
  kind: ValueKind | null
}

function modelLine(sbml: string | null, c: Pick<CardContext, 'parity' | 'units' | 'fittedFrom'>): ModelLine {
  const ps = sbml === null ? undefined : c.parity?.series.find((s) => s.sbml_id === sbml)
  const fold = ps ? /^fold change over t = (.+)$/.exec(ps.scale) : null
  // a species parity did not compare: its stored curve is in the stored unit; a simulation, in the model's own amounts
  const storedUnit = sbml === null ? null : (c.units[sbml] ?? null)
  const asStored = !ps && c.fittedFrom === 'stored'
  const unit = ps ? (fold ? 'fold change' : storedUnit) : asStored ? storedUnit : null
  const words = ps && fold ? ps.scale : ps || asStored ? `${unit ?? 'unit not stated'}, as stored` : "the model's own amounts, as simulated"
  return { base: fold ? Number(fold[1]) : null, unit, words, own: !ps && !asStored, kind: fold ? 'fc' : kindOf(unit) }
}

/** The noun of a line's scale on the page's scale, for the Δ view's axis: "fold change", "log2 fold change", "amount
 *  (the model's own units)", "value (<unit>)". */
const nounOf = (ml: ModelLine, view: ViewScale) => (ml.kind !== null ? SCALE_NAME[view] : ml.own ? "amount (the model's own units)" : `value (${ml.unit ?? 'unit not stated'})`)

/** A result's series of a species on the model's scale: a simulation over its own value at the baseline time (NaN: no
 *  value), and why it has no fold change at all; `by` is what it was divided by (1: not divided). */
interface OnModel {
  times: Float64Array
  v: Float64Array
  noFold: string | null
  /** the amount at the baseline time (a simulated fold change), else null */
  base: number | null
  by: number
  simulated: boolean
}

/** Why a simulation has no fold change over its amount `b` at the baseline time `base`: no value there, 0, at or below
 *  the solver's tolerance, or below 0; null where it has one. */
export function noBaseline(b: number, base: number, atol: number | null): string | null {
  const at = `the baseline time t = ${base}`
  return !finite(b) ? `it has no value at ${at}`
    : b === 0 ? `its amount at ${at} is 0`
      : atol !== null && b <= atol ? `its amount at ${at} is at or below the solver's tolerance (atol ${atol})`
        : b < 0 ? `its amount at ${at} is ${b}, below 0` : null
}

function onModel(r: SimResult | null, sbml: string | null, ml: ModelLine, simulated: boolean, atol: number | null): OnModel | null {
  const v = r && sbml !== null ? r.series.get(sbml) : undefined
  if (!r || !v) return null
  let by = 1
  if (simulated && ml.base !== null && Number.isFinite(ml.base)) {
    const i = nearest(r.times, ml.base)
    const b = Math.abs(r.times[i] - ml.base) <= 1e-9 * Math.max(1, Math.abs(ml.base)) ? v[i] : NaN
    const why = noBaseline(b, ml.base, atol)
    if (why) return { times: r.times, v: new Float64Array(v.length).fill(NaN), noFold: why, base: b, by: 1, simulated }
    by = b
  }
  return { times: r.times, v: Float64Array.from(v, (x) => (finite(x) ? x / by : NaN)), noFold: null, base: simulated && ml.base !== null ? by : null, by, simulated }
}

/** The solver's tolerance on a line's own values: atol on its amounts, atol / by on a fold change (so a value v / by is
 *  at the floor where the amount v ≤ atol); null where the values are not the solver's (stored), or are a log2. */
const tolOf = (m: OnModel, kind: ValueKind | null, atol: number | null) => (m.simulated && atol !== null && kind !== 'log2fc' ? atol / m.by : null)

/** A line on the page's scale (toView); NaN where it has no value there. Where its amount is at the solver's floor
 *  (atFloor, judged on amounts on both scales): `gap` where that leaves it no point (log2 of a fold change), `drawn`
 *  where it is drawn as it is (fold change, a unit drawn as it is); `none` where a value ≤ 0 has no log2 otherwise (a
 *  stored one, or one of a run whose tolerance is not stated). A line without a fold change stays empty. */
function onView(m: OnModel, kind: ValueKind | null, view: ViewScale, atol: number | null): { v: Float64Array; gap: boolean[]; drawn: boolean[]; none: boolean[] } {
  const gap: boolean[] = [], drawn: boolean[] = [], none: boolean[] = []
  if (m.noFold !== null) return { v: m.v, gap, drawn, none }
  const tol = tolOf(m, kind, atol)
  const v = Float64Array.from(m.v, (x, i) => {
    const o = kind === null || Number.isNaN(x) ? { v: Number.isNaN(x) ? null : x } : toView(x, kind, view, tol)
    gap[i] = o.v === null && 'why' in o && o.why === AT_FLOOR
    drawn[i] = o.v !== null && atFloor(x, tol)
    none[i] = o.v === null && 'why' in o && o.why === NO_LOG2
    return o.v ?? NaN
  })
  return { v, gap, drawn, none }
}

const toPts = (times: Float64Array, v: Float64Array): Pt[] => Array.from(times, (t, i) => ({ t, y: Number.isNaN(v[i]) ? null : v[i] }))

/**
 * A node's measured values in the run's study as its card draws them (on the page's scale, each with its condition and
 * replicate; the rest left out and counted, by reason), the label they are drawn under and the axis words they set;
 * the values as stored by condition and replicate where they are drawn. The card (cardCurves) and the band's hover card
 * (measuredNear) say them alike.
 */
function measuredOn(n: Node, c: CardContext, entityId: string | null, ml: ModelLine, view: ViewScale) {
  const left = new Map<string, number>()
  const out = (reason: string) => left.set(reason, (left.get(reason) ?? 0) + 1)
  const kind = ENTITY_KIND[n.kind]
  let measured: CardCurves['measured'] = []
  let valueType: string | null = null
  /** the values as stored at the times the card places (minutes), by replicate: a null kept */
  const series = new Map<string, MeasuredSeries & { at: [number, number | null][] }>()
  if (entityId && kind) {
    for (const m of c.measured) {
      if (m.entity_id !== entityId || m.entity_kind !== kind || m.study_key !== c.studyKey) continue
      if (isMinutes(m.time_unit) && isMinutes(c.knobs.time_unit)) {
        const k = `${m.condition ?? ''}\u0000${m.replicate ?? ''}`
        let one = series.get(k)
        if (!one) series.set(k, (one = { replicate: m.replicate, condition: m.condition, times: [], values: [], at: [] }))
        one.at.push([m.time, finite(m.value) ? m.value : null])
      }
      if (m.value === null) out('the measured value is null (missing)')
      else if (!Number.isFinite(m.value)) out('the measured value is not finite')
      else if (!isMinutes(m.time_unit)) out(`the measured time unit is ${m.time_unit ?? 'not stated'}, not minutes`)
      else if (!isMinutes(c.knobs.time_unit)) out(`the run's time unit is ${c.knobs.time_unit ?? 'not stated'}, not minutes`)
      else {
        measured.push({ t: m.time, y: m.value, replicate: m.replicate, condition: m.condition ?? null })
        valueType ??= m.value_type
      }
    }
  }
  let label = 'measured'
  /** the card's axis in words where the measured values set it; null: the model lines' words */
  let axis: string | null = null
  let converted = false
  /** the measured values are drawn (derived (ptmcurve) is drawn only then) */
  let measuredDrawn = false
  let notDrawn: string | null = null
  /** why none is drawn, where the card's scale or unit cannot be compared with the model's */
  let whyNot: string | null = null
  if (measured.length) {
    const sc = ml.unit === null ? null : comparisonScale(valueType, ml.unit)
    if (sc?.ok) {
      // where residuals.ts compares them with the model: put on the page's scale as the model lines are
      measuredDrawn = true
      const mk = kindOf(valueType)
      if (mk !== null && converts(mk, view)) {
        measured = measured.flatMap((m) => {
          const o = toView(m.y, mk, view, null)
          if (o.v === null) {
            out(`the measured value ${o.why ?? 'is null (missing)'}`)
            return []
          }
          return [{ ...m, y: o.v }]
        })
        converted = true
      }
      label = measuredLabel(mk, view)
      // drawn as stored: the axis is their value type; put on the page's scale: the model lines' words
      axis = converts(mk, view) ? null : mk !== null ? SCALE_NAME[view] : (valueType ?? 'value type not stated')
    } else {
      const why = sc?.reason ?? "the model's own amounts are on no measured scale"
      for (let i = 0; i < measured.length; i++) out(why)
      measured = []
      whyNot = why
      notDrawn = `measured not drawn: ${why}`
    }
  }
  // the values as stored, where the card draws measured values at all (whatever the page's scale drops of them)
  const measuredSeries: MeasuredSeries[] = measuredDrawn
    ? [...series.values()].map(({ at, ...one }) => {
      at.sort((a, b) => a[0] - b[0])
      return { ...one, times: at.map((p) => p[0]), values: at.map((p) => p[1]) }
    })
    : []

  return { left, measured, valueType, measuredDrawn, notDrawn, whyNot, measuredSeries, label, axis, converted }
}

/** A node's measured values as its card draws them (on the page's scale, under its card's label), for the band's
 *  hover card: once per node and view, then nearestMeasured at each time. `notDrawn`: where it has measured values and
 *  the card draws none of them, why, as the card says it (its note, or the reasons it counts them left out under). */
export function nodeMeasured(n: Node, c: CardContext): { label: string; measured: MeasuredPoint[]; notDrawn: string | null } {
  const view = c.scale ?? DEFAULT_SCALE
  const mo = measuredOn(n, c, entityIds(c.graph, c.knobs).get(n.key) ?? null, modelLine(n.sbml_id, c), view)
  const notDrawn = mo.measured.length ? null : (mo.whyNot ?? (mo.left.size ? [...mo.left.keys()].join('; ') : null))
  return { label: mo.label, measured: mo.measured, notDrawn }
}

/** The measured values at the measured time nearest t (the earlier of two as near), each named by its condition and
 *  replicate; where none is drawn, why ("not drawn: …"), or null where the node has none. Nothing is interpolated. */
export function nearestMeasured(m: { label: string; measured: readonly MeasuredPoint[]; notDrawn?: string | null }, t: number): MeasuredAt | null {
  if (!m.measured.length) return m.notDrawn ? { notDrawn: `not drawn: ${m.notDrawn}` } : null
  let at = m.measured[0].t
  for (const p of m.measured) {
    const d = Math.abs(p.t - t), best = Math.abs(at - t)
    if (d < best || (d === best && p.t < at)) at = p.t
  }
  return { t: at, label: m.label, points: m.measured.filter((p) => p.t === at).map((p) => ({ value: p.y, of: sampleWords(p) })) }
}

/** The values one card draws, on the page's scale. */
export function cardCurves(n: Node, c: CardContext): CardCurves {
  const view = c.scale ?? DEFAULT_SCALE
  const entityId = entityIds(c.graph, c.knobs).get(n.key) ?? null
  const site = n.kind === 'site' && entityId ? parseSiteId(entityId) : null
  const title = n.kind === 'site' ? (site ? `${site.residue}${site.position} ${site.ptm}` : `${n.keep ?? n.id} phospho`) : (TITLE[n.kind] ?? n.kind)
  const row = c.doseRow ?? 'the dose row'
  const labels: CardCurves['labels'] = {
    measured: 'measured',
    fitted: c.fittedFrom === 'simulated' ? `as fitted, ${ENGINE_LABEL}` : 'as fitted, stored trajectories',
    changed: `your change, ${ENGINE_LABEL}`,
    derived: 'derived (ptmcurve)',
    doses: null,
  }
  const sbml = n.sbml_id
  const ml = modelLine(sbml, c)
  const atol = solverAtol(c.parity, c.knobs)
  const computed: string[] = []

  /** a model line on the page's scale, with where it is at the solver's floor: a gap (below) or drawn as it is */
  const line = (m: OnModel | null): { pts: Pt[]; below: Low[]; atFloor: Low[]; noLog: Low[] } | null => {
    if (!m) return null
    const o = onView(m, ml.kind, view, atol)
    const pts = toPts(m.times, o.v)
    return { pts, below: intervals(pts, o.gap), atFloor: intervals(pts, o.drawn), noLog: intervals(pts, o.none) }
  }
  const fittedModel = onModel(c.fitted, sbml, ml, c.fittedFrom === 'simulated', atol)
  const changedModel = onModel(c.changed, sbml, ml, true, atol)
  const fittedLine = line(fittedModel)
  const changedLine = line(changedModel)
  // dose 0 % is the model as fitted: not drawn (the legend says so)
  const dosed = (c.doses ?? []).filter((d) => d.fraction > 0)
  const doseModels = c.doses?.length ? dosed.map((d) => ({ pct: Math.round(d.fraction * 100), model: onModel(d.result, sbml, ml, true, atol) })) : null
  const fitted = fittedLine?.pts ?? null
  const changed = changedLine?.pts ?? null
  const changedStored: CardCurves['changedStored'] = !changedModel ? null
    : ml.own ? { why: 'your change is in the model’s own amounts (parity.json compared no stored curve of this species), on no scale of the similarity index' }
      : changedModel.noFold !== null ? { why: `your change has no fold change: ${changedModel.noFold}` }
        : { unit: (sbml === null ? null : c.units[sbml]) ?? 'unit not stated', times: changedModel.times, values: changedModel.v }
  const doses: DoseLine[] | null = doseModels?.map((d) => {
    const l = line(d.model)
    return { label: `${row}, dose ${d.pct} %`, pct: d.pct, pts: l?.pts ?? [], below: l?.below ?? [], atFloor: l?.atFloor ?? [], noLog: l?.noLog ?? [], noFold: d.model?.noFold ?? null }
  }) ?? null
  const below: CardCurves['below'] = { fitted: fittedLine?.below ?? [], changed: changedLine?.below ?? [] }
  const noLog: CardCurves['noLog'] = { fitted: fittedLine?.noLog ?? [], changed: changedLine?.noLog ?? [] }
  const floors: CardCurves['atFloor'] = { fitted: fittedLine?.atFloor ?? [], changed: changedLine?.atFloor ?? [] }
  const lineScale = lineWords(ml.words, ml.kind, view)
  const modelNote = fitted || changed || doses?.length ? lineNote(ml.words, ml.kind, view) : null
  if (modelNote) computed.push(computedWords(view, 'model'))

  // the measured values of this species in the run's study (measuredOn: the hover card of the band says them alike)
  const mo = measuredOn(n, c, entityId, ml, view)
  const { left, measured, valueType, measuredDrawn, notDrawn, measuredSeries } = mo
  const kind = ENTITY_KIND[n.kind]
  labels.measured = mo.label
  if (mo.converted) computed.push(computedWords(view, 'measured'))
  const scale = mo.axis ?? lineScale
  const note = [modelNote, notDrawn].filter(Boolean).join(' · ') || null

  // derived (ptmcurve): where it is the measured values' quantity, on the page's scale as they are
  let derived: Pt[] | null = null
  let derivedWhy: string | null = null
  let derivedSource: string | null = null
  if (c.derived) {
    // one source and one condition (the first of each, by name): curves of two fits are never mixed
    const all = c.derived.rows.filter((r) => r.entity_id === entityId && r.study_key === c.studyKey)
    const source = [...new Set(all.map((r) => r.source_key))].sort()[0]
    const rows = all.filter((r) => r.source_key === source)
    const condition = [...new Set(rows.map((r) => r.condition ?? ''))].sort()[0]
    const dType = c.derived.sources.find((x) => x.key === source)?.value_type ?? null
    const same = measuredDrawn && valueType !== null && comparisonScale(valueType, dType)
    if (!rows.length) derivedWhy = 'ptmcurve wrote no curve for this entity in this study'
    else if (!same || !same.ok || same.assumption) derivedWhy = `derived (ptmcurve) is in ${dType ?? 'a value type it does not state'}, not on this card's scale`
    else {
      const dk = kindOf(dType)
      const put = (y: number | null) => (dk === null ? y : toView(y, dk, view, null).v)
      derivedSource = source
      derived = rows.filter((r) => (r.condition ?? '') === condition).sort((a, b) => a.time_min - b.time_min).map((r) => ({ t: r.time_min, y: put(finite(r.mean) ? r.mean : null) }))
      const none = dk === null ? 0 : rows.filter((r) => (r.condition ?? '') === condition && finite(r.mean) && toView(r.mean, dk, view, null).why === NO_LOG2).length
      if (none) derivedWhy = `${none} derived (ptmcurve) value${none === 1 ? '' : 's'} not drawn: the value ${NO_LOG2}`
      if (converts(dk, view)) {
        labels.derived = measuredLabel(dk, view, 'derived (ptmcurve)')
        computed.push(computedWords(view, 'derived'))
      }
    }
  }

  const stores = c.fittedFrom === 'stored'
  const empty = fitted || changed ? null : stores ? 'The run stores no curve for this node, and the model does not run here.' : 'The model has no value for this node.'
  const unit = c.knobs.time_unit ? ` ${c.knobs.time_unit}` : ''
  const who = { fitted: 'as fitted', changed: 'your change' }
  /** each note with the line it is of ("changed": your change, which the Δ view does not draw) */
  const floorParts = [
    ...(['fitted', 'changed'] as const).filter((k) => below[k].length).map((k) => ({ of: k as string, who: who[k], lows: below[k] })),
    ...(doses ?? []).filter((d) => d.below.length).map((d) => ({ of: 'dose', who: d.label, lows: d.below })),
  ].map((l) => ({ of: l.of, text: `${l.who} is at or below the solver's tolerance (atol ${atol}) ${lowWords(l.lows, unit)}: no log2 drawn there` }))
  floorParts.push(
    ...[
      ...(['fitted', 'changed'] as const).map((k) => ({ of: k as string, who: who[k], lows: noLog[k] })),
      ...(doses ?? []).map((d) => ({ of: 'dose', who: d.label, lows: d.noLog })),
    ].filter((l) => l.lows.length).map((l) => ({ of: l.of, text: `${l.who}: the value ${NO_LOG2} ${lowWords(l.lows, unit)}: not drawn there` })),
  )
  const noFold = { fitted: fittedModel?.noFold ?? null, changed: changedModel?.noFold ?? null }
  // one baseline: a dose line whose amount at the baseline time is as fitted's shares its note, said once; one whose
  // own amount there differs keeps its own
  const same = (a: number | null | undefined, b: number | null | undefined) => (finite(a) && finite(b) ? a === b : !finite(a) && !finite(b))
  const shares = (doses ?? []).map((d, i) => noFold.fitted !== null && d.noFold === noFold.fitted && same(doseModels![i].model?.base, fittedModel?.base))
  const shared = (doses ?? []).filter((_, i) => shares[i])
  const their = (why: string) => why.replace(/^its /, 'their ').replace(/^it has /, 'they have ')
  const foldParts = [
    ...(noFold.fitted === null ? [] : !shared.length ? [{ of: 'fitted', text: `as fitted has no fold change: ${noFold.fitted}` }]
      : [{ of: 'fitted', text: `as fitted and ${shared.length === doses!.length ? 'every dose line' : `the dose line${shared.length === 1 ? '' : 's'} at ${shared.map((d) => d.pct).join(', ')} %`} have no fold change: ${their(noFold.fitted)}` }]),
    ...(noFold.changed !== null ? [{ of: 'changed', text: `your change has no fold change: ${noFold.changed}` }] : []),
    ...(doses ?? []).filter((d, i) => d.noFold !== null && !shares[i]).map((d) => ({ of: 'dose', text: `${d.label} has no fold change: ${d.noFold}` })),
  ]
  if (doses) labels.doses = `dose response of ${row} alone on the model as fitted`
  // values at the solver's floor drawn as they are: said once, on a card that has any
  const floorLine = `values at the solver's floor (≤ atol ${atol}) are drawn as they are, not as measured values`
  const floorDrawn = floors.fitted.length || floors.changed.length || doses?.some((d) => d.atFloor.length) ? floorLine : null

  // the Δ view: "no dose moves this curve" judged on the engine's amounts (departsBy), as parity.json compares
  let delta: Pick<CardCurves, 'deltas' | 'deltaAxis' | 'deltaNote' | 'deltaStill' | 'deltaNotes'> = { deltas: null, deltaAxis: null, deltaNote: null, deltaStill: null, deltaNotes: null }
  if (c.delta && doses) {
    // on the engine's amounts (the tolerance is stated in them), whatever the page's scale
    const judged = c.tol && c.fitted ? dosed.map((d) => departsBy(n, c.fitted!, d.result, c.tol!)) : []
    const still = judged.length > 0 && judged.every((j) => !j.departs) && judged.some((j) => j.compared > 0)
    const deltaNote = c.derived ? DELTA_NOTE_DERIVED : DELTA_NOTE
    const deltaStill = still ? `no dose moves this curve beyond the engine’s tolerance (atol ${c.tol!.atol}, rtol ${c.tol!.rtol}, factor ${c.tol!.factor})` : null
    // the notes of the lines Δ draws: as fitted (its zero line) and the dose lines, never your change's
    const drawn = (p: { of: string }) => p.of !== 'changed'
    delta = {
      deltas: deltaLines(fitted, doses), deltaAxis: deltaAxisWords(nounOf(ml, view)), deltaNote, deltaStill,
      deltaNotes: [deltaNote, deltaStill, modelNote, ...foldParts.filter(drawn).map((p) => p.text), ...floorParts.filter(drawn).map((p) => p.text),
        floors.fitted.length || doses.some((d) => d.atFloor.length) ? floorLine : null].filter((x): x is string => !!x),
    }
    computed.push('Δ of each dose line from as fitted')
  }
  return {
    key: n.key, sbml, title, long: `${ownerName(n, c)} ${title}`, entityId, entityKind: kind ?? null, view, scale, lineScale, note, computed,
    trajectories: (c.fittedFrom === 'stored' && !!fitted) || (!!(fitted || changed || doses?.length) && ml.base === null && ml.unit !== null), atol, below,
    floorNotes: floorParts.map((p) => p.text), atFloor: floors, floorDrawn, noFold, foldNotes: foldParts.map((p) => p.text), measured, measuredSeries,
    measuredLeftOut: [...left].map(([reason, count]) => ({ reason, count })),
    noLog, fitted, changed, changedStored, derived, derivedSource, doses, doseNote: doses ? 'dose 0 % is the model as fitted' : null, ...delta, derivedWhy, labels, empty,
  }
}

/**
 * As fitted and your change on the page's scale for the network band (netFrame.ts ScaledCurves), species by species as
 * the cards put their model lines on it (cardCurves): over the baseline where parity compared a fold change, then on
 * the page's scale; any other unit as it is. NaN where a value has none there, and `why` says why in a hover card's
 * words. Once per result (never per frame): one division and, on log2 fold change, one log2 per value.
 */
export function scaledCurves(fitted: SimResult, changed: SimResult | null, c: Pick<CardContext, 'knobs' | 'parity' | 'units' | 'fittedFrom'> & { scale: ViewScale }): ScaledCurves {
  const atol = solverAtol(c.parity, c.knobs)
  const lines = new Map<string, ModelLine>()
  const models = { fitted: new Map<string, OnModel>(), changed: new Map<string, OnModel>() }
  const lineOf = (sbml: string) => {
    let l = lines.get(sbml)
    if (!l) lines.set(sbml, (l = modelLine(sbml, c)))
    return l
  }
  const scaleOf = (r: SimResult, simulated: boolean, which: 'fitted' | 'changed'): SimResult => {
    const series = new Map<string, Float64Array>()
    for (const sp of c.knobs.species) {
      const ml = lineOf(sp.sbml_id)
      const m = onModel(r, sp.sbml_id, ml, simulated, atol)
      if (!m) continue
      models[which].set(sp.sbml_id, m)
      series.set(sp.sbml_id, onView(m, ml.kind, c.scale, atol).v)
    }
    return { times: r.times, series, label: r.label }
  }
  return {
    // the legend's words: on log2 fold change the atlas computed the log2
    name: c.scale === 'log2' ? `${SCALE_NAME.log2} (computed by the atlas)` : SCALE_NAME.fc,
    fitted: scaleOf(fitted, c.fittedFrom === 'simulated', 'fitted'),
    changed: changed ? scaleOf(changed, true, 'changed') : null,
    words: (sbml) => lineWords(lineOf(sbml).words, lineOf(sbml).kind, c.scale),
    why: (sbml, which, i) => {
      const m = models[which].get(sbml)
      if (!m) return null
      if (m.noFold !== null) return `no fold change: ${m.noFold}`
      const x = m.v[i]
      if (x === undefined || Number.isNaN(x)) return null
      const ml = lineOf(sbml), tol = tolOf(m, ml.kind, atol)
      const o = ml.kind === null ? null : toView(x, ml.kind, c.scale, tol)
      if (o && o.v === null) return noneWords(o.why, atol)
      // drawn as it is, but never shown as if it were measured: at the solver's floor, judged on amounts
      return atFloor(x, tol) ? floorWords(atol) : null
    },
  }
}

/** The runs of samples flagged low, as intervals of time. */
function intervals(pts: Pt[], low: boolean[]): Low[] {
  const out: Low[] = []
  for (let i = 0; i < low.length; i++) {
    if (!low[i]) continue
    let j = i
    while (j + 1 < low.length && low[j + 1]) j++
    out.push({ from: pts[i].t, to: pts[j].t, end: j === low.length - 1 })
    i = j
  }
  return out
}

/** Intervals in words: "from t ≈ 15 to 30 min and at t ≈ 60 min", "from t ≈ 30 min on". */
export function lowWords(lows: Low[], unit: string): string {
  const t = (x: number) => +x.toPrecision(3)
  const words = lows.map((l) => (l.from === l.to ? `at t ≈ ${t(l.from)}${unit}` : l.end ? `from t ≈ ${t(l.from)}${unit} on` : `from t ≈ ${t(l.from)} to ${t(l.to)}${unit}`))
  return words.length < 2 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`
}

// ------------------------------------------------------------------ the CSV
/**
 * The cards' curves as one CSV, on the page's scale as the cards draw them: a column of times in the run's unit, then
 * one column per curve, named "<card> · <curve as its legend names it> · <its scale>" (each measured condition and
 * replicate its own column, and a second value of one at the same time a column of its own: nothing is merged; a value
 * the atlas put on the page's scale says "computed by the atlas", and a line that has no log2 from
 * some time on says from when and why). A row per time any curve has; an empty cell is a value that is missing or that the curve has not at that time,
 * never a zero. `header` lines go first as "# " comments.
 */
export function curvesCsv(cards: CardCurves[], o: { timeUnit: string; header: string[] }): string {
  const timeCol = `time (${o.timeUnit})`
  const cols: string[] = [timeCol]
  const values = new Map<string, Map<number, number | null>>()
  const times = new Set<number>()
  const add = (col: string, pts: { t: number; y: number | null }[]) => {
    const m = new Map<number, number | null>()
    for (const p of pts) {
      times.add(p.t)
      if (!m.has(p.t) || m.get(p.t) === null) m.set(p.t, finite(p.y) ? p.y : null)
    }
    cols.push(col)
    values.set(col, m)
  }
  // a line's column says where it has no value (no fold change, no log2 at the solver's floor) or where its value is at
  // the solver's floor and kept as it is
  const floor = (card: CardCurves, lows: Low[], noFold: string | null = null, kept: Low[] = [], noLog: Low[] = []) =>
    (noLog.length && noFold === null ? ` · empty ${lowWords(noLog, ` ${o.timeUnit}`)}: ≤ 0, so no log2` : '') +
    (noFold !== null ? ` · empty: no fold change (${noFold})`
      : lows.length ? ` · empty ${lowWords(lows, ` ${o.timeUnit}`)}: at or below the solver's tolerance (atol ${card.atol})`
        : kept.length ? ` · ${floorWords(card.atol)} ${lowWords(kept, ` ${o.timeUnit}`)}, kept as it is` : '')
  for (const card of cards) {
    // by condition and replicate, in the order the card has them; the k-th value of one at a time in its k-th column
    const groups = new Map<string, { words: string; layers: { t: number; y: number }[][] }>()
    for (const p of card.measured) {
      const k = `${p.condition ?? ''}\u0000${p.replicate ?? ''}`
      let g = groups.get(k)
      if (!g) groups.set(k, (g = { words: sampleWords(p), layers: [] }))
      let i = 0
      while (g.layers[i]?.some((q) => q.t === p.t)) i++
      ;(g.layers[i] ??= []).push({ t: p.t, y: p.y })
    }
    for (const g of groups.values())
      g.layers.forEach((pts, i) => add(`${card.long} · ${card.labels.measured}${g.words ? `, ${g.words}` : ''}${i ? `, value ${i + 1} at the same time` : ''} · ${card.scale}`, pts))
    if (card.fitted) add(`${card.long} · ${card.labels.fitted} · ${card.lineScale}${floor(card, card.below.fitted, card.noFold.fitted, card.atFloor.fitted, card.noLog.fitted)}`, card.fitted)
    if (card.changed) add(`${card.long} · ${card.labels.changed} · ${card.lineScale}${floor(card, card.below.changed, card.noFold.changed, card.atFloor.changed, card.noLog.changed)}`, card.changed)
    // the dose lines, named by their row (that row alone on the model as fitted); in the Δ view as change from as fitted
    if (card.deltas) for (const d of card.deltas) add(`${card.long} · ${d.label}, alone on the model as fitted, ${card.deltaAxis}${floor(card, d.below, d.noFold, d.atFloor, d.noLog)}`, d.pts)
    else for (const d of card.doses ?? []) add(`${card.long} · ${d.label}, alone on the model as fitted, ${ENGINE_LABEL} · ${card.lineScale}${floor(card, d.below, d.noFold, d.atFloor, d.noLog)}`, d.pts)
    if (card.derived) add(`${card.long} · ${card.labels.derived} · ${card.scale}`, card.derived)
  }
  const rows = [...times].sort((a, b) => a - b).map((t) => Object.fromEntries(cols.map((col) => [col, col === timeCol ? t : (values.get(col)!.get(t) ?? null)])))
  // toCsv quotes values but not the names: a name with a comma ("measured, replicate r1") is quoted here
  const name = (s: string) => (/[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
  const body = toCsv(rows, cols)
  return [...o.header, CSV_EMPTY].map((l) => `# ${l}`).join('\n') + '\n' + cols.map(name).join(',') + body.slice(body.indexOf('\n'))
}

/** The CSV's line on its empty cells. */
export const CSV_EMPTY = 'empty field = no value at this time (missing, or not sampled); never zero'

/**
 * What a CSV of the cards names: the snapshot's files whose values are in it (measurements only where measured values
 * are drawn, the stored trajectories where a card draws one of their values, the derived (ptmcurve) files only where a
 * derived curve is drawn), the kinds of its values, and what the cards draw that it does not hold (the similar curves,
 * the change points), as a line of its header; null where they draw nothing else.
 */
export function csvSources(cards: readonly CardCurves[], o: { fittedFrom: 'simulated' | 'stored'; changed: boolean; engine: string | null; simulates: boolean; similar: boolean; changePoints: boolean }): { files: string[]; kinds: string[]; notInFile: string | null } {
  const measured = cards.some((c) => c.measured.length > 0)
  const derived = cards.some((c) => !!c.derived)
  const e = o.engine
  const files = [
    P.runs, P.entities, ...(measured ? [P.measurements] : []), ...(cards.some((c) => c.trajectories) ? [P.trajectories] : []),
    ...(e ? [`${e}/knobs.json`, `${e}/parity.json`, ...(o.simulates ? [`${e}/model.wasm`, `${e}/model.json`] : [])] : []),
    ...(derived ? [P.curves, P.derivedSources] : []),
  ]
  const computed = [...new Set(cards.flatMap((c) => c.computed))]
  const kinds = [
    ...(measured ? ['measured'] : []), o.fittedFrom === 'simulated' ? `model, ${ENGINE_LABEL}` : 'model (stored trajectories)', ...(o.changed ? [`your change, ${ENGINE_LABEL}`] : []),
    ...(computed.length ? [`computed by the atlas (${computed.join('; ')})`] : []), ...(derived ? ['derived (ptmcurve)'] : []),
  ]
  const not = [o.similar ? 'the similar curves (Similar: top k)' : null, o.changePoints ? 'the change points (computed by the atlas, cpdust)' : null].filter(Boolean)
  return { files, kinds, notInFile: not.length ? `not in this file: ${not.join(' and ')} drawn on the cards` : null }
}
