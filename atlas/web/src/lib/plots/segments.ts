// Drawing helpers. A line is never drawn across a missing value: rows are split into segments at every null, and
// each segment is its own line (a gap, never a 0). Nothing is filled in.

/** Rows sorted by `x`, with `z` extended by a segment number that changes at every null `y`. Null rows are dropped. */
export function segments<T extends Record<string, any>>(rows: T[], x: string, y: string, z: string): (T & { _seg: string })[] {
  const groups = new Map<string, T[]>()
  for (const r of rows) {
    const k = String(r[z])
    let g = groups.get(k)
    if (!g) groups.set(k, (g = []))
    g.push(r)
  }
  const out: (T & { _seg: string })[] = []
  for (const [k, g] of groups) {
    g.sort((a, b) => a[x] - b[x])
    let seg = 0
    for (const r of g) {
      if (r[y] === null || r[y] === undefined || Number.isNaN(r[y])) {
        seg++
        continue
      }
      out.push({ ...r, _seg: `${k}\u0000${seg}` })
    }
  }
  return out
}

export const nulls = (rows: Record<string, any>[], y: string) => rows.filter((r) => r[y] === null || r[y] === undefined).length

export function fmtNum(v: number | null | undefined, d = 4): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return 'null'
  return Math.abs(v) >= 1e4 || (Math.abs(v) < 1e-3 && v !== 0) ? v.toExponential(d - 1) : String(+v.toPrecision(d))
}
