<script lang="ts">
  // Similar: top k in the curves header (topk.ts): `Similar: off | top k`, `k ◀ 5 ▶` (1 to 20), `pool: model | measured |
  // both`, kept in the link as sim=k[:pool]. While it is on, it finds each card's k most similar curves and gives the
  // curves panel their lines on the card's scale, with their words and links, and the network band the nodes that stay
  // bright. Not drawn in the Δ view (Δ is no curve to compare). Only the curves panel mounts it: Zen mode never does.
  import { onDestroy, untrack } from 'svelte'
  import type { Atlas } from '../data/atlas'
  import type { Entity } from '../data/types'
  import { href } from '../route.svelte'
  import { engineFor } from '../similarity/engine'
  import { similarityOf } from '../similarity/shared'
  import { site } from '../state.svelte'
  import type { CardCurves } from './cards'
  import { brightNodes, cardQuery, clampK, entityNamer, hoverWords, simLines, simWords, topK, type Match, type QueryCurve, type Searcher, type SimFound, type SimLine } from './topk'
  import { K_DEFAULT, K_MAX, K_MIN, DEFAULT_POOL, POOLS, type SimPool } from './url'

  let { atlas, run, cards, sim, onsim, timeUnit, delta, entities, nodes, linkTo, drawn, onresult, onbright }: {
    atlas: Atlas
    run: { runId: string; studyKey: string }
    cards: CardCurves[]
    /** the link's sim: k and the pool; null: off */
    sim: { k: number; pool: SimPool } | null
    onsim: (next: { k: number; pool: SimPool } | null) => void
    timeUnit: string | null
    /** the dose response's Δ view is on: nothing is drawn */
    delta: boolean
    /** the export's entities, to name the matches */
    entities: Entity[]
    /** the band's nodes with their entity */
    nodes: { key: string; entityId: string | null; entityKind: string | null }[]
    /** the Explorer of a model at an entity */
    linkTo: (runId: string, entity: string) => string
    /** your change's share-link text (empty: none): a live search is redone only for a new one */
    drawn: string
    onresult: (r: SimFound | null) => void
    onbright: (nodes: ReadonlySet<string> | null) => void
  } = $props()

  // primitives: a new link (the playhead let go, another network style) is no new search
  const on = $derived(sim !== null)
  const k = $derived(sim?.k ?? K_DEFAULT)
  const pool = $derived(sim?.pool ?? DEFAULT_POOL)
  const runId = $derived(run.runId)
  const studyKey = $derived(run.studyKey)
  const POOL_WORDS: Record<SimPool, string> = { model: 'model', measured: 'measured', both: 'both' }

  const names = $derived(entityNamer(entities))
  /** the live searches of this change, by card, k and pool (a new change starts again) */
  let live = new Map<string, Promise<Match[]>>()
  let liveOf = ''

  const DELTA = 'Similar curves are not drawn in the Δ view: Δ is the dose response’s change from as fitted, not a curve to compare.'
  const NO_INDEX = 'This snapshot has no similarity index (atlas.json “similarity” is null), so no similar curve can be found.'

  /** what was found, by card: its query, its matches and their lines on the card's scale; or why nothing is drawn.
   *  Kept until the next search answers, so the lines do not blink while it runs */
  let found = $state.raw<{ cards: { key: string; q: QueryCurve; ms: Match[]; lines: SimLine[] }[]; why: string | null; k: number; pool: SimPool } | null>(null)

  $effect(() => {
    const isOn = on, kk = k, pp = pool, cs = cards, d = delta, unit = timeUnit, key = drawn, rid = runId, sk = studyKey
    if (!isOn) {
      found = null
      return
    }
    if (d || !atlas.hasSimilarity()) {
      found = { cards: [], why: d ? DELTA : NO_INDEX, k: kk, pool: pp }
      return
    }
    if (key !== liveOf) {
      live = new Map()
      liveOf = key
    }
    let gone = false
    ;(async () => {
      const data = await similarityOf(atlas)
      const searcher: Searcher = { data, engine: () => engineFor(data, site.caps) }
      const out: NonNullable<typeof found>['cards'] = []
      for (const card of cs) {
        const q = cardQuery(card, { data, runId: rid, studyKey: sk, timeUnit: unit })
        let ask: Promise<Match[]>
        if ('live' in q.model) {
          const at = `${card.key}\u0000${kk}\u0000${pp}`
          ask = live.get(at) ?? topK(q, kk, pp, searcher)
          live.set(at, ask)
        } else ask = topK(q, kk, pp, searcher)
        const ms = await ask
        if (gone) return
        out.push({ key: card.key, q, ms, lines: simLines(ms, data, card.view) })
      }
      found = { cards: out, why: null, k: kk, pool: pp }
    })().catch((e) => {
      if (gone) return
      live = new Map()
      found = { cards: [], why: `The similar curves could not be found in this browser: ${(e as Error).message}`, k: kk, pool: pp }
    })
    return () => (gone = true)
  })

  /** the cards' lines with their words and links: a link follows the view (linkTo reads the page's link) */
  const result = $derived.by<SimFound | null>(() => {
    if (!found) return null
    const f = found
    return {
      why: f.why,
      cards: new Map(f.cards.map((c) => {
        const lines = c.lines.map((l) => ({
          id: l.match.id, kind: l.kind, via: l.match.via, pts: l.pts, words: hoverWords(l.match, names),
          href: l.match.kind === 'model' && l.match.run_id && l.match.entity ? linkTo(l.match.run_id, l.match.entity) : l.match.study ? href('study', l.match.study) : null,
        }))
        return [c.key, { lines, notes: simWords(c.q, c.ms, f.k, f.pool), kinds: (['model', 'measured'] as const).filter((x) => lines.some((l) => l.kind === x)) }]
      })),
    }
  })
  /** the band's bright nodes: the cards' and this model's nodes of their matches; none while nothing is drawn */
  const bright = $derived(found && !found.why ? brightNodes(found.cards.map((c) => c.key), found.cards.flatMap((c) => c.ms), { runId, studyKey }, nodes) : null)
  $effect(() => {
    const r = result
    untrack(() => onresult(r))
  })
  $effect(() => {
    const b = bright
    untrack(() => onbright(b))
  })
  onDestroy(() => {
    onresult(null)
    onbright(null)
  })

  const set = (next: Partial<{ k: number; pool: SimPool }>) => onsim({ k: clampK(next.k ?? k), pool: next.pool ?? pool })
</script>

<span class="sim" role="group" aria-label="Similar curves" data-testid="sim">
  <span class="word">Similar:</span>
  <span class="seg" role="group" aria-label="Similar: off or top k">
    <button type="button" aria-pressed={!on} onclick={() => onsim(null)}>off</button>
    <button type="button" aria-pressed={on} onclick={() => !on && set({})}>top k</button>
  </span>
  <span class="kstep" class:dis={!on}>
    <span class="word">k</span>
    <button type="button" class="step" aria-label="Fewer similar curves (k − 1)" title="Fewer similar curves (k − 1)" disabled={!on || k <= K_MIN} onclick={() => set({ k: k - 1 })}>◀</button>
    <output data-testid="sim-k" aria-label="k, the number of similar curves per card">{k}</output>
    <button type="button" class="step" aria-label="More similar curves (k + 1)" title="More similar curves (k + 1)" disabled={!on || k >= K_MAX} onclick={() => set({ k: k + 1 })}>▶</button>
  </span>
  <span class="kstep" class:dis={!on}>
    <span class="word" id="sim-pool-label">pool:</span>
    <span class="seg" role="group" aria-labelledby="sim-pool-label">
      {#each POOLS as p (p)}
        <button type="button" aria-pressed={on && pool === p} disabled={!on} onclick={() => set({ pool: p })}>{POOL_WORDS[p]}</button>
      {/each}
    </span>
  </span>
</span>

<style>
  .sim, .kstep { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
  .sim { gap: 4px 8px; flex-wrap: wrap; }
  .word { color: var(--atlas-ink-2); }
  .kstep.dis .word, .kstep.dis output { color: var(--atlas-ink-3); }
  .seg > button { padding: 1px 8px; font-size: var(--pkv-text-xs); }
  .step { padding: 0 5px; font-size: 0.65rem; line-height: 1.4; }
  output { min-width: 1.6em; text-align: center; font-variant-numeric: tabular-nums; font-weight: 700; color: var(--atlas-ink); }
</style>
