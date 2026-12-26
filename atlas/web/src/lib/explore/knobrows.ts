// The knobs panel's rows: one layout for Experiments and Parameters (KnobRows.svelte draws it, Zen mode reuses it). A
// filter box; foldable groups with a count (more than FOLD_AT rows: folded at first); a row per target with its slider
// or toggle, ◆ at the model as fitted, its status in words and, where it has options, a ⋯ menu. Pure: the rows of each
// tab from knobs.json and the scenario, the scenario an edit of a row gives (scenario.ts maps it to the model's
// parameters), and the changes in words. A target the model has no knob for is a disabled row that says so, never a
// knob that silently does nothing.
import type { KnobParameter, Knobs, Layer } from '../engine/types'
import { d5Misses, doseScenarios, NEVER, toValues, type Experiment, type Scenario } from './scenario'

/** A group with more rows than this starts folded. */
export const FOLD_AT = 8
/** The positions of a parameter's slider: its bounds mapped to 0 … SPAN. */
const SPAN = 1000
const NOT = 'not in this model'
const FIT: Scenario = { experiments: [], params: {} }

export type Control =
  /** positions min … max; `ref` (◆) is the model as fitted, `band` the profile band, both in positions */
  | { kind: 'slider'; min: number; max: number; step: number; value: number; ref: number; band: [number, number] | null }
  | { kind: 'toggle'; on: boolean }
  /** one action (Preset D5's Apply) */
  | { kind: 'apply'; on: boolean }

export interface KnobRow {
  /** unique in its tab: what an edit names */
  id: string
  /** the row's words */
  label: string
  /** the control's accessible name ("Inhibit GENEP1") */
  name: string
  /** what the filter searches besides the label: ids, names, the group */
  search: string
  control: Control
  /** the status in words: "no change", "80 %", "removed", "kept", "applied", "at bound", "not in this model", … */
  status: string
  /** a slider's value and status, for a screen reader (the status alone says no value unless it changed) */
  valueText?: string
  /** the row differs from the model as fitted */
  changed: boolean
  /** why the row cannot be changed; null when it can */
  disabled: string | null
  /** the row has a ⋯ menu of options */
  more: boolean
  /** a longer description (the row's title) */
  title?: string
  /** a second row of one target ("over τ"), drawn indented */
  sub?: boolean
}

export interface KnobGroup {
  id: string
  label: string
  rows: KnobRow[]
  /** a sentence under the group's rows (what it cannot change), or null */
  note?: string | null
}

export const startsFolded = (g: KnobGroup) => g.rows.length > FOLD_AT

/** The groups and rows a filter finds: every word of it in the group's name or in the row's words, case aside. A group
 *  whose name matches keeps every row; a group without a match is left out; an empty filter keeps everything. */
export function filterGroups(groups: KnobGroup[], query: string): KnobGroup[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return groups
  const hit = (text: string) => words.every((w) => text.includes(w))
  const out: KnobGroup[] = []
  for (const g of groups) {
    if (hit(g.label.toLowerCase())) out.push(g)
    else {
      const rows = g.rows.filter((r) => hit(`${g.label} ${r.label} ${r.search}`.toLowerCase()))
      if (rows.length) out.push({ ...g, rows })
    }
  }
  return out
}

// ------------------------------------------------------------------ experiments
const pct = (f: number) => Math.round(f * 100)
const fmt = (v: number) => String(+v.toPrecision(4))
const slider = (min: number, max: number, step: number, value: number, ref: number, band: [number, number] | null = null): Control => ({ kind: 'slider', min, max, step, value, ref, band })
const unitOf = (k: Knobs) => (k.time_unit ? ` ${k.time_unit}` : '')
/** a step of about a hundredth of the run's span, a power of ten (1 for 240 min) */
const timeStep = (end: number) => 10 ** Math.floor(Math.log10(end / 100))

/** The experiment itself, without the dose response around it. */
const targetOf = (e: Experiment): Experiment => (e.kind === 'dose' ? targetOf(e.of) : e)

/** The target an experiment changes ("inhibit:K1", "withdraw:K1", "d5"): one row (or, for a withdrawal, two). */
export function keyOf(e: Experiment): string {
  const x = targetOf(e)
  switch (x.kind) {
    case 'inhibit':
    case 'knockout':
    case 'withdraw':
      return `${x.kind}:${x.kinase}`
    case 'knockdown':
      return `knockdown:${x.gene}`
    case 'remove':
      return `remove:${x.edge}`
    default:
      return x.kind
  }
}

/** The last experiment of a target (the one that counts: experiments apply in order). */
function lastOf(s: Scenario, key: string): Experiment | null {
  for (let i = s.experiments.length - 1; i >= 0; i--) if (keyOf(s.experiments[i]) === key) return s.experiments[i]
  return null
}

/** The scenario with the target's experiments replaced by `next` (where the first of them was), or removed. */
function put(s: Scenario, key: string, next: Experiment | null): Scenario {
  const first = s.experiments.findIndex((e) => keyOf(e) === key)
  const experiments = s.experiments.flatMap((e, i) => (keyOf(e) !== key ? [e] : i === first && next ? [next] : []))
  if (first < 0 && next) experiments.push(next)
  return { experiments, params: s.params }
}

/** An edge in words: "K1 → GENEA S_5", "T1 → GENEB". */
function edgeLabel(k: Knobs, e: Knobs['edges'][number], name: (id: string) => string): string {
  const site = e.kind === 'kinase-site' ? k.sites.find((x) => x.id === e.to) : undefined
  return `${name(e.from)} → ${site ? `${name(site.gene)} ${site.label ?? site.id}` : name(e.to)}`
}

/** The groups of the Experiments tab (PhosKinTime's experiments), a row per target, from knobs.json and the scenario. */
export function experimentGroups(k: Knobs, s: Scenario, name: (id: string) => string): KnobGroup[] {
  const values = toValues(FIT, k)
  const has = (id: string | null) => id !== null && values.has(id)
  const unit = unitOf(k)
  const ids = (...xs: (string | null)[]) => xs.filter(Boolean).join(' ')

  const fraction = (key: string, ok: boolean, label: string, verb: string, search: string): KnobRow => {
    const e = lastOf(s, key)
    const f = e ? pct((targetOf(e) as { fraction: number }).fraction) : 0
    const dose = e?.kind === 'dose'
    return {
      id: key, label, name: `${verb} ${label}`, search, control: slider(0, 100, 1, f, 0),
      status: !ok ? NOT : dose ? (f ? `${f} %, dose` : 'dose 0 to 100 %') : f ? `${f} %` : 'no change',
      changed: !!e, disabled: ok ? null : NOT, more: ok,
    }
  }
  const toggle = (key: string, ok: boolean, label: string, verb: string, search: string, words: [string, string]): KnobRow => {
    const on = !!lastOf(s, key)
    return { id: key, label, name: `${verb} ${label}`, search, control: { kind: 'toggle', on }, status: !ok ? NOT : words[on ? 1 : 0], changed: on, disabled: ok ? null : NOT, more: false }
  }

  const inhibit = k.kinases.map((x) => fraction(`inhibit:${x.id}`, has(x.inh), name(x.id), 'Inhibit', ids(x.id, x.label)))
  const knockout = k.kinases.map((x) => toggle(`knockout:${x.id}`, has(x.ck), name(x.id), 'Knock out', ids(x.id, x.label), ['kept', 'knocked out']))
  const knockdown = k.genes.map((g) => fraction(`knockdown:${g.id}`, has(g.A), name(g.id), 'Knock down', ids(g.id, g.label)))
  const remove = k.edges.map((e) => {
    const label = edgeLabel(k, e, name)
    return toggle(`remove:${e.param}`, true, label, 'Remove', ids(e.from, e.to, e.param), ['kept', 'removed'])
  })

  // withdraw a stimulus: only a kinase whose drive has a pulse; τ's ◆ is the lifted model's own pulse_tau
  const end = k.t_end
  const withdraw: KnobRow[] = []
  if (end !== null)
    for (const x of k.kinases) {
      if (!has(x.pulse_toff) || !has(x.pulse_tau)) continue
      const e = lastOf(s, `withdraw:${x.id}`) as Extract<Experiment, { kind: 'withdraw' }> | null
      const tauRef = values.get(x.pulse_tau!)!
      const step = timeStep(end)
      withdraw.push(
        {
          id: `withdraw-at:${x.id}`, label: `${name(x.id)} at t`, name: `Withdraw the stimulus of ${name(x.id)}: at t`, search: ids(x.id, x.label),
          control: slider(0, end, step, e ? Math.min(e.toff, end) : end, end), status: e ? `at ${fmt(e.toff)}${unit}` : 'no change', changed: !!e, disabled: null, more: false,
          title: `the time the stimulus of ${name(x.id)} is withdrawn; at the end of the run (◆): not withdrawn`,
        },
        {
          id: `withdraw-tau:${x.id}`, label: 'over τ', sub: true, name: `Withdraw the stimulus of ${name(x.id)}: over τ`, search: ids(x.id, x.label, 'tau'),
          control: slider(0, Math.max(end, tauRef), step, e ? e.tau : tauRef, tauRef),
          status: !e ? 'move ‘at t’ first' : e.tau !== tauRef ? `${fmt(e.tau)}${unit}` : 'no change', changed: !!e && e.tau !== tauRef,
          disabled: e ? null : 'move “at t” first: the stimulus is not withdrawn', more: false,
          title: `the time constant of the drive's return to its baseline; ◆ the model's own value (${fmt(tauRef)}${unit})`,
        },
      )
    }

  // Preset D5: what it cannot change is named, and counted in its status
  const miss = d5Misses(k)
  const n = miss.kinases.length + miss.genes.length
  const nothing = miss.kinases.length === k.kinases.length && miss.genes.length === k.genes.length
  const applied = s.experiments.some((e) => e.kind === 'd5')
  const d5: KnobRow = {
    id: 'd5', label: 'every kinase to 50 %, every gene halved', name: 'Preset D5', search: 'D5 preset', control: { kind: 'apply', on: applied },
    status: nothing ? NOT : `${applied ? 'applied' : 'no change'}${n ? `, ${n} not in this model` : ''}`, changed: applied, disabled: nothing ? NOT : null, more: false,
  }
  const missed = [...miss.kinases.map((id) => `kinase ${name(id)} (no inhibition)`), ...miss.genes.map((id) => `gene ${name(id)} (no fitted A)`)]

  return [
    { id: 'inhibit', label: 'Inhibit a kinase', rows: inhibit, note: null },
    { id: 'knockout', label: 'Knock out a kinase', rows: knockout, note: null },
    { id: 'knockdown', label: 'Knock down a gene', rows: knockdown, note: null },
    { id: 'remove', label: 'Remove an interaction', rows: remove, note: null },
    { id: 'withdraw', label: 'Withdraw a stimulus', rows: withdraw, note: withdraw.length ? null : end === null ? 'The run states no end time.' : 'No kinase of this model has a stimulus to withdraw.' },
    { id: 'd5', label: 'Preset D5', rows: [d5], note: n && !nothing ? `Not in this model, so D5 leaves them as fitted: ${missed.join(', ')}.` : null },
  ]
}

/** The scenario after a row of the Experiments tab is moved (a slider: its position) or switched (a toggle, Apply). A
 *  row the model has no knob for changes nothing. */
export function editExperiment(s: Scenario, k: Knobs, rowId: string, value: number | boolean): Scenario {
  const row = experimentGroups(k, s, String).flatMap((g) => g.rows).find((r) => r.id === rowId)
  if (!row || row.disabled !== null) return s
  const colon = rowId.indexOf(':')
  const [kind, id] = colon < 0 ? [rowId, ''] : [rowId.slice(0, colon), rowId.slice(colon + 1)]
  switch (kind) {
    case 'inhibit':
    case 'knockdown': {
      const fraction = Number(value) / 100
      const e = lastOf(s, rowId)
      // to 0 %: no change; the row's window and dose response go with it
      if (fraction === 0) return put(s, rowId, null)
      const of: Experiment = e ? { ...(targetOf(e) as Extract<Experiment, { kind: 'inhibit' | 'knockdown' }>), fraction } : kind === 'inhibit' ? { kind, kinase: id, fraction } : { kind, gene: id, fraction }
      return put(s, rowId, e?.kind === 'dose' ? { kind: 'dose', of } : of)
    }
    case 'knockout':
      return put(s, rowId, value ? { kind, kinase: id } : null)
    case 'remove':
      return put(s, rowId, value ? { kind, edge: id } : null)
    case 'd5':
      return put(s, 'd5', value ? { kind: 'd5' } : null)
    case 'withdraw-at': {
      const key = `withdraw:${id}`
      const e = lastOf(s, key) as Extract<Experiment, { kind: 'withdraw' }> | null
      if (Number(value) >= (k.t_end ?? NEVER)) return put(s, key, null)
      const tauRef = toValues(FIT, k).get(k.kinases.find((x) => x.id === id)!.pulse_tau!)!
      return put(s, key, { kind: 'withdraw', kinase: id, toff: Number(value), tau: e ? e.tau : tauRef })
    }
    case 'withdraw-tau': {
      const key = `withdraw:${id}`
      const e = lastOf(s, key) as Extract<Experiment, { kind: 'withdraw' }> | null
      return e ? put(s, key, { ...e, tau: Number(value) }) : s
    }
    default:
      return s
  }
}

/** Why a time window t_on … t_off (null: from the start, to the end) is refused, in words, as decode refuses it; null
 *  when it is taken. */
export function windowRefusal(ton: number | null, toff: number | null): string | null {
  if ((ton !== null && !Number.isFinite(ton)) || (toff !== null && !Number.isFinite(toff))) return 'a time must be a number'
  if (ton !== null && ton < 0) return 'the window cannot start before t = 0'
  if (toff !== null && !(toff > (ton ?? 0))) return 'the window must end after it starts'
  return null
}

/** The inhibition of a kinase with its time window t_on … t_off (null: from the start, to the end); a window
 *  windowRefusal refuses, or a kinase that is not inhibited, changes nothing (the same scenario). */
export function withWindow(s: Scenario, kinase: string, ton: number | null, toff: number | null): Scenario {
  const key = `inhibit:${kinase}`
  const e = lastOf(s, key)
  if (!e || windowRefusal(ton, toff) !== null) return s
  const of = { ...(targetOf(e) as Extract<Experiment, { kind: 'inhibit' }>) }
  if (ton === null || ton === 0) delete of.ton
  else of.ton = ton
  if (toff === null) delete of.toff
  else of.toff = toff
  return put(s, key, e.kind === 'dose' ? { kind: 'dose', of } : of)
}

/** The dose response of an inhibition or knockdown row on or off. One at a time: switching one on takes it off any
 *  other row. Off, a row at 0 % is no change. */
export function withDose(s: Scenario, rowId: string, on: boolean): Scenario {
  const e = lastOf(s, rowId)
  if (!on) {
    if (e?.kind !== 'dose') return s
    const of = targetOf(e) as { fraction: number }
    return put(s, rowId, of.fraction === 0 ? null : targetOf(e))
  }
  if (e?.kind === 'dose') return s
  const [kind, id] = [rowId.slice(0, rowId.indexOf(':')), rowId.slice(rowId.indexOf(':') + 1)]
  const of: Experiment | null = e ?? (kind === 'inhibit' ? { kind, kinase: id, fraction: 0 } : kind === 'knockdown' ? { kind, gene: id, fraction: 0 } : null)
  if (!of) return s
  const others: Scenario = { experiments: s.experiments.flatMap((x) => (x.kind !== 'dose' ? [x] : (x.of as { fraction: number }).fraction === 0 ? [] : [x.of])), params: s.params }
  return put(others, rowId, { kind: 'dose', of })
}

/** The doses of a dose response that are simulated: that row alone on the model as fitted (doseScenarios) at 25, 50,
 *  75 and 100 %. Dose 0 % is the model as fitted: never simulated, never drawn. */
export function doseRuns(dose: Experiment, k: Knobs): { fraction: number; scenario: Scenario }[] {
  return doseScenarios(dose, k)
    .map((scenario) => ({ fraction: (scenario.experiments[0] as { fraction: number }).fraction, scenario }))
    .filter((d) => d.fraction > 0)
}

/** The experiment whose dose response is drawn (the first one), or null. */
export const doseOf = (s: Scenario): Extract<Experiment, { kind: 'dose' }> | null => (s.experiments.find((e) => e.kind === 'dose') as Extract<Experiment, { kind: 'dose' }> | undefined) ?? null

/** A dose response's row in words, as the cards name its lines ("K1 inhibited, dose 25 %"): its target, and an
 *  inhibition's time window ("K1 inhibited from t = 30 to 60 min"). */
export function doseRowWords(dose: Experiment, k: Knobs, name: (id: string) => string): string {
  const x = targetOf(dose)
  const unit = unitOf(k)
  if (x.kind === 'knockdown') return `${name(x.gene)} knocked down`
  if (x.kind !== 'inhibit') return keyOf(x)
  const window = x.ton === undefined && x.toff === undefined ? ''
    : x.toff === undefined || x.toff >= NEVER ? ` from t = ${fmt(x.ton ?? 0)}${unit} on`
      : ` from t = ${fmt(x.ton ?? 0)} to ${fmt(x.toff)}${unit}`
  return `${name(x.kinase)} inhibited${window}`
}

/** What a dose response's runs (doseRuns: that row alone on the model as fitted at 25 … 100 %) depend on: the row and
 *  its time window, never the row's own fraction or any other change; the page keeps the runs while this holds. */
export function doseRunKey(dose: Experiment): string {
  const x = targetOf(dose)
  return JSON.stringify(x.kind === 'inhibit' ? [keyOf(x), x.ton ?? null, x.toff ?? null] : [keyOf(x)])
}

// ------------------------------------------------------------------ parameters
const LAYERS: [Layer | null, string][] = [['kinase', 'Kinase'], ['phospho', 'Phosphorylation'], ['mrna', 'mRNA'], ['protein', 'Protein'], [null, 'No layer stated']]

/** PhosKinTime's status of a fitted parameter (networkmodel/utils.py) in words; null for an interior estimate. */
function statusWords(status: string | null): string | null {
  if (!status || status === 'interior') return null
  if (status === 'at_bound') return 'at bound'
  if (status.startsWith('fixed')) return 'fixed'
  if (status.endsWith('resolvable_rate')) return 'not resolved'
  return status.replace(/_/g, ' ')
}

/** A parameter's slider: its bounds mapped to 0 … SPAN, on a log scale when they are positive and a decade or more
 *  apart. The ends are the bounds themselves; between them a value keeps 4 digits, within the bounds. */
function scaleOf(p: KnobParameter): { pos: (v: number) => number; value: (pos: number) => number } | null {
  const lo = p.lower, hi = p.upper
  if (lo === null || hi === null || !(hi > lo)) return null
  const log = lo > 0 && hi / lo >= 10
  const clampPos = (x: number) => Math.min(SPAN, Math.max(0, Math.round(x)))
  return {
    pos: (v) => clampPos(log ? (SPAN * Math.log(v / lo)) / Math.log(hi / lo) : (SPAN * (v - lo)) / (hi - lo)),
    value: (pos) => {
      if (pos <= 0) return lo
      if (pos >= SPAN) return hi
      const v = log ? lo * (hi / lo) ** (pos / SPAN) : lo + ((hi - lo) * pos) / SPAN
      return Math.min(hi, Math.max(lo, +v.toPrecision(4)))
    },
  }
}

/** Why a parameter cannot be changed here; null when it can. */
function lockedWhy(p: KnobParameter): string | null {
  if (p.sbml_id === null) return NOT
  if (p.value === null) return 'no fitted value'
  if (!p.used) return 'not used by the model'
  if (p.lower === null || p.upper === null) return 'the run states no bounds'
  if (!(p.upper > p.lower)) return 'fixed: its bounds are equal'
  return null
}

/** The groups of the Parameters tab: every row of the run's parameters table (knobs.json parameters), by layer. */
export function parameterGroups(k: Knobs, s: Scenario, name: (id: string) => string): KnobGroup[] {
  const words = (inner: string) => {
    const site = k.sites.find((x) => x.id === inner)
    return site ? `${name(site.gene)} ${site.label ?? ''}` : name(inner)
  }
  const rowOf = (p: KnobParameter): KnobRow => {
    const label = p.label ?? p.id
    const locked = lockedWhy(p)
    const sc = scaleOf(p)
    const current = p.sbml_id !== null && Object.hasOwn(s.params, p.sbml_id) ? s.params[p.sbml_id] : undefined
    const ref = sc && p.value !== null ? sc.pos(p.value) : 0
    const band: [number, number] | null = sc && p.profile_lower !== null && p.profile_upper !== null ? [sc.pos(p.profile_lower), sc.pos(p.profile_upper)] : null
    const inner = [...label.matchAll(/\[([^\]]+)\]/g)].map((m) => words(m[1]))
    const status = current !== undefined ? fmt(current) : locked === NOT ? NOT : locked?.startsWith('fixed') ? 'fixed' : (locked ?? statusWords(p.status) ?? 'no change')
    const fitted = p.value === null ? 'no fitted value' : `fitted ${fmt(p.value)}`
    const bounds = p.lower === null || p.upper === null ? 'no bounds stated' : `bounds ${fmt(p.lower)} … ${fmt(p.upper)}`
    const profile = p.profile_lower !== null && p.profile_upper !== null ? `; profile ${fmt(p.profile_lower)} … ${fmt(p.profile_upper)}` : ''
    return {
      id: `param:${p.id}`, label, name: label, search: [p.id, p.sbml_id, p.group, p.layer, ...inner].filter(Boolean).join(' '),
      valueText: current !== undefined ? status : `${p.value === null ? 'no fitted value' : fmt(p.value)}, ${status}`,
      control: slider(0, SPAN, 1, current !== undefined && sc ? sc.pos(current) : ref, ref, band), status, changed: current !== undefined, disabled: locked, more: false,
      title: `${label}: ${fitted}, ${bounds}${profile}${p.identifiability_label ? `; ${p.identifiability_label}` : ''}${sc && p.lower! > 0 && p.upper! / p.lower! >= 10 ? '; the slider is logarithmic' : ''}`,
    }
  }
  return LAYERS.flatMap(([layer, label]) => {
    const rows = k.parameters.filter((p) => p.layer === layer).map(rowOf)
    return rows.length ? [{ id: `layer:${layer ?? 'none'}`, label, rows, note: null }] : []
  })
}

/** The scenario after a parameter's slider moves to `pos`: its value clamped to the bounds; on the ◆, no change. A
 *  parameter that cannot change here changes nothing. */
export function editParameter(s: Scenario, k: Knobs, rowId: string, pos: number): Scenario {
  const p = k.parameters.find((x) => `param:${x.id}` === rowId)
  const sc = p ? scaleOf(p) : null
  if (!p || !sc || lockedWhy(p) !== null) return s
  const params = { ...s.params }
  if (pos === sc.pos(p.value!)) delete params[p.sbml_id!]
  else params[p.sbml_id!] = sc.value(pos)
  return { experiments: s.experiments, params }
}

// ------------------------------------------------------------------ changes
export interface ChangeItem {
  key: string
  /** the change in words */
  text: string
  /** the scenario without it (its reset) */
  without: Scenario
}

/** Every change of the scenario in words, parameters first, each with the scenario without it. */
export function changeItems(s: Scenario, k: Knobs, name: (id: string) => string): ChangeItem[] {
  const unit = unitOf(k)
  const time = (v: number) => `${fmt(v)}${unit}`
  const words = (e: Experiment): string => {
    switch (e.kind) {
      case 'inhibit': {
        const window = e.ton === undefined && e.toff === undefined ? ''
          : e.toff === undefined || e.toff >= NEVER ? ` · from t = ${time(e.ton ?? 0)} on`
            : ` · from t = ${fmt(e.ton ?? 0)} to ${time(e.toff)}`
        return `Inhibit ${name(e.kinase)} · ${pct(e.fraction)} %${window}`
      }
      case 'knockout':
        return `Knock out ${name(e.kinase)}`
      case 'knockdown':
        return `Knock down ${name(e.gene)} · ${pct(e.fraction)} %`
      case 'remove': {
        const edge = k.edges.find((x) => x.param === e.edge)
        return `Remove ${edge ? edgeLabel(k, edge, name) : e.edge}`
      }
      case 'withdraw':
        return `Withdraw the stimulus of ${name(e.kinase)} at t = ${time(e.toff)}, over τ = ${time(e.tau)}`
      case 'dose':
        return `${words(e.of)} · dose response 0 to 100 %`
      case 'd5':
        return 'Preset D5: every kinase to 50 %, every gene halved'
    }
  }
  const params = Object.keys(s.params).map((id): ChangeItem => {
    const p = k.parameters.find((x) => x.sbml_id === id)
    const rest = { ...s.params }
    delete rest[id]
    return { key: `set:${id}`, text: `${p ? (p.label ?? p.id) : id}: ${p?.value === null || p?.value === undefined ? 'no fitted value' : fmt(p.value)} → ${fmt(s.params[id])}`, without: { experiments: s.experiments, params: rest } }
  })
  const experiments = s.experiments.map((e, i): ChangeItem => ({ key: `${i}:${keyOf(e)}`, text: words(e), without: { experiments: s.experiments.filter((_, j) => j !== i), params: s.params } }))
  return [...params, ...experiments]
}
