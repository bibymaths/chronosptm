<!-- chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/panels/shared/ResidualDiag.svelte; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md. -->
<script lang="ts">
  import { usePanelState } from '../../ui/panelState'
  import { untrack } from 'svelte'
  import { app } from '../../ui/state.svelte'
  import { Plot, Dot, Line, RectY, RuleY } from '../../plot'
  import type { PanelProps } from '../types'
  import { gofPoints, type GofPoint } from '../../derive/trajectories'
  import { acf, pooledAcf, qq } from '../../transforms/residuals'
  import { smoothDensity1d } from '../../transforms/kde'
  import { mean, std } from '../../transforms/stats'
  import { histogram, layerLabel, CANVAS_MIN } from '../common'
  import Loading from '../Loading.svelte'

  let { bundle, report }: PanelProps = $props()
  const ps = usePanelState(untrack(() => bundle))
  let points = $state.raw<GofPoint[] | null>(null)
  let scope = $state(ps.get('scope', 'all'))
  $effect(() => ps.set('scope', scope))
  $effect(() => {
    bundle.table('trajectories').then((t) => (points = gofPoints(t)))
  })
  const layers = $derived([...new Set((points ?? []).map((p) => p.layer))])
  const states = $derived([...new Set((points ?? []).filter((p) => !app.ctx.protein || p.protein === app.ctx.protein).map((p) => p.state))])
  const single = $derived(scope.startsWith('state:') ? scope.slice(6) : null)
  const sel = $derived((points ?? []).filter((p) => (scope === 'all' ? true : single ? p.state === single : p.layer === scope.slice(6))))
  const resid = $derived(sel.map((p) => p.resid))
  const series = $derived.by(() => {
    const m = new Map<string, GofPoint[]>()
    for (const p of sel) (m.get(p.state) ?? m.set(p.state, []).get(p.state)!).push(p)
    return [...m.values()].map((s) => s.sort((a, b) => a.time - b.time).map((p) => p.resid))
  })
  const nlags = $derived(Math.max(1, Math.min(10, Math.max(0, ...series.map((s) => s.length)) - 1)))
  const bars = $derived(
    single && series[0]
      ? acf(series[0], nlags).filter((r) => r.lag > 0)
      : pooledAcf(series, nlags).map((r) => ({ lag: r.lag, acf: r.acf, band: 1.96 / Math.sqrt(r.pairs) })),
  )
  const q = $derived(qq(resid))
  const qline = $derived.by(() => {
    if (!q.points.length || !Number.isFinite(q.line.slope)) return []
    const a = q.points[0].theoretical, b = q.points[q.points.length - 1].theoretical
    return [a, b].map((x) => ({ x, y: q.line.intercept + q.line.slope * x }))
  })
  const bins = $derived(Math.min(30, Math.max(5, Math.ceil(Math.sqrt(resid.length)))))
  const hist = $derived(histogram(resid, bins))
  const density = $derived.by(() => {
    if (resid.length < 3 || !hist.length) return []
    const d = smoothDensity1d(resid)
    const peak = Math.max(...hist.map((h) => h.count))
    return d.x.map((x, i) => ({ x, y: d.density[i] * peak }))
  })
  const lag1 = $derived(bars.find((b) => b.lag === 1)?.acf)
  $effect(() => {
    report.rows = [...sel.map((p) => ({ kind: 'residual', state: p.state, layer: p.layer, time: p.time, value: p.resid })), ...bars.map((b) => ({ kind: 'autocorrelation', lag: b.lag, value: b.acf, band: b.band, state: null, layer: null, time: null }))]
    report.notes = [
      single
        ? 'Autocorrelation of this state’s residuals (pred − obs) as statsmodels computes it, with its Bartlett band (α = 0.03).'
        : 'Autocorrelation pooled over the states, residuals not demeaned (as PhosKinTime’s lag-1 estimate behind n_eff, KNOWN_ISSUES N36); band ±1.96/√pairs, approximate.',
      'A lag is one step of the time grid, which is not evenly spaced. Q-Q: normal quantiles with the line mean + sd × quantile. Histogram with the viewer’s KDE scaled to the tallest bar.',
    ]
  })
</script>

{#if !points}<Loading />{:else}
  <label>Residuals of <select value={scope} onchange={(e) => (scope = e.currentTarget.value)} data-testid="resid-scope">
    <option value="all">all states</option>
    {#each layers as l}<option value={`layer:${l}`}>layer {layerLabel(bundle, l)}</option>{/each}
    {#each states as s}<option value={`state:${s}`}>{s}</option>{/each}
  </select></label>
  <p data-testid="resid-summary">n = {resid.length} · mean {mean(resid).toFixed(4)} · sd {std(resid, 1).toFixed(4)} · lag-1 autocorrelation {lag1 === undefined || !Number.isFinite(lag1) ? 'n/a' : lag1.toFixed(2)}</p>
  <div class="three">
    <Plot height={220} marginLeft={44} grid x={{ label: 'residual (pred − obs)' }} y={{ label: 'count' }}>
      <RectY data={hist} x1="x1" x2="x2" y1={0} y2="count" fill="#9ecae1" stroke="white" />
      <Line data={density} x="x" y="y" stroke="#08519c" />
    </Plot>
    <Plot zoom="qq" height={220} marginLeft={52} grid inset={6} x={{ label: 'normal quantile' }} y={{ label: 'residual quantile' }}>
      <Line data={qline} x="x" y="y" stroke="#d62728" />
      <Dot canvas={q.points.length > CANVAS_MIN} data={q.points} x="theoretical" y="sample" r={2.5} fill="#3182bd" />
    </Plot>
    <Plot zoom="acf" height={220} marginLeft={48} grid inset={6} x={{ label: 'lag (grid steps)' }} y={{ label: 'autocorrelation' }}>
      <RuleY y={0} stroke="var(--pkv-ink)" />
      <Line data={bars} x="lag" y="band" stroke="#999" strokeDasharray="4 3" />
      <Line data={bars} x="lag" y={(d: any) => -d.band} stroke="#999" strokeDasharray="4 3" />
      <Dot data={bars} x="lag" y="acf" r={4} fill="#08519c" />
    </Plot>
  </div>
{/if}
<style>p { margin: 4px 0; font-size: var(--pkv-text-sm); } .three { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }</style>
