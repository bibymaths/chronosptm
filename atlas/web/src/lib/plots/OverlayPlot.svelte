<script lang="ts">
  // One entity: the study's measured points (each replicate) with every compared run's model trajectory on the same
  // axis. When the model's unit differs from the measured value type, the model line is put on the measured scale by
  // the stated conversion (log2 of a fold change): those lines are labelled "computed by the atlas" in their legend.
  import { Plot, Dot, Line } from '../../vendor/pkv/lib/plot'
  import type { PanelReport } from '../../vendor/pkv/lib/panels/types'
  import type { Measurement, Trajectory } from '../data/types'
  import { comparisonScale } from '../compute/residuals'
  import { segments } from './segments'

  let { measured, model, study, report }: { measured: Measurement[]; model: Trajectory[]; study: string; report: PanelReport } = $props()
  const vtype = $derived(measured.find((m) => m.value_type)?.value_type ?? null)
  const pts = $derived(measured.filter((m) => m.value !== null).map((m) => ({ t: m.time, y: m.value, series: `measured, ${study}, replicate ${m.replicate ?? '(none)'}` })))
  const lines = $derived.by(() => {
    const out: { t: number; y: number | null; series: string; run: string; raw: number | null }[] = []
    const seen = new Set<string>()
    for (const r of model) {
      const sc = comparisonScale(vtype, r.unit)
      if (!sc.ok) continue
      const conv = sc.assumption !== null
      const series = `model (${r.run_id})${conv ? ', log2(value_pred): computed by the atlas' : ''}`
      const k = `${series}\u0000${r.time_min}`
      if (seen.has(k)) continue
      seen.add(k)
      out.push({ t: r.time_min, y: r.value_pred === null ? null : sc.convert(r.value_pred), series, run: r.run_id, raw: r.value_pred })
    }
    return out
  })
  const skipped = $derived([...new Set(model.filter((r) => !comparisonScale(vtype, r.unit).ok).map((r) => `${r.run_id} (${r.unit ?? 'unit not stated'})`))])
  const segs = $derived(segments(lines, 't', 'y', 'series'))
  $effect(() => {
    report.rows = [
      ...measured.map((m) => ({ kind: `measured, ${study}`, series: `replicate ${m.replicate ?? ''}`, time_min: m.time, value: m.value, value_type: m.value_type, model_value_pred: null })),
      ...lines.map((l) => ({ kind: l.series.includes('computed by the atlas') ? `model (${l.run}) on the measured scale, computed by the atlas` : `model (${l.run})`, series: l.series, time_min: l.t, value: l.y, value_type: vtype, model_value_pred: l.raw })),
    ]
    report.notes = skipped.length ? [`Not drawn (unit not comparable with ${vtype ?? 'the measured value type'}): ${skipped.join(', ')}.`] : []
  })
</script>

<Plot zoom="overlay" marginLeft={48} height={240} grid x={{ label: 'time (min)' }} y={{ label: vtype ?? 'value type not stated' }} color={{ legend: true }} symbol={{ legend: false }}>
  <Line data={segs} x="t" y="y" z="_seg" stroke="series" strokeWidth={1.8} />
  <Dot data={pts} x="t" y="y" stroke="series" symbol="series" r={3} />
</Plot>
