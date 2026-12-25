// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/contracts/adapters/index.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
import type { VersionAdapter } from './types'
import { adapterV1 } from './v1'

/** One adapter per supported bundle_schema major. Add new majors here. */
export const ADAPTERS: VersionAdapter[] = [adapterV1]

export function adapterFor(major: number): VersionAdapter | undefined {
  return ADAPTERS.find((a) => a.major === major)
}

export function supportedMajors(): number[] {
  return ADAPTERS.map((a) => a.major)
}
