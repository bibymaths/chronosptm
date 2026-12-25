<script lang="ts">
  // "Remove regulator X" (compute/additivity.ts): the tool's own estimate (model) against the estimate without X's
  // contribution (computed by the atlas), every other number held as fitted.
  import { Plot, Line, Dot } from '../../vendor/pkv/lib/plot'
  import type { PanelReport } from '../../vendor/pkv/lib/panels/types'
  import type { Removed } from '../compute/additivity'

  let { rows, tool, run, minutes, timeUnit = null, report }: { rows: Removed[]; tool: 'KinOpt' | 'TFOpt'; run: string; minutes: boolean; timeUnit?: string | null; report: PanelReport } = $props()
  const reg = $derived(rows[0]?.regulator ?? '')
  const data = $derived([
    ...rows.map((r) => ({ t: r.time, y: r.estimate, series: `model (${tool}, ${run}): estimate` })),
    ...rows.map((r) => ({ t: r.time, y: r.without, series: `computed by the atlas: estimate without ${reg}` })),
  ])
  $effect(() => {
    report.rows = rows.map((r) => ({ target: r.target, regulator: r.regulator, time: r.time, time_unit: timeUnit, [`estimate (model, ${tool})`]: r.estimate, [`contribution of ${r.regulator} (model, ${tool})`]: r.contribution, 'without (computed by the atlas)': r.without }))
  })
</script>

<Plot zoom="removal" marginLeft={48} height={220} grid x={{ label: minutes ? 'time (min)' : `time (${timeUnit ?? 'unit not stated'})` }} y={{ label: `${tool} estimate (unit not stated)` }} color={{ legend: true }} symbol={{ legend: false }}>
  <Line data={data} x="t" y="y" z="series" stroke="series" strokeWidth={1.8} />
  <Dot data={data} x="t" y="y" stroke="series" symbol="series" r={2.5} />
</Plot>
