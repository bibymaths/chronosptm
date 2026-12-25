// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/plot/fast/mode.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
/**
 * Fast layers are on by default. Off with `?fast=0` in the page URL (before the hash) or
 * `globalThis.__PKV_FAST__ = false` before the app starts: every mark then goes through
 * SveltePlot, as before. The visual parity tests compare both.
 */
export function fastLayersEnabled(): boolean {
  const g = globalThis as { __PKV_FAST__?: boolean; location?: Location }
  if (g.__PKV_FAST__ === false) return false
  try {
    return new URLSearchParams(g.location?.search ?? '').get('fast') !== '0'
  } catch {
    return true
  }
}
