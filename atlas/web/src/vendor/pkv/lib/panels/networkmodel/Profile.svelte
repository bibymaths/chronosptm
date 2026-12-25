<!-- chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/panels/networkmodel/Profile.svelte; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md. -->
<script lang="ts">
  import { Plot, Line, Dot, RuleX, RuleY } from '../../plot'
  import type { PanelProps } from '../types'
  import type { Table } from '../../model/types'
  import { num, str } from '../../transforms/table'
  import { parameterIdentifiability, type ParameterIdentifiability } from '../../derive/identifiability'
  import { fmt, paramLabel } from '../common'
  import Loading from '../Loading.svelte'

  const PAGE = 6

  let { bundle, report }: PanelProps = $props()
  let t = $state.raw<Table | null>(null)
  let ident = $state.raw<ParameterIdentifiability[]>([])
  let page = $state(0)
  $effect(() => {
    bundle.table('profile_likelihood').then((x) => (t = x))
    if (bundle.hasTable('parameters')) bundle.table('parameters').then((x) => (ident = parameterIdentifiability(x)))
  })
  const rows = $derived.by(() => {
    if (!t) return []
    const N = str(t, 'name'), G = num(t, 'grid_value'), D = num(t, 'delta'), SP = str(t, 'space'), ST = str(t, 'statistic')
    const SIDE = t.columns.side ? str(t, 'side') : null, CS = t.columns.convergence_status ? str(t, 'convergence_status') : null
    const TH = t.columns.threshold ? num(t, 'threshold') : null
    return Array.from({ length: t.rows }, (_, i) => ({ name: N[i]!, parameter: paramLabel(bundle, N[i]!), grid: G[i], delta: Number.isFinite(D[i]) ? D[i] : null, space: SP[i], statistic: ST[i], side: SIDE?.[i] ?? null, convergence: CS?.[i] ?? null, threshold: TH && Number.isFinite(TH[i]) ? TH[i] : null }))
  })
  /** contract 1.1: the bundle states the threshold and each refit's convergence */
  const has11 = $derived(rows.some((r) => r.threshold !== null))
  const names = $derived([...new Set(rows.map((r) => r.name))])
  const pages = $derived(Math.max(1, Math.ceil(names.length / PAGE)))
  const first = $derived(Math.min(page, pages - 1) * PAGE)
  const shownNames = $derived(names.slice(first, first + PAGE))
  const shown = $derived(rows.filter((r) => shownNames.includes(r.name)))
  const space = $derived([...new Set(rows.map((r) => r.space))].join(', '))
  const stat = $derived([...new Set(rows.map((r) => r.statistic))].join(', '))
  const thresholds = $derived([...new Set(rows.map((r) => r.threshold).filter((v): v is number => v !== null))])
  const failed = $derived(rows.filter((r) => r.delta === null).length)
  const logX = $derived(has11 && space === 'physical' && rows.every((r) => r.grid > 0))

  const first_ = <T,>(xs: T[], key: (x: T) => string) => [...new Map(xs.map((x) => [key(x), x])).values()]
  const thresholdRules = $derived(first_(shown.filter((r) => r.threshold !== null), (r) => r.name))
  const info = $derived(shownNames.map((n) => ident.find((p) => p.name === n)).filter((p): p is ParameterIdentifiability => !!p))
  const vlines = $derived.by(() => {
    const limits: { parameter: string; x: number }[] = [], fitted: typeof limits = [], dataOnly: typeof limits = []
    for (const p of info) {
      const parameter = paramLabel(bundle, p.name)
      if (p.lowerEnd === 'limit' && p.profileLower !== null) limits.push({ parameter, x: p.profileLower })
      if (p.upperEnd === 'limit' && p.profileUpper !== null) limits.push({ parameter, x: p.profileUpper })
      fitted.push({ parameter, x: p.value })
      if (p.valueDataOnly !== null) dataOnly.push({ parameter, x: p.valueDataOnly })
    }
    return { limits, fitted, dataOnly }
  })

  $effect(() => {
    report.rows = rows
    if (!has11) {
      report.notes = [`x: grid in “${space}” and y: “${stat}”, as stated by the bundle. PhosKinTime’s profile grid is a linspace in raw softplus space and its delta is an MSE difference, not −2 log L (KNOWN_ISSUES N13), so no χ² threshold is drawn.`]
      return
    }
    const threshold = thresholds.length === 1 ? `Threshold ${fmt(thresholds[0], 5)} on Δ (dashed horizontal line), as the bundle states it` : 'The dashed horizontal line is each parameter’s threshold, as the bundle states it'
    report.notes = [
      `Data-only profiles; x: “${space}” parameter value, y: “${stat}”. ${threshold}${stat.includes('delta_data_objective') ? '; for this statistic it is approximate (Gaussian approximation, KNOWN_ISSUES N6)' : ''}.`,
      'Vertical lines: fitted value (solid), data-only optimum (dotted), interval limits (dashed). A side without a dashed line has no limit or was not assessed. Open triangles: near-converged refits.',
      ...(failed ? [`${failed} ${failed === 1 ? 'refit' : 'refits'} did not converge: no Δ value, so not drawn (the line has a gap).`] : []),
    ]
  })
</script>

{#if !t}<Loading />{:else}
  {#if pages > 1}
    <div class="controls">
      <button disabled={first === 0} onclick={() => page--}>Previous</button>
      <span data-testid="profile-page">parameters {first + 1}–{first + shownNames.length} of {names.length}</span>
      <button data-testid="profile-next" disabled={first + PAGE >= names.length} onclick={() => page++}>Next</button>
    </div>
  {/if}
  <Plot zoom="main" height={236} marginTop={44} grid fx={{ label: '', domain: shownNames.map((n) => paramLabel(bundle, n)) }} x={{ type: logX ? 'log' : 'linear', label: `grid value (${space})` }} y={{ label: `Δ objective (${stat})` }}>
    {#if has11}
      <RuleY data={thresholdRules} y="threshold" fx="parameter" stroke="#555" strokeDasharray="5 3" />
      <RuleX data={vlines.fitted} x="x" fx="parameter" stroke="#1f4e8c" />
      <RuleX data={vlines.dataOnly} x="x" fx="parameter" stroke="#222" strokeDasharray="1 3" />
      <RuleX data={vlines.limits} x="x" fx="parameter" stroke="#b2601d" strokeDasharray="5 3" />
    {/if}
    <Line data={shown} x="grid" y="delta" fx="parameter" stroke="#d95f02" />
    <Dot data={shown.filter((r) => r.convergence !== 'near_converged')} x="grid" y="delta" fx="parameter" symbol="times" stroke="#d95f02" r={3} />
    {#if has11}<Dot data={shown.filter((r) => r.convergence === 'near_converged')} x="grid" y="delta" fx="parameter" symbol="triangle" stroke="#d95f02" fill="white" r={4} />{/if}
  </Plot>
  {#if info.some((p) => p.label)}
    <ul class="labels">{#each info as p (p.name)}<li><b>{paramLabel(bundle, p.name)}</b>: {p.label ?? 'not recorded'}{p.isEstimate ? '' : ' (not an estimate)'}</li>{/each}</ul>
  {/if}
{/if}

<style>
  .controls { display: flex; gap: 8px; align-items: center; font-size: var(--pkv-text-sm); }
  .labels { font-size: var(--pkv-text-sm); margin: 4px 0 0; padding-left: 18px; }
</style>
