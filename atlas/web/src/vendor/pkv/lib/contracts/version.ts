// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/contracts/version.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
export interface SchemaVersion {
  major: number
  minor: number
  raw: string
}

export function parseVersion(v: unknown): SchemaVersion | null {
  if (typeof v !== 'string') return null
  const m = /^(\d+)\.(\d+)$/.exec(v.trim())
  return m ? { major: +m[1], minor: +m[2], raw: v } : null
}
