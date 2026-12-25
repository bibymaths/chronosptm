<!-- chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/panels/networkmodel/Identifiability.svelte; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md. -->
<script lang="ts">
  import { Plot, RuleY, Dot, Text, getExportMode } from '../../plot'
  import type { PanelProps } from '../types'
  import type { Table } from '../../model/types'
  import { has, num, str } from '../../transforms/table'
  import { hasLabels, parameterIdentifiability, summarise, type ParameterIdentifiability } from '../../derive/identifiability'
  import { fmt, groupLabel, paramLabel } from '../common'
  import Loading from '../Loading.svelte'

  const PAGE = 40

  let { bundle, report }: PanelProps = $props()
  // a figure carries the plot and its key (the panel description is the caption); the table is in the CSV
  const exporting = !!getExportMode()
  let params = $state.raw<ParameterIdentifiability[] | null>(null)
  let metrics = $state.raw<Table | null>(null)
  let group = $state('')
  let page = $state(0)
  $effect(() => {
    bundle.table('parameters').then((t) => (params = parameterIdentifiability(t)))
    if (bundle.hasTable('metrics')) bundle.table('metrics').then((t) => (metrics = t))
  })

  const recorded = $derived(!!params && hasLabels(params))
  const sum = $derived(params ? summarise(params) : null)
  const groups = $derived(params ? ([...new Set(params.map((p) => p.group).filter(Boolean))] as string[]) : [])
  const inGroup = $derived((params ?? []).filter((p) => !group || p.group === group))
  const pages = $derived(Math.max(1, Math.ceil(inGroup.length / PAGE)))
  const shown = $derived(inGroup.slice(Math.min(page, pages - 1) * PAGE, (Math.min(page, pages - 1) + 1) * PAGE))

  // data term at the fitted values against the data-only optimum, in units of the profile threshold
  const gap = $derived.by(() => {
    if (!metrics) return null
    const M = str(metrics, 'metric'), V = num(metrics, 'value')
    // run-level values: rows without a condition (schema 1.2 adds per-condition sets)
    const C = has(metrics, 'condition') ? str(metrics, 'condition') : null
    const get = (name: string) => {
      const i = M.findIndex((m, j) => m === name && (!C || C[j] === null))
      return i >= 0 && Number.isFinite(V[i]) ? V[i] : null
    }
    const fit = get('data_objective_at_fit'), best = get('data_only_optimum'), thr = get('profile_threshold')
    return fit === null || best === null || !thr ? null : (fit - best) / thr
  })

  const interval = (p: ParameterIdentifiability) => {
    const end = (side: 'lower' | 'upper') => {
      const kind = side === 'lower' ? p.lowerEnd : p.upperEnd
      const v = side === 'lower' ? p.profileLower : p.profileUpper
      if (kind === 'limit' && v !== null) return fmt(v)
      return kind === 'none' ? `no ${side} limit` : `${side} side not assessed`
    }
    return p.lowerEnd === 'unknown' && p.upperEnd === 'unknown' ? 'not assessed' : `${end('lower')} … ${end('upper')}`
  }
  const outside = (p: ParameterIdentifiability) =>
    (p.lowerEnd === 'limit' && p.profileLower !== null && p.value < p.profileLower) || (p.upperEnd === 'limit' && p.profileUpper !== null && p.value > p.profileUpper)

  const marks = $derived.by(() => {
    const solid: { y: string; x1: number; x2: number }[] = [], open: typeof solid = [], caps: { y: string; x: number }[] = []
    for (const p of shown) {
      const y = paramLabel(bundle, p.name)
      const anchor = p.valueDataOnly ?? p.value
      for (const [kind, end, box] of [[p.lowerEnd, p.profileLower, p.boxLower], [p.upperEnd, p.profileUpper, p.boxUpper]] as const) {
        if (kind === 'limit' && end !== null) {
          solid.push({ y, x1: Math.min(end, anchor), x2: Math.max(end, anchor) })
          caps.push({ y, x: end })
        } else if (kind === 'none' && box !== null) open.push({ y, x1: Math.min(box, anchor), x2: Math.max(box, anchor) })
      }
    }
    const point = (p: ParameterIdentifiability, x: number) => ({ y: paramLabel(bundle, p.name), x })
    return {
      solid, open, caps,
      estimates: shown.filter((p) => p.isEstimate).map((p) => point(p, p.value)),
      others: shown.filter((p) => !p.isEstimate).map((p) => point(p, p.value)),
      dataOnly: shown.filter((p) => p.valueDataOnly !== null).map((p) => point(p, p.valueDataOnly!)),
    }
  })
  const logX = $derived(shown.every((p) => [p.value, p.valueDataOnly, p.profileLower, p.profileUpper, p.boxLower].every((v) => v === null || v > 0)))

  $effect(() => {
    report.rows = (params ?? []).map((p) => ({
      name: p.name, group: p.group, identifiability_label: p.label, status: p.status, estimate: p.isEstimate,
      value: p.value, value_data_only: p.valueDataOnly, profile_lower: p.profileLower, profile_upper: p.profileUpper,
      lower_end: p.lowerEnd, upper_end: p.upperEnd,
    }))
    report.notes = ['Labels come from data-only profile likelihoods (prior off) and are shown as the bundle writes them; only “estimate (two-sided)” is an estimate, and not when the fitted value is set by the prior. Filled dot: fitted value of an estimate; open dot: fitted value that is not an estimate; cross: data-only optimum. Solid line with an end bar: an interval limit. Dashed line: no limit on that side (it runs to the optimiser bound). No line: that side was not assessed. Intervals can be too narrow where the profile search missed a valley.']
  })
</script>

{#if !params || !sum}<Loading />{:else if !recorded}
  <p data-testid="ident-summary">This run recorded no identifiability labels (no profile likelihoods).</p>
{:else}
  {#if !exporting}
  <p data-testid="ident-summary"><b>{sum.estimates} of {sum.total} parameters are estimates.</b>
    {#if sum.setByPrior}{sum.setByPrior} fitted {sum.setByPrior === 1 ? 'value is' : 'values are'} set by the prior.{/if}
    {sum.counts.map((c) => `${c.kind}: ${c.n}`).join(' · ')}</p>
  {#if gap !== null}
    <p class="gap" class:warn={gap > 1} data-testid="ident-gap">The data term at the fit is above the data-only optimum by {gap.toFixed(2)} × the profile threshold{gap > 1 ? ': the prior holds the fit outside the region the data support.' : '.'}</p>
  {/if}
  <div class="controls">
    {#if groups.length > 1}<label>Group <select value={group} onchange={(e) => { group = e.currentTarget.value; page = 0 }}><option value="">all</option>{#each groups as g}<option value={g}>{groupLabel(bundle, g)}</option>{/each}</select></label>{/if}
    {#if pages > 1}
      <button disabled={page === 0} onclick={() => page--}>Previous</button>
      <span>page {Math.min(page, pages - 1) + 1} of {pages}</span>
      <button disabled={page >= pages - 1} onclick={() => page++}>Next</button>
    {/if}
  </div>
  {/if}
  <Plot zoom="main" height={18 * shown.length + 70} marginLeft={150} grid x={{ type: logX ? 'log' : 'linear', label: logX ? 'value (log scale)' : 'value' }} y={{ type: 'band', domain: shown.map((p) => paramLabel(bundle, p.name)).reverse(), label: '' }}>
    <RuleY data={marks.open} y="y" x1="x1" x2="x2" stroke="#8a8f98" strokeDasharray="3 3" />
    <RuleY data={marks.solid} y="y" x1="x1" x2="x2" stroke="#1f4e8c" strokeWidth={2} />
    <Text data={marks.caps} x="x" y="y" text={() => '|'} fill="#1f4e8c" />
    <Dot data={marks.estimates} x="x" y="y" r={4} fill="#1f4e8c" stroke="#1f4e8c" />
    <Dot data={marks.others} x="x" y="y" r={4} fill="white" stroke="#b2601d" strokeWidth={1.5} />
    <Dot data={marks.dataOnly} x="x" y="y" r={4} symbol="times" stroke="#222" />
  </Plot>
  {#if !exporting}
  <div class="scroll">
    <table aria-label="Identifiability per parameter">
      <thead><tr><th scope="col">Parameter</th><th scope="col">Label</th><th scope="col">Status</th><th scope="col">Fitted value</th><th scope="col">Data-only optimum</th><th scope="col">Data-only interval</th></tr></thead>
      <tbody>
        {#each shown as p (p.name)}
          <tr data-parameter={p.name} data-estimate={p.isEstimate}>
            <th scope="row">{paramLabel(bundle, p.name)}</th>
            <td><span class="chip" class:est={p.isEstimate}>{p.isEstimate ? 'estimate' : 'not an estimate'}</span> {p.label ?? 'not recorded'}</td>
            <td>{p.status ?? ''}</td>
            <td>{fmt(p.value)}{#if outside(p)} <span class="out">outside the interval</span>{/if}</td>
            <td>{p.valueDataOnly === null ? 'n/a' : fmt(p.valueDataOnly)}</td>
            <td data-testid="ident-interval">{interval(p)}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
  {/if}
{/if}

<style>
  p { margin: 0 0 6px; font-size: var(--pkv-text-sm); }
  .gap.warn { background: var(--pkv-warn-bg); color: var(--pkv-warn-ink); padding: 4px 8px; border-radius: 4px; }
  .controls { display: flex; gap: 8px; align-items: center; font-size: var(--pkv-text-sm); }
  .scroll { overflow-x: auto; }
  table { border-collapse: collapse; font-size: var(--pkv-text-sm); width: 100%; }
  th, td { padding: 3px 8px; border-bottom: 1px solid var(--pkv-border); text-align: left; vertical-align: top; }
  .chip { display: inline-block; padding: 0 6px; border-radius: 999px; background: var(--pkv-warn-bg); color: var(--pkv-warn-ink); font-size: var(--pkv-text-xs); }
  .chip.est { background: var(--pkv-ok-bg); color: var(--pkv-ok-ink); }
  .out { color: var(--pkv-warn-ink); background: var(--pkv-warn-bg); border-radius: 4px; padding: 0 4px; font-size: var(--pkv-text-xs); }
</style>
