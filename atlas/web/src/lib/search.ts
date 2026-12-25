// The search over search.json: every entry is [kind, page, label, terms]. A query matches an entry when every word of
// it is a prefix of a word of its terms or label (case ignored); exact id matches rank first.
import type { SearchEntry } from './data/types'

export interface Hit {
  kind: string
  page: string
  label: string
  score: number
}

const norm = (s: string) => s.toLowerCase()
const words = (s: string) => norm(s).split(/[\s|,;()]+/).filter(Boolean)

export function search(entries: SearchEntry[], query: string, limit = 50): Hit[] {
  const q = words(query)
  if (!q.length) return []
  const whole = norm(query.trim())
  const out: Hit[] = []
  for (const [kind, page, label, terms] of entries) {
    const w = [...words(terms), ...words(label), ...words(page.slice(page.indexOf('/') + 1))]
    let score = 0
    let ok = true
    for (const t of q) {
      let best = 0
      for (const x of w) {
        if (x === t) best = Math.max(best, 3)
        else if (x.startsWith(t)) best = Math.max(best, 2)
        else if (t.length >= 3 && x.includes(t)) best = Math.max(best, 1)
      }
      if (!best) {
        ok = false
        break
      }
      score += best
    }
    if (!ok) continue
    if (norm(page.slice(page.indexOf('/') + 1)) === whole) score += 10
    out.push({ kind, page, label, score })
  }
  out.sort((a, b) => b.score - a.score || a.kind.localeCompare(b.kind) || a.label.localeCompare(b.label))
  return out.slice(0, limit)
}
