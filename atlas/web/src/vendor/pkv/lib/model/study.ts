// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/model/study.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
/**
 * Bundle schema 1.7: a run of a study folder (manifest `study`), a network stored by reference, parameter groups
 * removed for having no effect and latent TFs. PhosKinTime docs/ecosystem/VIS_PROPOSAL.md and CONTRACTS.md §7.
 */
import type { BundleMeta } from './types'
import type { LoadedBundle } from './bundle'

/** The network's tables are not in the bundle: only their sha256 and the command that builds them. */
export function networkByReference(m: BundleMeta): boolean {
  return m.study?.networkStorage === 'reference'
}

/** "Study: <name> (<label>)", or null when the run did not read a study folder. */
export function studyHeader(m: BundleMeta): string | null {
  if (!m.study) return null
  const name = m.study.name ?? 'unnamed'
  return m.study.label ? `Study: ${name} (${m.study.label})` : `Study: ${name}`
}

/**
 * The bundle path of network_reference.json: provenance/study/folder/<network folder>/network_reference.json,
 * found by name under provenance/study/ (the folder's name is the study's own).
 */
export function networkReferencePath(m: BundleMeta): string | null {
  const hits = m.files.map((f) => f.path).filter((p) => p.startsWith('provenance/study/') && p.endsWith('/network_reference.json'))
  if (!hits.length) return null
  const want = m.study?.network ? `provenance/study/folder/${m.study.network}/network_reference.json` : null
  return hits.find((p) => p === want) ?? hits[0]
}

export interface NetworkReference {
  format: string | null
  build: string | null
  ptmweaveVersion: string | null
  licences: Record<string, string>
  files: Record<string, string>
}

/** Parse network_reference.json (format phoskintime-network-reference/1); fields that are not there are null. */
export function parseNetworkReference(text: string): NetworkReference {
  const j = JSON.parse(text) as Record<string, unknown>
  const str = (v: unknown) => (typeof v === 'string' ? v : null)
  const rec = (v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? (Object.fromEntries(Object.entries(v).map(([k, x]) => [k, String(x)])) as Record<string, string>)
      : {}
  return { format: str(j.format), build: str(j.build), ptmweaveVersion: str(j.ptmweave_version), licences: rec(j.licences), files: rec(j.files_sha256) }
}

/** The notice the network panels show instead of an empty network or a missing-file error. */
export const NETWORK_BY_REFERENCE =
  'Network stored by reference: not in this bundle. Its edge tables and the engine’s copies (inputs/kinase_net.csv, tf_net.csv, tf_signs.csv) are left out; the bundle keeps their sha256 and the command that builds them (Inspector → Study).'

/** "Removed (no effect): <group> — <reason>" lines (V73); these groups are not estimated. */
export function removedLines(m: BundleMeta): string[] {
  return m.removedParameters.map((r) => `Removed (no effect): ${r.group}${r.reason ? ` — ${r.reason}` : ''}`)
}

/** The latent-TF label ("unobserved (latent)") of a TF, or null when the TF is not latent. */
export function latentLabel(m: BundleMeta, tf: string): string | null {
  return m.latentTfs?.tfs.some((t) => t.tf === tf) ? m.latentTfs.label : null
}

/** The network folder's manifest.json in the study's copy (by copy and by reference alike); null without one. */
export function networkManifestPath(m: BundleMeta): string | null {
  if (!m.study?.network) return null
  const want = `provenance/study/folder/${m.study.network}/manifest.json`
  if (m.files.some((f) => f.path === want)) return want
  const ref = networkReferencePath(m)
  const beside = ref ? ref.replace(/network_reference\.json$/, 'manifest.json') : null
  return beside && m.files.some((f) => f.path === beside) ? beside : null
}

/** "<source>: <licence>" per entry of the network manifest's licences; booleans (no_redistribution) as words. */
export function licenceSummary(licences: unknown): string[] {
  if (!licences || typeof licences !== 'object' || Array.isArray(licences)) return []
  return Object.entries(licences as Record<string, unknown>).map(([k, v]) =>
    v === true ? `${k.replace(/_/g, ' ')}` : v === false ? `${k.replace(/_/g, ' ')}: no` : `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`,
  )
}

export interface NetworkRecord {
  /** network_reference.json, when the network is stored by reference */
  reference: NetworkReference | null
  referencePath: string | null
  /** licence lines from the network's manifest.json */
  licences: string[]
  manifestPath: string | null
  error: string | null
}

/** Read the study network's manifest (licences) and, by reference, its network_reference.json. Text only. */
export async function readNetworkRecord(b: LoadedBundle): Promise<NetworkRecord | null> {
  const m = b.meta
  if (!m.study?.network) return null
  const out: NetworkRecord = { reference: null, referencePath: null, licences: [], manifestPath: networkManifestPath(m), error: null }
  try {
    if (out.manifestPath) out.licences = licenceSummary((JSON.parse(await b.text(out.manifestPath)) as Record<string, unknown>).licences)
    if (networkByReference(m)) {
      out.referencePath = networkReferencePath(m)
      if (out.referencePath) out.reference = parseNetworkReference(await b.text(out.referencePath))
      else out.error = 'network_reference.json is not listed in this bundle'
    }
  } catch (e) {
    out.error = String((e as Error)?.message ?? e)
  }
  return out
}

/** An input left out of the bundle and listed by its sha256 (copied false), e.g. a network's edges by reference. */
export function isReferencedInput(i: BundleMeta['inputs'][number]): boolean {
  return i.copied === false || (i.copied === null && !i.path)
}
