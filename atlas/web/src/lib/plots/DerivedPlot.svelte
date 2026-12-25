<script lang="ts">
  // ptmcurve's posterior curve of one entity (derived/curves.parquet): the mean as a line and mean ± 1 sd as a band,
  // per condition, exactly as stored. A null mean or sd is a gap.
  import { Plot, Line, AreaY } from '../../vendor/pkv/lib/plot'
  import type { PanelReport } from '../../vendor/pkv/lib/panels/types'
  import type { CurveRow } from '../data/types'
  import { segments, nulls } from './segments'

  let { rows, source, valueType = null, report }: { rows: CurveRow[]; source: string; valueType?: string | null; report: PanelReport } = $props()
  const tagged = $derived(rows.map((r) => ({ ...r, series: `derived (ptmcurve), ${r.condition ?? '(no condition)'}`, lo: r.mean !== null && r.sd !== null ? r.mean - r.sd : null, hi: r.mean !== null && r.sd !== null ? r.mean + r.sd : null })))
  const line = $derived(segments(tagged, 'time_min', 'mean', 'series'))
  const band = $derived(segments(tagged, 'time_min', 'lo', 'series').filter((r) => r.hi !== null))
  const missing = $derived(nulls(rows, 'mean'))
  $effect(() => {
    report.rows = rows.map((r) => ({ kind: 'derived (ptmcurve)', source_key: r.source_key, study_key: r.study_key, entity_id: r.entity_id, condition: r.condition, time_min: r.time_min, mean: r.mean, sd: r.sd, interpolated: r.interpolated, extrapolated: r.extrapolated }))
    report.notes = [`Line: posterior mean; band: mean ± 1 posterior sd (curves.parquet of source ${source}).`, ...(missing ? [`${missing} rows have no mean (null): gaps.`] : [])]
  })
</script>

<Plot zoom="derived" marginLeft={48} height={260} grid x={{ label: 'time (min)' }} y={{ label: valueType ?? 'value type not stated' }} color={{ legend: true }}>
  <AreaY data={band} x="time_min" y1="lo" y2="hi" z="_seg" fill="series" fillOpacity={0.22} />
  <Line data={line} x="time_min" y="mean" z="_seg" stroke="series" strokeWidth={2} />
</Plot>
