<script lang="ts">
  // Model predictions of one entity (runs/trajectories.parquet, kind "model"): one line per run, condition and
  // scenario, in the run's own unit. Runs whose units differ are drawn in separate panels, never on one axis.
  import { Plot, Line, Dot } from '../../vendor/pkv/lib/plot'
  import type { PanelReport } from '../../vendor/pkv/lib/panels/types'
  import type { Trajectory } from '../data/types'
  import { segments } from './segments'

  let { rows, report }: { rows: Trajectory[]; report: PanelReport } = $props()
  const tagged = $derived(rows.map((r) => ({ ...r, unitLabel: `${r.unit ?? 'unit not stated'} (${r.layer ?? 'layer not stated'})`, series: `model (${r.run_id})${r.scenario && r.scenario !== 'fit' ? `, ${r.scenario}` : ''}${r.condition ? `, ${r.condition}` : ''}` })))
  const units = $derived([...new Set(tagged.map((r) => r.unitLabel))])
  // the same (series, time, value) stored more than once is one point
  const dedup = $derived.by(() => {
    const seen = new Set<string>()
    return tagged.filter((r) => {
      const k = `${r.series}\u0000${r.unitLabel}\u0000${r.time_min}\u0000${r.value_pred}`
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
  })
  const line = $derived(segments(dedup.map((r) => ({ ...r, zz: `${r.series}\u0001${r.unitLabel}` })), 'time_min', 'value_pred', 'zz'))
  $effect(() => {
    report.rows = rows.map((r) => ({ kind: `model (${r.run_id})`, run_id: r.run_id, study_key: r.study_key, entity_id: r.entity_id, protein: r.protein, psite: r.psite, layer: r.layer, condition: r.condition, scenario: r.scenario, role: r.role, time_min: r.time_min, value_pred: r.value_pred, unit: r.unit }))
    report.notes = [
      `Lines: the model's predictions as stored in runs/trajectories.parquet (value_pred), in the run's unit${units.length > 1 ? 's, one panel per unit' : ''}.`,
      ...(rows.length > dedup.length ? [`${rows.length - dedup.length} stored rows repeat a time and value of the same series and are drawn once.`] : []),
    ]
  })
</script>

<Plot zoom="model" marginLeft={48} height={units.length > 1 ? 200 * units.length : 260} grid fy={units.length > 1 ? { label: '' } : undefined} x={{ label: 'time (min)' }} y={{ label: units.length === 1 ? `value_pred, ${units[0]}` : 'value_pred (unit per panel)' }} color={{ legend: true }}>
  <Line data={line} x="time_min" y="value_pred" z="_seg" stroke="series" strokeWidth={1.8} fy={units.length > 1 ? 'unitLabel' : undefined} />
  <Dot data={line} x="time_min" y="value_pred" stroke="series" r={1.8} fy={units.length > 1 ? 'unitLabel' : undefined} />
</Plot>
