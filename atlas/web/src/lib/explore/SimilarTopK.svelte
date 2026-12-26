<script lang="ts">
  // Similar: top k's search (topk.ts; its controls are SimilarControls.svelte): while the link's sim is on, each card's k
  // most similar curves, given to the curves panel as lines on the card's scale with their words and links, and to the
  // network band as the nodes that stay bright. It draws nothing itself, and is mounted whether the curves are open or
  // folded (the band's rule does not depend on them being open); only the curves panel mounts it, so Zen mode never
  // does. Not in the Δ view (Δ is no curve to compare). A live search of your change starts only once it may be searched
  // (`change`), at most once per card for it (TopKSearches).
  import { onDestroy, untrack } from 'svelte'
  import type { Atlas } from '../data/atlas'
  import type { Entity } from '../data/types'
  import { href } from '../route.svelte'
  import { engineFor } from '../similarity/engine'
  import { isAbortError } from '../similarity/search'
  import { similarityOf } from '../similarity/shared'
  import { site } from '../state.svelte'
  import type { CardCurves } from './cards'
  import { brightNodes, entityNamer, hoverWords, matchSources, simLines, simWords, TopKSearches, type CardAnswer, type SimFound, type SimLine } from './topk'
  import type { MatchSource } from './url'
  import { K_DEFAULT, DEFAULT_POOL, type SimPool } from './url'

  let { atlas, run, cards, sim, timeUnit, delta, entities, nodes, linkTo, change, onresult, onbright, onsources }: {
    atlas: Atlas
    run: { runId: string; studyKey: string }
    cards: CardCurves[]
    /** the link's sim: k and the pool; null: off */
    sim: { k: number; pool: SimPool } | null
    timeUnit: string | null
    /** the dose response's Δ view is on: nothing is drawn */
    delta: boolean
    /** the export's entities, to name the matches */
    entities: Entity[]
    /** the band's nodes with their entity */
    nodes: { key: string; entityId: string | null; entityKind: string | null }[]
    /** the Explorer of a model at an entity */
    linkTo: (runId: string, entity: string) => string
    /** the change the cards draw (its share-link text; '' none) once it may be searched live; null while a slider is
     *  held, or while the change let go is still being simulated: no live search starts then */
    change: string | null
    onresult: (r: SimFound | null) => void
    /** the sources of the matches drawn, for Data sources */
    onsources: (s: MatchSource[]) => void
    onbright: (nodes: ReadonlySet<string> | null) => void
  } = $props()

  // primitives: a new link (the playhead let go, another network style) is no new search
  const on = $derived(sim !== null)
  const k = $derived(sim?.k ?? K_DEFAULT)
  const pool = $derived(sim?.pool ?? DEFAULT_POOL)
  const runId = $derived(run.runId)
  const studyKey = $derived(run.studyKey)
  const names = $derived(entityNamer(entities))

  const DELTA = 'Similar curves are not drawn in the Δ view: Δ is the dose response’s change from as fitted, not a curve to compare.'
  const NO_INDEX = 'This snapshot has no similarity index (atlas.json “similarity” is null), so no similar curve can be found.'

  /** the panel's searches, made once the similarity data are read */
  let searches: TopKSearches | null = null
  /** what was found, by card: its answer and its lines on the card's scale; or why nothing is drawn. Kept until the next
   *  answer is in, so the lines do not blink while it runs */
  let found = $state.raw<{ cards: (CardAnswer & { lines: SimLine[] })[]; why: string | null; k: number; pool: SimPool; sources?: MatchSource[] } | null>(null)

  $effect(() => {
    const isOn = on, kk = k, pp = pool, cs = cards, d = delta, unit = timeUnit, ch = change, rid = runId, sk = studyKey
    if (!isOn) {
      found = null
      return
    }
    if (d || !atlas.hasSimilarity()) {
      found = { cards: [], why: d ? DELTA : NO_INDEX, k: kk, pool: pp }
      return
    }
    let gone = false
    ;(async () => {
      const data = await similarityOf(atlas)
      if (searches?.s.data !== data) searches = new TopKSearches({ data, engine: () => engineFor(data, site.caps) })
      const answers = await searches.answer(cs, { k: kk, pool: pp, change: ch, runId: rid, studyKey: sk, timeUnit: unit })
      if (gone) return
      const view = new Map(cs.map((c) => [c.key, c.view]))
      const done = answers.map((a) => ({ ...a, lines: simLines(a.ms, data, view.get(a.key) ?? 'fc') }))
      const drawn = done.flatMap((a) => a.lines.filter((l) => l.pts.some((p) => p.y !== null)).map((l) => l.match))
      found = { cards: done, why: null, k: kk, pool: pp, sources: matchSources(drawn, data) }
    })().catch((e) => {
      // a newer change superseded this search: the newer one answers
      if (gone || isAbortError(e)) return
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
        return [c.key, { lines, notes: simWords(c.q, c.ms, f.k, f.pool, c.live), kinds: (['model', 'measured'] as const).filter((x) => lines.some((l) => l.kind === x)) }]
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
    const s = found?.sources ?? []
    untrack(() => onsources(s))
  })
  $effect(() => {
    const b = bright
    untrack(() => onbright(b))
  })
  onDestroy(() => {
    onresult(null)
    onbright(null)
    onsources([])
  })
</script>
