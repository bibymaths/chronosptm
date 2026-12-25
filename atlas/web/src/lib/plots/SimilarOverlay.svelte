<script lang="ts">
  // The query and its neighbours as they were compared: atlas-core's resampled rows (similarity/rows-*.f32), each
  // neighbour on the range it shares with the query, at the S grid points of that comparison. Not the measured or
  // derived values themselves: "resampled for comparison (atlas)".
  import { Plot, Line, Dot } from '../../vendor/pkv/lib/plot'
  import type { PanelReport } from '../../vendor/pkv/lib/panels/types'
  import type { SimilarityData } from '../similarity/data'
  import { rowValue, sharedGrid } from '../similarity/search'

  let { data, query, rows, report }: { data: SimilarityData; query: number; rows: { row: number; dist: number }[]; report: PanelReport } = $props()
  const label = (i: number) => {
    const c = data.curve(i)
    return `${c.id}`
  }
  const pts = $derived.by(() => {
    const out: { t: number; y: number; series: string; id: string; role: string; dist: number | null }[] = []
    const q = data.curve(query)
    const qr = data.row(query)
    for (let i = 0; i < data.r; i++) {
      const t = Math.fround(q.t0 + Math.fround(Math.fround(q.t1 - q.t0) * Math.fround(i / (data.r - 1))))
      out.push({ t, y: qr[i], series: `query (resampled for comparison, atlas): ${label(query)}`, id: q.id, role: 'query', dist: null })
    }
    rows.forEach((n, j) => {
      const c = data.curve(n.row)
      const grid = sharedGrid(q, c, data.index.grid, data.index.min_overlap)
      if (!grid) return
      const cr = data.row(n.row)
      for (const t of grid) out.push({ t, y: rowValue(cr, c.t0, c.t1, t), series: `#${j + 1} (resampled for comparison, atlas): ${label(n.row)}`, id: c.id, role: `neighbour ${j + 1}`, dist: n.dist })
    })
    return out
  })
  $effect(() => {
    report.rows = pts.map((p) => ({ kind: 'resampled for comparison (atlas)', curve: p.id, role: p.role, time_min: p.t, value: p.y, distance: p.dist }))
    report.notes = ['Lines are atlas-core’s resampled rows (linear interpolation), not the stored values: the query over its own range, each neighbour over the range it shares with the query.']
  })
</script>

<Plot zoom="similar" marginLeft={48} height={280} grid x={{ label: 'time (min)' }} y={{ label: `${data.curve(query).value_type ?? 'value'} (resampled)` }} color={{ legend: true }}>
  <Line data={pts} x="t" y="y" z="series" stroke="series" strokeWidth={1.6} />
  <Dot data={pts.filter((p) => p.role === 'query')} x="t" y="y" stroke="series" r={1.5} />
</Plot>
