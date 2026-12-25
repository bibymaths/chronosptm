// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/model/commit.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
import type { BundleMeta } from './types'

/**
 * The producer's commit, or (schema 1.2, code not run from a checkout) its code fingerprint, marked as such.
 * `short` gives 7 hex digits of either.
 */
export function commitLabel(m: Pick<BundleMeta, 'gitCommit' | 'codeFingerprint'>, short = false): string {
  if (m.gitCommit) return short ? m.gitCommit.slice(0, 7) : m.gitCommit
  if (m.codeFingerprint) return `code ${short ? m.codeFingerprint.slice(0, 7) : m.codeFingerprint}`
  return 'unknown commit'
}
