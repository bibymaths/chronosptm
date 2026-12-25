<script lang="ts">
  // The measured time course of one entity in one study: every replicate as its own points, as stored (export
  // measurements). Nothing is averaged; null values are counted and not drawn.
  import { Plot, Dot, RuleX } from '../../vendor/pkv/lib/plot'
  import type { PanelReport } from '../../vendor/pkv/lib/panels/types'
  import type { Measurement } from '../data/types'
  import { nulls } from './segments'

  let { rows, study, units = null, report }: { rows: Measurement[]; study: string; units?: string | null; report: PanelReport } = $props()
  const unit = $derived([...new Set(rows.map((r) => r.time_unit ?? 'unit not stated'))].join(', '))
  const vtype = $derived([...new Set(rows.map((r) => r.value_type ?? 'value type not stated'))].join(', '))
  const conditions = $derived([...new Set(rows.map((r) => r.condition ?? '(no condition)'))])
  const pts = $derived(
    rows
      .filter((r) => r.value !== null)
      .map((r) => ({ ...r, series: `measured, ${study}, replicate ${r.replicate ?? '(none)'}`, cond: r.condition ?? '(no condition)' })),
  )
  const bars = $derived(pts.filter((r) => r.sigma !== null).map((r) => ({ ...r, lo: r.value! - r.sigma!, hi: r.value! + r.sigma! })))
  const missing = $derived(nulls(rows, 'value'))
  $effect(() => {
    report.rows = rows.map((r) => ({ kind: 'measured', study_key: r.study_key, entity_id: r.entity_id, entity_kind: r.entity_kind, condition: r.condition, replicate: r.replicate, time: r.time, time_unit: r.time_unit, value: r.value, value_type: r.value_type, sigma: r.sigma, sigma_reason: r.sigma_reason, baseline_time: r.baseline_time, baseline_method: r.baseline_method }))
    report.notes = [
      ...(missing ? [`${missing} value${missing === 1 ? ' is' : 's are'} missing (null) and not drawn: a gap, never a zero.`] : []),
      ...(bars.length ? ['Bars: ± the σ stored with each value (sigma), not computed here.'] : []),
    ]
  })
</script>

<Plot zoom="measured" marginLeft={48} height={conditions.length > 1 ? 200 * conditions.length : 260} grid fy={conditions.length > 1 ? { label: '' } : undefined} x={{ label: `time (${unit})` }} y={{ label: `${vtype}${units ? ` (${units})` : ''}` }} color={{ legend: true }} symbol={{ legend: false }}>
  {#if bars.length}<RuleX data={bars} x="time" y1="lo" y2="hi" stroke="series" fy={conditions.length > 1 ? 'cond' : undefined} strokeOpacity={0.6} />{/if}
  <Dot data={pts} x="time" y="value" stroke="series" symbol="series" r={3.5} fy={conditions.length > 1 ? 'cond' : undefined} />
</Plot>
