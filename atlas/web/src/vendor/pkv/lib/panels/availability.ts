// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/panels/availability.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
import type { LoadedBundle } from '../model/bundle'
import { parseVersion } from '../contracts/version'
import type { Availability, PanelDef } from './types'

export const UNFITTED = 'Model without data: values given, not fitted. There is no fit to assess.'

/** Panels are enabled by what the bundle contains, never by fixed lists. */
export function availability(p: PanelDef, b: LoadedBundle): Availability {
  if (p.workflow !== 'any' && !b.meta.workflows.includes(p.workflow)) return { ok: false, reason: `Not a ${p.workflow} bundle.` }
  const v = parseVersion(b.meta.schemaVersion)
  const min = parseVersion(p.minSchema)
  if (v && min && (v.major < min.major || (v.major === min.major && v.minor < min.minor)))
    return { ok: false, reason: `Needs bundle schema ${p.minSchema} or newer (bundle is ${b.meta.schemaVersion}).` }
  // 1.3: a model built without data has no fit to assess (its values are given, not estimated)
  if (b.meta.fitted === false && p.topic === 'fit') return { ok: false, reason: UNFITTED }
  for (const r of p.requires) {
    if (!b.hasTable(r.table)) {
      const why = b.missingReason(r.table)
      return { ok: false, reason: why ? `Manifest: “${why}”` : `Table “${r.table}” is not in this bundle (no reason given in the manifest).` }
    }
    if (r.columns && !b.hasTable(r.table, r.columns)) {
      const have = new Set((b.tableEntry(r.table)?.columns ?? []).map((c) => c.name))
      return { ok: false, reason: `Table “${r.table}” lacks column(s): ${r.columns.filter((c) => !have.has(c)).join(', ')}.` }
    }
  }
  for (const a of p.arrays ?? []) {
    if (!b.arrayEntry(a)) {
      const why = b.missingReason(a)
      return { ok: false, reason: why ? `Manifest: “${why}”` : `Array “${a}” is not in this bundle (no reason given in the manifest).` }
    }
  }
  return { ok: true, reason: null }
}
