<script lang="ts">
  // COMPUTED BY THE ATLAS: residuals measured − model at the measured times (compute/residuals.ts), one point per
  // replicate, one colour per run, one panel per entity. The zero line is drawn for reference.
  import { Plot, Dot, RuleY } from '../../vendor/pkv/lib/plot'
  import type { PanelReport } from '../../vendor/pkv/lib/panels/types'
  import type { ResidualPoint } from '../compute/residuals'

  let { points, valueType = null, report }: { points: ResidualPoint[]; valueType?: string | null; report: PanelReport } = $props()
  const tagged = $derived(points.map((p) => ({ ...p, series: `residual, computed by the atlas: measured − model (${p.run_id})`, panel: `${p.entity_id} (${p.entity_kind})${p.condition ? `, ${p.condition}` : ''}` })))
  const panels = $derived([...new Set(tagged.map((p) => p.panel))])
  $effect(() => {
    report.rows = points.map((p) => ({ kind: 'computed by the atlas', ...p }))
  })
</script>

<Plot zoom="resid" marginLeft={48} height={Math.max(220, Math.min(8, panels.length) * 150)} grid fy={panels.length > 1 ? { label: '' } : undefined} x={{ label: 'time (min)' }} y={{ label: `residual, measured − model${valueType ? ` (${valueType} scale)` : ''}` }} color={{ legend: true }}>
  <RuleY y={0} stroke="var(--pkv-ink-3)" strokeDasharray="4 3" />
  <Dot data={tagged} x="time_min" y="residual" stroke="series" symbol="series" r={3} fy={panels.length > 1 ? 'panel' : undefined} />
</Plot>
