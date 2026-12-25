<script lang="ts">
  // One ptmcurve series: the observations ptmcurve used (points), its stored posterior (mean ± 1 sd), and, when the
  // visitor moves ℓ, ptmcurve's own posterior recomputed in the browser at that ℓ (dashed). All "derived (ptmcurve)"
  // except the observations, which are "measured (as ptmcurve read it)".
  import { Plot, Line, AreaY, Dot } from '../../vendor/pkv/lib/plot'
  import type { PanelReport } from '../../vendor/pkv/lib/panels/types'
  import type { CurveRow } from '../data/types'
  import type { PosteriorPoint } from '../posterior/ptmcurve'
  import { segments } from './segments'

  let { stored, recomputed, obs, ell, fitted, valueType, report }: { stored: CurveRow[]; recomputed: PosteriorPoint[] | null; obs: Record<string, any>[]; ell: number; fitted: number; valueType: string | null; report: PanelReport } = $props()
  const S = 'derived (ptmcurve), stored: mean ± 1 sd'
  const Rn = $derived(`derived (ptmcurve), recomputed in the browser at ℓ = ${ell.toPrecision(4)}`)
  const band = $derived(segments(stored.map((r) => ({ ...r, series: S, lo: r.mean !== null && r.sd !== null ? r.mean - r.sd : null, hi: r.mean !== null && r.sd !== null ? r.mean + r.sd : null })), 'time_min', 'lo', 'series').filter((r) => r.hi !== null))
  const line = $derived(segments(stored.map((r) => ({ ...r, series: S })), 'time_min', 'mean', 'series'))
  const rec = $derived(recomputed && Math.abs(ell / fitted - 1) > 1e-3 ? recomputed.map((p) => ({ t: p.t, mean: p.mean, lo: p.mean - p.sd, hi: p.mean + p.sd, series: Rn })) : [])
  const pts = $derived(obs.filter((o) => o.value !== null).map((o) => ({ ...o, series: `measured (as ptmcurve read it)${o.used === false ? ', not used' : ''}` })))
  $effect(() => {
    report.rows = [
      ...obs.map((o) => ({ kind: 'measured (as ptmcurve read it)', time_min: o.time_min, value: o.value, used: o.used, mean: null, sd: null, length_scale: null })),
      ...stored.map((r) => ({ kind: 'derived (ptmcurve), stored', time_min: r.time_min, value: null, used: null, mean: r.mean, sd: r.sd, length_scale: fitted })),
      ...rec.map((r) => ({ kind: 'derived (ptmcurve), recomputed in the browser', time_min: r.t, value: null, used: null, mean: r.mean, sd: r.hi - r.mean, length_scale: ell })),
    ]
  })
</script>

<Plot zoom="source" marginLeft={48} height={280} grid x={{ label: 'time (min)' }} y={{ label: valueType ?? 'value type not stated' }} color={{ legend: true }}>
  <AreaY data={band} x="time_min" y1="lo" y2="hi" z="_seg" fill="series" fillOpacity={0.2} />
  <Line data={line} x="time_min" y="mean" z="_seg" stroke="series" strokeWidth={2} />
  {#if rec.length}
    <AreaY data={rec} x="t" y1="lo" y2="hi" fill="series" fillOpacity={0.12} />
    <Line data={rec} x="t" y="mean" stroke="series" strokeWidth={2} strokeDasharray="6 4" />
  {/if}
  <Dot data={pts} x="time_min" y="value" stroke="series" symbol="series" r={3.5} />
</Plot>
