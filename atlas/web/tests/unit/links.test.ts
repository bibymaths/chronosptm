// A link made from a string the snapshot holds (a source's repository, the released bundle, phoskintime-vis's demo):
// only an absolute https URL is a link (lib/ui/links.ts), as the external viewers already require (run/viewers.ts);
// anything else is shown as text.
import { describe, expect, it } from 'vitest'
import { httpsUrl } from '../../src/lib/ui/links'

describe('a link from a snapshot string', () => {
  it('is made from an absolute https URL only', () => {
    expect(httpsUrl('https://example.org/invented/repo')).toBe('https://example.org/invented/repo')
    expect(httpsUrl('https://example.org/a b')).toBeNull()
    for (const v of ['http://example.org/x', 'javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'data:text/html,x', '//example.org/x', '/runs/x', 'runs/x', 'example.org', 'https:/example.org', ' https://example.org', 'https://', '', null, undefined, 42, {}])
      expect(httpsUrl(v), String(v)).toBeNull()
  })
})
