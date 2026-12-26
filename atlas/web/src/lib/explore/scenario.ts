// A scenario of the Explore page: experiments (PhosKinTime's, docs/Documentation/experiments.md) and parameter changes
// on a run's fitted model, as values of the lifted model's parameters (atlas/FORMAT.md) and as share-link text.
import type { Knobs } from '../engine/types'

export type Experiment =
  /** a fraction of the kinase's activity inhibited, from ton to toff (without them: always) */
  | { kind: 'inhibit'; kinase: string; fraction: number; ton?: number; toff?: number }
  | { kind: 'knockout'; kinase: string }
  | { kind: 'knockdown'; gene: string; fraction: number }
  /** edge: the weight parameter of one kinase -> site or TF -> gene interaction (knobs.edges[].param) */
  | { kind: 'remove'; edge: string }
  /** the stimulus withdrawn: the kinase's drive follows its fitted curve until toff, then relaxes to the baseline 1
   *  with time constant tau (tau = 0: at once) */
  | { kind: 'withdraw'; kinase: string; toff: number; tau: number }
  /** dose response of `of` (doseScenarios); on its own it is `of` at the fraction it has */
  | { kind: 'dose'; of: Experiment }
  | { kind: 'd5' }

/** params: keyed by the model's own parameter id (knobs.parameters[].sbml_id). */
export interface Scenario {
  experiments: Experiment[]
  params: Record<string, number>
}

/** "Not before the end of any simulation": the lifted model's default end time (atlas/build/engine.py, NEVER). */
export const NEVER = 1e300

const DOSES = [0, 0.25, 0.5, 0.75, 1]

const clamp = (v: number, lo: number | null, hi: number | null) => Math.min(Math.max(v, lo ?? -Infinity), hi ?? Infinity)

/** The fitted model: every knob parameter, lifted default and edge weight, in knobs.json order. */
function fitted(k: Knobs): Map<string, number> {
  const values = new Map<string, number>()
  for (const p of k.parameters) if (p.sbml_id !== null && p.value !== null) values.set(p.sbml_id, p.value)
  for (const kinase of k.kinases) {
    const defaults = [[kinase.inh, 0], [kinase.ton, 0], [kinase.toff, NEVER], [kinase.pulse_toff, NEVER], [kinase.pulse_tau, 0]] as const
    for (const [id, v] of defaults) if (id !== null) values.set(id, v)
  }
  for (const e of k.edges) values.set(e.param, e.value)
  return values
}

/**
 * The value of every parameter the engine may set, always the same keys in the same order. Parameters apply first,
 * clamped to their bounds, then the experiments in order. What the run's model has no parameter for changes nothing:
 * decode names it for a change of a link, and d5Misses names the kinases and genes D5 cannot change.
 */
export function toValues(s: Scenario, k: Knobs): Map<string, number> {
  const values = fitted(k)
  const set = (id: string | null | undefined, v: number) => {
    if (id && values.has(id) && Number.isFinite(v)) values.set(id, v)
  }
  const scale = (id: string | null | undefined, by: number) => {
    if (id && values.has(id)) set(id, values.get(id)! * by)
  }
  const kinase = (id: string) => k.kinases.find((x) => x.id === id)
  const apply = (e: Experiment): void => {
    switch (e.kind) {
      case 'inhibit': {
        const x = kinase(e.kinase)
        set(x?.inh, clamp(e.fraction, 0, 1))
        set(x?.ton, e.ton ?? 0)
        set(x?.toff, e.toff ?? NEVER)
        break
      }
      case 'knockout':
        set(kinase(e.kinase)?.ck, 0)
        break
      case 'knockdown':
        scale(k.genes.find((g) => g.id === e.gene)?.A, 1 - clamp(e.fraction, 0, 1))
        break
      case 'remove':
        if (k.edges.some((x) => x.param === e.edge)) set(e.edge, 0)
        break
      case 'withdraw': {
        const x = kinase(e.kinase)
        set(x?.pulse_toff, e.toff)
        set(x?.pulse_tau, e.tau)
        break
      }
      case 'dose':
        apply(e.of)
        break
      case 'd5':
        for (const x of k.kinases) set(x.inh, 0.5)
        for (const g of k.genes) scale(g.A, 0.5)
    }
  }
  for (const p of k.parameters) {
    if (p.sbml_id !== null && Object.hasOwn(s.params, p.sbml_id)) set(p.sbml_id, clamp(s.params[p.sbml_id], p.lower, p.upper))
  }
  s.experiments.forEach(apply)
  return values
}

/** What D5 cannot change in this model, never skipped silently: the kinases without an inhibition parameter and the
 *  genes without a fitted A (by id, in knobs.json order). */
export function d5Misses(k: Knobs): { kinases: string[]; genes: string[] } {
  const values = fitted(k)
  const has = (id: string | null) => id !== null && values.has(id)
  return { kinases: k.kinases.filter((x) => !has(x.inh)).map((x) => x.id), genes: k.genes.filter((g) => !has(g.A)).map((g) => g.id) }
}

/** One scenario per dose of an inhibition or knockdown (or of the dose wrapping it); none for another experiment. */
export function doseScenarios(e: Experiment, _k: Knobs): Scenario[] {
  const of = e.kind === 'dose' ? e.of : e
  if (of.kind !== 'inhibit' && of.kind !== 'knockdown') return []
  return DOSES.map((fraction) => ({ experiments: [{ ...of, fraction }], params: {} }))
}

// The text is a JSON list: ["set", id, value] for each parameter, then one list per experiment.
function item(e: Experiment): unknown[] {
  switch (e.kind) {
    case 'inhibit': {
      const out = [e.kind, e.kinase, e.fraction, e.ton ?? null, e.toff ?? null]
      while (out.at(-1) === null) out.pop()
      return out
    }
    case 'knockout':
      return [e.kind, e.kinase]
    case 'knockdown':
      return [e.kind, e.gene, e.fraction]
    case 'remove':
      return [e.kind, e.edge]
    case 'withdraw':
      return [e.kind, e.kinase, e.toff, e.tau]
    case 'dose':
      return [e.kind, item(e.of)]
    case 'd5':
      return [e.kind]
  }
}

/** A canonical text of a scenario: parameters sorted by id, experiments in order. */
export function scenarioKey(s: Scenario): string {
  const params = Object.keys(s.params).sort().map((id) => ['set', id, s.params[id]])
  return JSON.stringify([...params, ...s.experiments.map(item)])
}

/** The `x=` value of a share link. */
export const encode = scenarioKey

/** Why a change of a link is left out. */
class Dropped extends Error {}
const drop = (why: string): never => {
  throw new Dropped(why)
}

function finite(v: unknown, what: string): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : drop(`${what} is not a finite number`)
}
function within(v: unknown, lo: number | null, hi: number | null, what: string): number {
  const x = finite(v, what)
  return x === clamp(x, lo, hi) ? x : drop(`${what}: ${x} is outside ${lo ?? '-∞'} to ${hi ?? '∞'}`)
}
const fraction = (v: unknown, what: string) => within(v, 0, 1, `${what}, fraction`)
const time = (v: unknown, what: string) => within(v, 0, null, what)
const name = (v: unknown, what: string): string => (typeof v === 'string' ? v : drop(`a ${what} without a name`))

const LENGTHS: Record<string, [number, number]> = {
  set: [3, 3], inhibit: [3, 5], knockout: [2, 2], knockdown: [3, 3], remove: [2, 2], withdraw: [4, 4], dose: [2, 2], d5: [1, 1],
}

/** [kind, ...arguments] of one change, the right number of them. */
function parts(v: unknown): [string, ...unknown[]] {
  if (!Array.isArray(v) || typeof v[0] !== 'string') return drop('an entry that is not a change')
  if (!Object.hasOwn(LENGTHS, v[0])) return drop(`unknown change "${v[0]}"`)
  const [lo, hi] = LENGTHS[v[0]]
  return v.length >= lo && v.length <= hi ? (v as [string, ...unknown[]]) : drop(`${typeof v[1] === 'string' ? `${v[0]} ${v[1]}` : v[0]}: the wrong number of values`)
}

function experiment([kind, ...args]: [string, ...unknown[]], k: Knobs, values: Map<string, number>): Experiment {
  const has = (id: string | null | undefined) => !!id && values.has(id)
  const kinase = (needs: 'inh' | 'ck' | 'pulse_toff'): string => {
    const id = name(args[0], `kinase to ${kind}`)
    return has(k.kinases.find((x) => x.id === id)?.[needs]) ? id : drop(`${kind}: the model has no such knob for kinase "${id}"`)
  }
  switch (kind) {
    case 'inhibit': {
      const id = kinase('inh')
      const what = `inhibit ${id}`
      const out: Experiment = { kind, kinase: id, fraction: fraction(args[1], what) }
      if ((args[2] ?? null) !== null) out.ton = time(args[2], `${what}, start`)
      if ((args[3] ?? null) !== null) out.toff = time(args[3], `${what}, end`)
      if ((out.toff ?? NEVER) <= (out.ton ?? 0)) return drop(`${what}: it ends before it starts`)
      return out
    }
    case 'knockout':
      return { kind, kinase: kinase('ck') }
    case 'knockdown': {
      const gene = name(args[0], 'gene to knock down')
      if (!has(k.genes.find((g) => g.id === gene)?.A)) return drop(`knockdown: the model has no such knob for gene "${gene}"`)
      return { kind, gene, fraction: fraction(args[1], `knockdown ${gene}`) }
    }
    case 'remove': {
      const edge = name(args[0], 'interaction to remove')
      return k.edges.some((x) => x.param === edge) ? { kind, edge } : drop(`remove: the model has no interaction "${edge}"`)
    }
    case 'withdraw': {
      const id = kinase('pulse_toff')
      const what = `withdraw ${id}`
      return { kind, kinase: id, toff: time(args[1], `${what}, time`), tau: time(args[2], `${what}, time constant`) }
    }
    case 'dose': {
      const of = parts(args[0])
      if (of[0] !== 'inhibit' && of[0] !== 'knockdown') return drop(`dose: "${of[0]}" has no fraction to scan`)
      return { kind, of: experiment(of, k, values) }
    }
    case 'd5':
      return { kind }
    default:
      return drop(`unknown change "${kind}"`)
  }
}

/** The scenario of a share link's text, and in words what of it the run's model cannot take (and a parameter set more
 *  than once: the last value counts). Never throws. */
export function decode(text: string, k: Knobs): { scenario: Scenario; dropped: string[] } {
  const scenario: Scenario = { experiments: [], params: {} }
  const dropped: string[] = []
  if (text === '') return { scenario, dropped }
  let list: unknown
  try {
    list = JSON.parse(text)
  } catch {
    list = null
  }
  if (!Array.isArray(list)) return { scenario, dropped: ['the changes in the link cannot be read'] }
  const values = fitted(k)
  const sets = new Map<string, number>()
  for (const entry of list) {
    try {
      const change = parts(entry)
      if (change[0] !== 'set') {
        scenario.experiments.push(experiment(change, k, values))
        continue
      }
      const id = name(change[1], 'parameter')
      const p = k.parameters.find((x) => x.sbml_id === id) ?? drop(`"${id}" is not a parameter of this model`)
      if (!values.has(id)) drop(`${id} has no fitted value`)
      scenario.params[id] = within(change[2], p.lower, p.upper, id)
      sets.set(id, (sets.get(id) ?? 0) + 1)
    } catch (error) {
      if (!(error instanceof Dropped)) throw error
      dropped.push(error.message)
    }
  }
  for (const [id, n] of sets) if (n > 1) dropped.push(`set ${id} is given ${n} times: the last value, ${scenario.params[id]}, is kept`)
  return { scenario, dropped }
}
