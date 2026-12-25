<script lang="ts">
  // KinOpt's (or TFOpt's) contributions to one target (runs/kinopt_contributions.parquet, tfopt_contributions.parquet;
  // kind "model"): one line per run and regulator, as stored. Times are in minutes only where the bundle states a
  // unit; otherwise they are drawn on an axis "time (unit not stated)", never as minutes.
  import { Plot, Line, Dot } from '../../vendor/pkv/lib/plot'
  import type { PanelReport } from '../../vendor/pkv/lib/panels/types'
  import { segments } from './segments'

  interface C { run_id: string; bundle: string; bundle_id: string | null; entity_id: string | null; time: number | null; time_unit: string | null; time_min: number | null; contribution: number | null; regulator: string; [k: string]: unknown }
  let { rows, tool = 'KinOpt', report }: { rows: C[]; tool?: 'KinOpt' | 'TFOpt'; report: PanelReport } = $props()
  const minutes = $derived(rows.length > 0 && rows.every((r) => r.time_min !== null))
  const units = $derived([...new Set(rows.map((r) => r.time_unit ?? 'unit not stated'))])
  const tagged = $derived(rows.map((r) => ({ ...r, t: minutes ? r.time_min : r.time, series: `model (${tool}, ${r.run_id}): ${r.regulator}` })))
  const line = $derived(segments(tagged.filter((r) => r.t !== null), 't', 'contribution', 'series'))
  $effect(() => {
    report.rows = rows.map(({ regulator, ...r }) => ({ kind: `model (${tool})`, regulator, ...r }))
    report.notes = [
      `Contributions as ${tool} wrote them (tables/contributions.parquet of the run’s ${tool === 'KinOpt' ? '.kinopt.zip' : '.tfopt.zip'}); the snapshot states no unit for a contribution.`,
      ...(minutes ? [] : [`The bundle states the time unit as: ${units.join(', ')}. Times are drawn as stored, not as minutes.`]),
    ]
  })
</script>

<Plot zoom="contrib" marginLeft={48} height={240} grid x={{ label: minutes ? 'time (min)' : `time (${units.join(', ')})` }} y={{ label: 'contribution (unit not stated)' }} color={{ legend: true }}>
  <Line data={line} x="t" y="contribution" z="_seg" stroke="series" strokeWidth={1.8} />
  <Dot data={line} x="t" y="contribution" stroke="series" r={2} />
</Plot>
