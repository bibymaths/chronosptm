// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/tikz/paper/labels.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
/** Paper labels: math for symbols and parameters, upright units (siunitx), wrapping, abbreviation. */
import { tex } from '../escape'
import { textWidth } from '../metrics'

/** Internal column names that must never reach a figure. */
const IDENTIFIERS: Record<string, string> = {
  value_pred: 'predicted value', value_obs: 'observed value', mu_star: 'μ*', sample_id: 'sample', grid_value: 'grid value',
  parameter_value: 'parameter value', rna: 'mRNA', phospho: 'phosphosite', tf_scale: 'TF scale', protein_mse: 'protein MSE', rna_mse: 'mRNA MSE', phospho_mse: 'phosphosite MSE', mse_delta: 'MSE difference', reg_loss: 'regularisation loss', log2fc: 'log2 FC', kinase_activity: 'kinase activity', steady_state: 'steady state',
}
const GREEK: Record<string, string> = { alpha: '\\alpha', beta: '\\beta', gamma: '\\gamma', delta: '\\delta', sigma: '\\sigma', mu: '\\mu', lambda: '\\lambda', tau: '\\tau', kappa: '\\kappa' }
const UNITS: Record<string, string> = { min: '\\si{\\minute}', h: '\\si{\\hour}', s: '\\si{\\second}', nats: 'nats', '1/min': '\\si{\\per\\minute}', 'a.u.': 'a.u.', '%': '\\%' }

/** Display form: internal identifiers replaced (no TeX yet; used for width estimates too). */
export function plainLabel(s: string): string {
  let out = s.trim()
  for (const [k, v] of Object.entries(IDENTIFIERS)) out = out.replace(new RegExp(`\\b${k}\\b`, 'g'), v)
  return out
}

/**
 * LaTeX form of a label. `symbols` are parameter families from the bundle manifest (c_k, A_i, …):
 * only those (and Greek words) become math, so gene and site names with underscores stay text.
 */
export function texPaper(s: string, symbols: ReadonlySet<string> = new Set()): string {
  const src = plainLabel(s)
  const re = /10\^(-?\d+)|(log2|log10)\b|\b([A-Za-z]+)(?:_([A-Za-z0-9]+))?(?![A-Za-z0-9_])|\((min|h|s|nats|1\/min|a\.u\.)\)/g
  let out = ''
  let last = 0
  const push = (from: number, to: number, repl: string) => {
    out += tex(src.slice(last, from)) + repl
    last = to
  }
  for (let m = re.exec(src); m; m = re.exec(src)) {
    const [all, power, log, base, sub, unit] = m
    if (power) push(m.index, m.index + all.length, `$10^{${power}}$`)
    else if (log) push(m.index, m.index + all.length, `$\\log_{${log.slice(3)}}$`)
    else if (unit) push(m.index, m.index + all.length, `(${UNITS[unit]})`)
    else if (sub && (symbols.has(`${base}_${sub}`) || base in GREEK)) push(m.index, m.index + all.length, `$${GREEK[base] ?? (base.length > 1 ? `\\mathit{${base}}` : base)}_{\\mathrm{${sub}}}$`)
    else if (!sub && base in GREEK) push(m.index, m.index + all.length, `$${GREEK[base]}$`)
  }
  // neighbouring math spans become one ($a$$b$ would start display math)
  // "..." inside a PGFPlots list is a range to pgffor: break the three dots apart
  return (out + tex(src.slice(last))).replace(/(?<!\\)\$\$/g, '').replace(/\.\.\./g, '.{}.{}.')
}

/** Greedy word wrap to a width in mm. */
export function wrap(s: string, widthMm: number, pt: number): string[] {
  const words = s.split(/\s+/).filter(Boolean)
  const lines: string[] = []
  let cur = ''
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w
    if (cur && textWidth(next, pt) > widthMm) {
      lines.push(cur)
      cur = w
    } else cur = next
  }
  if (cur) lines.push(cur)
  return lines.length ? lines : ['']
}

/** Cut one label to a width, keeping its end (site numbers live there). Plain dots: \ldots is
 * wider than the estimate. */
export function shorten(s: string, widthMm: number, pt: number): string {
  if (textWidth(s, pt) <= widthMm) return s
  const tail = s.slice(-4)
  let head = s.slice(0, -4)
  while (head.length > 1 && textWidth(`${head}...${tail}`, pt) > widthMm) head = head.slice(0, -1)
  return `${head}...${tail}`
}

/** Abbreviate a set of labels; abbreviations stay unique. Returns the key for the caption note. */
export function abbreviate(labels: string[], widthMm: number, pt: number): { short: string[]; key: [string, string][] } {
  const seen = new Map<string, string>()
  const key: [string, string][] = []
  const short = labels.map((full) => {
    let a = shorten(full, widthMm, pt)
    if (a === full) return full
    for (let n = 2; seen.has(a) && seen.get(a) !== full; n++) a = `${shorten(full, widthMm, pt)}·${n}`
    if (!seen.has(a)) {
      seen.set(a, full)
      key.push([a, full])
    }
    return a
  })
  return { short, key }
}
