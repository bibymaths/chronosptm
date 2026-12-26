// A link made from a string the snapshot holds (a source's repository, the registry's released bundle, phoskintime-vis's
// demo): only an absolute https URL becomes one, as the external viewers already require (run/viewers.ts); anything
// else is shown as the text it is. Pure.

/** The string as a link's href when it is an absolute https URL as it stands (no space, a host); null otherwise. */
export function httpsUrl(v: unknown): string | null {
  if (typeof v !== 'string' || !v.startsWith('https://') || /\s/.test(v)) return null
  try {
    const u = new URL(v)
    return u.protocol === 'https:' && u.hostname !== '' ? v : null
  } catch {
    return null
  }
}
