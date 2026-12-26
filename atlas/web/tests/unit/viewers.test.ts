import { describe, expect, it } from 'vitest'
import { petabUrl, sbml4humansUrl, viewerButtons } from '../../src/lib/run/viewers'
import type { RunEntry } from '../../src/lib/data/types'

const SITE = 'https://bibymaths.github.io/chronosptm/atlas/'
const run = (f: Partial<RunEntry>) => f as RunEntry
const onSite = (path: string) => SITE + path
const onLocalhost = (path: string) => `http://localhost:4173/data/${path}`
const both = run({ model: 'runs/r1/model.xml', petab_v1: 'runs/r1/petab/v1/problem.yaml', petab_v2: 'runs/r1/petab/v2/problem.yaml' })

describe('external viewers', () => {
  it('opens an https SBML file in sbml4humans', () => {
    expect(sbml4humansUrl('https://bibymaths.github.io/chronosptm/atlas/runs/r1/model.xml')).toBe(
      'https://sbml4humans.de/#/report?url=https%3A%2F%2Fbibymaths.github.io%2Fchronosptm%2Fatlas%2Fruns%2Fr1%2Fmodel.xml',
    )
  })
  it('opens an https PEtab problem in petab.de', () => {
    expect(petabUrl(SITE + 'runs/r1/petab/v2/problem.yaml')).toBe(
      'https://petab.de/?url=https%3A%2F%2Fbibymaths.github.io%2Fchronosptm%2Fatlas%2Fruns%2Fr1%2Fpetab%2Fv2%2Fproblem.yaml',
    )
  })
  it('gives no link for a URL that is not absolute https', () => {
    for (const u of ['http://localhost:4173/data/runs/r1/model.xml', './data/runs/r1/model.xml', '//example.org/model.xml', '']) {
      expect(sbml4humansUrl(u)).toBeNull()
      expect(petabUrl(u)).toBeNull()
    }
  })
})

describe('the run’s viewer buttons', () => {
  it('names the fitted SBML and the PEtab problem, and takes PEtab v2', () => {
    expect(viewerButtons(both, onSite)).toEqual([
      { id: 'sbml4humans', label: 'Fitted SBML in sbml4humans', url: sbml4humansUrl(SITE + 'runs/r1/model.xml') },
      { id: 'petab', label: 'PEtab problem in petab.de', url: petabUrl(SITE + 'runs/r1/petab/v2/problem.yaml') },
    ])
  })
  it('takes PEtab v1 when the run has no v2', () => {
    const [b] = viewerButtons(run({ model: null, petab_v1: 'runs/r1/petab/v1/problem.yaml', petab_v2: null }), onSite)
    expect(b.url).toBe(petabUrl(SITE + 'runs/r1/petab/v1/problem.yaml'))
  })
  it('has no button for a file the run does not have', () => {
    expect(viewerButtons(run({ model: null, petab_v1: null, petab_v2: null }), onSite)).toEqual([])
    expect(viewerButtons(run({}), onSite)).toEqual([])
    expect(viewerButtons(run({ model: 'runs/r1/model.xml' }), onSite).map((b) => b.id)).toEqual(['sbml4humans'])
  })
  it('keeps the buttons, without a link, off https', () => {
    expect(viewerButtons(both, onLocalhost).map((b) => b.url)).toEqual([null, null])
  })
})
