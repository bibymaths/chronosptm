// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/contracts/index.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
import { validators } from './generated/index'
import { adapterFor, supportedMajors } from './adapters/index'
import { parseVersion } from './version'
import type { BundleMeta } from '../model/types'

export class ContractError extends Error {
  constructor(
    message: string,
    readonly kind: 'unsupported-version' | 'invalid-manifest' | 'unreadable',
    readonly details: string[] = [],
  ) {
    super(message)
  }
}

export interface ContractResult {
  meta: BundleMeta
  contract: string
  draft: boolean
  notices: string[]
}

/** The warning for a newer minor than the viewer knows (PhosKinTime docs/ecosystem/VIS_PROPOSAL.md, rule 1). */
export function newerSchemaNotice(bundle: string, known: string): string {
  return `This bundle uses schema ${bundle}; this viewer knows up to ${known}. It is shown with the ${known} contract: fields added after ${known} are not shown.`
}

/** Check a parsed manifest against the vendored schema for its version and adapt it. */
export function applyContract(manifest: unknown): ContractResult {
  if (!manifest || typeof manifest !== 'object') throw new ContractError('manifest.json is not a JSON object.', 'unreadable')
  const m = manifest as Record<string, any>
  const v = parseVersion(m.bundle_schema)
  if (!v) throw new ContractError(`manifest.json has no valid "bundle_schema" (found ${JSON.stringify(m.bundle_schema)}).`, 'invalid-manifest')
  const adapter = adapterFor(v.major)
  if (!adapter) {
    throw new ContractError(
      `This bundle uses schema ${v.raw}, a major version this viewer cannot read. Update phoskintime-vis. ` +
        `(This viewer reads major version(s) ${supportedMajors().join(', ')}.x.)`,
      'unsupported-version',
    )
  }
  const choice = adapter.contractFor(m, v.minor)
  const validate = validators[choice.contract] as ((d: unknown) => boolean) & { errors?: { instancePath: string; message?: string }[] | null }
  if (!validate) throw new ContractError(`No vendored schema for contract ${choice.contract}.`, 'invalid-manifest')
  const newer = v.minor > adapter.maxKnownMinor
  // a published schema fixes bundle_schema to its own version: a newer minor is checked as the newest known one
  if (!validate(newer ? { ...m, bundle_schema: `${v.major}.${adapter.maxKnownMinor}` } : m)) {
    const details = (validate.errors ?? []).map((e) => `${e.instancePath || '/'} ${e.message ?? ''}`.trim())
    throw new ContractError(`manifest.json does not match bundle schema ${choice.contract}.`, 'invalid-manifest', details)
  }
  const notices: string[] = []
  if (choice.notice) notices.push(choice.notice)
  if (newer) notices.push(newerSchemaNotice(v.raw, `${v.major}.${adapter.maxKnownMinor}`))
  return { meta: adapter.toMeta(m), contract: choice.contract, draft: choice.draft, notices }
}
