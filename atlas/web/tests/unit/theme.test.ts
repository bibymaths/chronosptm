import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { PASTEL, type TokenName } from '../tokens'

// the palette the user chose (Muted Pastels: #2C2C2C, #E4E4E4, #A8DADC, #FFC1CC, #B39CD0; greys #444444, #888888,
// #B0B0B0 for the interface), written out again: the test does not take its expectations from ../tokens.ts
const CHOSEN = { bg: '#2c2c2c', ink: '#e4e4e4', meas: '#a8dadc', fit: '#ffc1cc', accent: '#b39cd0', glyph: '#b39cd0', border: '#444444', axis: '#888888' }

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

const TEXT: [TokenName, TokenName][] = [
  ['ink', 'bg'], ['ink-2', 'surface'], ['ink-3', 'surface'], ['ink-3', 'bg'], ['ink-3', 'surface-2'], ['accent', 'accent-soft'], ['accent-ink', 'accent'], ['change', 'surface'], ['up', 'surface'], ['down', 'surface'],
]
// the data marks on the cards and the network: a graphic (WCAG 2.1 1.4.11, 3:1) on the surface they are drawn on
const MARKS: TokenName[] = ['meas', 'fit', 'change', 'glyph', 'up', 'down', 'accent', 'mint']

describe('theme tokens: one theme, Muted Pastels', () => {
  it('the tokens hold the chosen palette', () => {
    for (const [k, v] of Object.entries(CHOSEN)) expect(PASTEL[k as TokenName], k).toBe(v)
  })

  it('atlas.css carries every token, once, on :root; there is no second theme', () => {
    const declared = block(':root')
    for (const name of Object.keys(PASTEL) as TokenName[]) expect(declared[`--atlas-${name}`], `--atlas-${name}`).toBe(PASTEL[name])
    expect(css).not.toMatch(/^\s*\[data-theme='dark'\]\s*\{/m)
  })

  it('the vendored --pkv-* tokens follow the atlas tokens', () => {
    const declared = block(':root')
    for (const name of ['bg', 'surface', 'surface-2', 'border', 'border-strong', 'ink', 'ink-2', 'ink-3', 'accent', 'accent-ink', 'accent-soft'])
      expect(declared[`--pkv-${name}`], name).toBe(`var(--atlas-${name})`)
    expect(declared['--pkv-focus']).toBe('var(--atlas-accent)')
  })

  it('text pairs meet WCAG AA, and the marks stand out on their surfaces', () => {
    for (const [fg, bg] of TEXT) expect(contrast(PASTEL[fg], PASTEL[bg]), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5)
    for (const m of MARKS) for (const bg of ['surface', 'net-bg', 'bg'] as const) expect(contrast(PASTEL[m], PASTEL[bg]), `${m} on ${bg}`).toBeGreaterThanOrEqual(3)
    // the pressed loop button's icon, in the surface colour on the accent
    expect(contrast(PASTEL.surface, PASTEL.accent)).toBeGreaterThanOrEqual(3)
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
      const wins = rules.some((r) => /var\(--atlas-accent-soft\)/.test(r.body) && r.selectors.some((s) => (s === `.seg > button${state}`) && (specificity(s) > specificity('.seg > button:hover') || (specificity(s) === specificity('.seg > button:hover') && r.order > hover.order))))
      expect(wins, `.seg > button${state}`).toBe(true)
    }
  })
})
