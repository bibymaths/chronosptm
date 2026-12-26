import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { MIDNIGHT, SLATE, type TokenName } from '../tokens'

// the spec's Look section, written out again: the test does not take its expectations from ../tokens.ts
const NAMES: TokenName[] = ['bg', 'surface', 'surface-2', 'border', 'border-strong', 'ink', 'ink-2', 'ink-3', 'accent', 'accent-ink', 'accent-soft', 'change', 'change-soft', 'up', 'down', 'net-bg', 'glyph', 'level-1', 'level-2', 'ring', 'halo-up', 'halo-down', 'grid', 'scrim']
const spec = (values: string) => Object.fromEntries(values.split(' ').map((v, i) => [NAMES[i], v]))
// the scrim, behind a dialog or a drawer: the v3 mockup's --scrim
const SPEC_SLATE = { ...spec('#eef1f5 #ffffff #f3f5f8 #dfe4ea #c3cbd5 #0f172a #3d4a5c #606f86 #0f766e #ffffff #dcf2ef #be185d #fbe2ee #b45309 #1d4ed8 #ffffff #1e293b #14b8a6 #99e6dc #0d9488 #f2a541 #6ea8fe #edf1f5'), scrim: 'rgba(15, 23, 42, 0.3)' }
const SPEC_MIDNIGHT = { ...spec('#0b0f1a #121829 #182036 #232c45 #33405f #e7eaf6 #b4bcd3 #8e97b2 #9d99ff #12113a #25264d #ff9e57 #3d2a1c #ffb45c #6cc4ff #080b14 #c9d1e8 #7f7bff #5ad1ff #5ad1ff #ff9a3c #3cb4ff #1a2236'), scrim: 'rgba(0, 0, 0, 0.5)' }

const css = readFileSync(new URL('../../src/atlas.css', import.meta.url), 'utf8')
/** The declarations of the rule whose whole selector is `selector` (the print rule's selector list does not match). */
function block(selector: string): Record<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const rules = [...css.matchAll(new RegExp(`^\\s*${escaped}\\s*\\{([^}]*)\\}`, 'gm'))]
  return Object.fromEntries(rules.flatMap((r) => [...r[1].matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((d) => [d[1], d[2].trim()])))
}

/** WCAG 2.1 contrast ratio of two #rrggbb colours. */
function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl
  }
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

const PAIRS: [TokenName, TokenName][] = [
  ['ink', 'bg'], ['ink-2', 'surface'], ['ink-3', 'surface'], ['accent', 'accent-soft'], ['accent-ink', 'accent'], ['change', 'surface'], ['up', 'surface'], ['down', 'surface'],
  // muted text also sits on the page and on the sunken surface
  ['ink-3', 'bg'], ['ink-3', 'surface-2'],
]

describe('theme tokens', () => {
  it('tokens match the spec', () => {
    expect(SLATE.accent).toBe('#0f766e')
    expect(MIDNIGHT.bg).toBe('#0b0f1a')
    expect(SLATE).toEqual(SPEC_SLATE)
    expect(MIDNIGHT).toEqual(SPEC_MIDNIGHT)
  })

  // the transport's loop button, pressed: its icon in the surface colour on the accent (a graphic: WCAG 2.1 1.4.11, 3:1)
  it('the pressed loop button’s icon stands out in both themes', () => {
    for (const t of [SLATE, MIDNIGHT]) expect(contrast(t.surface, t.accent)).toBeGreaterThanOrEqual(3)
  })

  it('atlas.css carries every token', () => {
    for (const [selector, tokens] of [[':root', SLATE], ["[data-theme='dark']", MIDNIGHT]] as const) {
      const declared = block(selector)
      for (const name of NAMES) expect(declared[`--atlas-${name}`], `${selector} --atlas-${name}`).toBe(tokens[name])
    }
  })

  it('the vendored --pkv-* tokens follow the atlas tokens', () => {
    const declared = block(':root')
    for (const name of ['bg', 'surface', 'surface-2', 'border', 'border-strong', 'ink', 'ink-2', 'ink-3', 'accent', 'accent-ink', 'accent-soft'])
      expect(declared[`--pkv-${name}`], name).toBe(`var(--atlas-${name})`)
    expect(declared['--pkv-focus']).toBe('var(--atlas-accent)')
  })

  it('text pairs meet WCAG AA', () => {
    for (const [scheme, t] of [['Slate', SLATE], ['Midnight', MIDNIGHT]] as const)
      for (const [fg, bg] of PAIRS) expect(contrast(t[fg], t[bg]), `${scheme}: ${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5)
  })
})

/** [classes, attributes and pseudo-classes; elements] of a compound selector without ids or functional pseudo-classes. */
function specificity(selector: string): number {
  const classLike = selector.match(/\.[\w-]+|\[[^\]]*\]|:[\w-]+/g) ?? []
  const elements = selector.replace(/\.[\w-]+|\[[^\]]*\]|:[\w-]+/g, '').match(/[a-z]+/g) ?? []
  return classLike.length * 100 + elements.length
}

describe('segmented control', () => {
  it('the selected segment keeps its look on hover', () => {
    const rules = [...css.matchAll(/^(\.seg[^{]*)\{([^}]*)\}/gm)].map((r, order) => ({ selectors: r[1].split(',').map((s) => s.trim()), body: r[2], order }))
    const hover = rules.find((r) => r.selectors.includes('.seg > button:hover'))!
    for (const state of ['.on', "[aria-pressed='true']"]) {
      // the selected rule that applies to a button must beat the hover rule: more specific, or as specific and later
      const wins = rules.some((r) => /var\(--atlas-surface\)/.test(r.body) && r.selectors.some((s) => (s === `.seg > button${state}`) && (specificity(s) > specificity('.seg > button:hover') || (specificity(s) === specificity('.seg > button:hover') && r.order > hover.order))))
      expect(wins, `.seg > button${state}`).toBe(true)
    }
  })
})
