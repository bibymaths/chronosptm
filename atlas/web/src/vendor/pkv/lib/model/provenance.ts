// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/model/provenance.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
/**
 * The manifest's provenance block (schema 1.2): the run config's [provenance] table, copied unchanged by
 * PhosKinTime and free-form. Shown as text only: nothing in it is fetched or turned into a link.
 */
const FIELDS: [label: string, keys: string[]][] = [
  ['Study', ['study_key', 'study', 'study_id']],
  ['DOI', ['doi', 'study_doi', 'source_doi']],
  ['Licence', ['licence', 'license', 'licence_id', 'license_id', 'spdx']],
  ['Attribution', ['attribution', 'citation', 'credit']],
]

const text = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : JSON.stringify(v))

/** The named fields first (study key, DOI, licence, attribution), then every other key as written. */
export function provenanceRows(p: Record<string, unknown> | null): { label: string; key: string; value: string }[] {
  if (!p) return []
  const out: { label: string; key: string; value: string }[] = []
  const used = new Set<string>()
  const lower = new Map(Object.keys(p).map((k) => [k.toLowerCase(), k]))
  for (const [label, keys] of FIELDS) {
    const k = keys.map((x) => lower.get(x)).find((x) => x !== undefined && p[x] !== null && p[x] !== undefined)
    if (k) {
      out.push({ label, key: k, value: text(p[k]) })
      used.add(k)
    }
  }
  for (const [k, v] of Object.entries(p)) if (!used.has(k) && v !== null && v !== undefined) out.push({ label: k, key: k, value: text(v) })
  return out
}
