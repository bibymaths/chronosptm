<script lang="ts">
  // One card of the Explorer's curves (cards.ts cardCurves): measured (circles, each replicate), as fitted (solid),
  // your change (dashed), the dose response (25 to 100 %, dotted, light to full; dosefan.ts places their labels) and
  // derived (ptmcurve, dotted) on the page's one scale (scale.ts), named in its legend and on its axis, with the
  // playhead at t; in its header the distance to the measured data (distance.ts, on its own comparison scale), as
  // fitted → your change. A missing value is a gap in its line; nothing is drawn between two values the curve does not
  // have. With "Show where the dynamics change", each curve's change points (changes.ts) in its own line style: a rule
  // across as fitted (solid) or your change (dashed) at the first time after the change; for measured a dotted span with
  // a cap at each end, from the last measured time before the change to the last it spans, in a row of its own under
  // the time axis (outside the data: nothing it draws looks like a measured value); a hover names the curve. Not in the
  // Δ view (its note says so). With Similar: top k (topk.ts, SimilarTopK.svelte), each match a thin grey line over the
  // range it was compared on, under the card's own lines, named on hover and a link (SimilarLines.svelte); the y axis
  // takes them in, and the note says how many lie under as fitted or coincide (nothing more of them to see). Not in the
  // Δ view.
  import { DISTANCE_WORDS } from '../data/words'
  import { fmtNum } from '../plots/segments'
  import { sampleWords, type CardCurves, type Pt } from './cards'
  import { hoverWords, skippedWords, spanRowsOn, type Mark } from './changes'
  import { fmtDistance, type Distance } from './distance'
  import { deltaDomain, fanDomain, fitLabels, flatPad, leaderOf, offWords, placeLabels, shareLabels, tickWords } from './dosefan'
  import SimilarLines from './SimilarLines.svelte'
  import Info from '../ui/Info.svelte'
  import { logLine, logTicks, timeTicks } from './axes'
  import { timeMap } from './transport'
  import { unseenWords, type CardSimilar } from './topk'

  let { card, t, t0, t1, timeUnit, height, chip = null, marks = null, similar = null, logUnit = null, logy = false }: {
    card: CardCurves
    t: number
    /** the x axis: the run's time span */
    t0: number
    t1: number
    timeUnit: string | null
    /** the card's least height in px (it grows to keep its plot at least PLOT_MIN tall) */
    height: number
    /** the distance of the card's entity to its measured values, as fitted and of your change; null: not measured */
    chip?: { fitted: Distance | null; changed: Distance | null } | null
    /** the change points of the card's curves, when they are shown (changes.ts); null: not shown */
    marks?: { fitted: readonly Mark[]; changed: readonly Mark[]; measured: readonly Mark[] } | null
    /** the card's similar curves, while Similar: top k is on (topk.ts); null: off */
    similar?: CardSimilar | null
    /** log x (axes.ts): the unit t₁ of log(1 + (t − t0) / t₁); null: a linear time axis */
    logUnit?: number | null
    /** log y (axes.ts): the values on a log10 axis, a value ≤ 0 not drawn; never in the Δ view */
    logy?: boolean
  } = $props()

  /** the plot's box (what the card's title, legend and note leave), in whole pixels: read at once when it is laid out
   *  (as bind:clientWidth does), then from the ResizeObserver's own entry at each of the browser's rendering updates that
   *  change it (no layout read there: a splitter drag or a window resize lays out once, not once per card); an entry
   *  that changes no whole pixel changes nothing. The plot has no padding or border, so its content box is its box. The
   *  drawing takes its whole pixels, so it is never larger than the box it was measured in.
   *  Nothing outside the drawing follows this box in the rendering update that measured it: the drawing is out of the
   *  flow (.plot > svg), the room under the time axis for the change points' rows is kept from their times alone
   *  (spanRoom), and the words on similar curves that cannot be seen apart are set in room kept for their longest
   *  (unseenRoom), in the same update. So a new box redraws the drawing and lays out nothing else: no observed plot is
   *  resized by its own measurement (no ResizeObserver loop) */
  let plotEl = $state<HTMLElement | undefined>()
  let box = $state({ w: 0, h: 0 })
  $effect(() => {
    const el = plotEl
    if (!el) return
    let w = -1, h = -1
    const set = (bw: number, bh: number) => {
      const fw = Math.floor(bw), fh = Math.floor(bh)
      if (fw === w && fh === h) return
      w = fw
      h = fh
      box = { w, h }
    }
    const r = el.getBoundingClientRect()
    set(r.width, r.height)
    const ro = new ResizeObserver((entries) => {
      const c = entries[entries.length - 1]?.contentRect
      if (c) set(c.width, c.height)
    })
    ro.observe(el)
    return () => ro.disconnect()
  })
  const width = $derived(box.w)
  const boxH = $derived(box.h)
  const ML = 50, MT = 8, MB = 22
  /** the time axis's labels: their baseline below the plot */
  const TICK_Y = 15
  /** a dose label as this browser lays it out (a hidden probe): its height and the width of a character, in the
   *  drawing's own units (the drawing is scaled only while it is fitted into a box that changed, see .plot > svg); the
   *  labels are at least a line apart, the off-chart ones (with their halo) a line and the halo */
  let probe = $state<SVGTextElement | null>(null)
  let line = $state({ h: 13, ch: 5.6 })
  $effect(() => {
    void width
    if (!probe) return
    const r = probe.getBoundingClientRect(), m = probe.getScreenCTM()
    const sx = m && m.a > 0 ? m.a : 1, sy = m && m.d > 0 ? m.d : 1
    if (r.height > 0) line = { h: r.height / sy, ch: r.width / sx / (probe.textContent?.length || 1) }
  })
  const GAP = $derived(Math.ceil(line.h) + 1)
  /** no card loses its plot: the card grows to keep it this tall (its row in Curves.svelte grows with it) */
  const PLOT_MIN = 120
  /** a row of measured's change-point spans under the time axis: the plot grows by it, the data keep their room */
  const CP_ROW = 10
  /** the time axis (px) the room for the spans' rows is kept on: about the narrowest a card has (a 1024 px window, the
   *  knobs panel at its widest). Spans laid out on a wider axis need no more rows than on this one, so the plot's least
   *  height keeps room for every row it draws, from the spans' times alone, never from the box it is drawn in */
  const SPAN_AXIS = 120
  const plotMin = $derived.by(() => PLOT_MIN + spanRoom * CP_ROW)
  const plotH = $derived(Math.max(plotMin, boxH))
  const finite = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v)

  /** the Δ view (cards.ts deltaLines): only the dose lines, as change from as fitted, which is the zero line */
  const dview = $derived(card.deltas !== null)
  /** log y, never in the Δ view (its lines are changes, around 0) */
  const ly = $derived(logy && !dview)
  /** the card's curves as drawn: on log y each value as its log10, a value ≤ 0 a gap (axes.ts), and how many those are */
  const drawn = $derived.by(() => {
    if (!ly) return { fitted: card.fitted, changed: card.changed, derived: card.derived, doses: card.doses, measured: card.measured as (typeof card.measured[number] & { raw?: number })[], dropped: 0, floor: 0 }
    const f = logLine(card.fitted, card.atFloor.fitted), c = logLine(card.changed, card.atFloor.changed), d = logLine(card.derived)
    const doses = card.doses?.map((x) => ({ ...x, line: logLine(x.pts, x.atFloor) })) ?? null
    const measured = card.measured.filter((m) => m.y > 0).map((m) => ({ ...m, raw: m.y, y: Math.log10(m.y) }))
    const lines = [f, c, d, ...(doses ?? []).map((x) => x.line)]
    const dropped = lines.reduce((a, l) => a + l.dropped, 0) + (card.measured.length - measured.length)
    const floor = lines.reduce((a, l) => a + l.floor, 0)
    return { fitted: f.pts, changed: c.pts, derived: d.pts, doses: doses?.map(({ line, ...x }) => ({ ...x, pts: line.pts! })) ?? null, measured, dropped, floor }
  })
  /** a value as drawn back in its own units (for ticks and words) */
  const unY = (v: number) => (ly ? 10 ** v : v)
  /** the dose lines drawn: as they are, or in the Δ view as change from as fitted */
  const lines = $derived(card.deltas ?? drawn.doses)
  /** as fitted in the Δ view: 0 wherever as fitted has a value (a gap where it has none) */
  const zero = $derived(dview ? (card.fitted ?? []).map((p) => ({ t: p.t, y: finite(p.y) ? 0 : null })) : null)
  /** the y axis: measured, as fitted, your change and derived; each dose line unless it would make the span more than
   *  3× wider (that line runs off the chart, its label says where it goes). In the Δ view: the dose lines' own span,
   *  from the 25 % line (dosefan.ts deltaDomain); where no dose moves the curve beyond the engine's tolerance, the zero
   *  line's own axis while every line fits in it, so solver noise is not blown up, and never a line cut off unsaid */
  /** the similar curves drawn: never in the Δ view */
  const sims = $derived(dview ? [] : (similar?.lines ?? []).map((l) => (ly ? { ...l, pts: logLine(l.pts).pts! } : l)))
  const fan = $derived.by(() => {
    const base = dview ? [] : [drawn.measured, drawn.fitted, drawn.changed, drawn.derived, ...sims.map((l) => l.pts)].flatMap((c) => (c ?? []).map((p) => p.y)).filter(finite)
    const doses = (lines ?? []).map((d) => d.pts.map((p) => p.y))
    const d = dview ? deltaDomain(doses, !!card.deltaStill) : fanDomain(base, doses)
    const any = base.length > 0 || (zero ?? []).some((p) => p.y !== null) || doses.some((ys) => ys.some(finite))
    return { any, lo: d.lo, hi: d.hi, off: doses.map((_, i) => d.off[i] ?? false) }
  })
  /** the dose lines that run off the chart, and where they go, in words */
  const offs = $derived(
    (lines ?? []).flatMap((d, i) => (fan.off[i] ? [{ pct: d.pct, ...offWords(d.pct, d.pts.map((p) => p.t), (ly ? card.doses![i].pts : d.pts).map((p) => p.y), { lo: unY(fan.lo), hi: unY(fan.hi) }, timeUnit) }] : [])),
  )
  // each has its own row of words outside the plot: above it for a line that goes up, below the time axis for one
  // that goes down
  const MTd = $derived(MT + offs.filter((o) => o.dir === 'up').length * GAP)
  const downs = $derived(offs.filter((o) => o.dir === 'down').length)
  const ih = $derived.by(() => plotH - MTd - MB - downs * GAP - spanRows * CP_ROW)
  const domain = $derived.by(() => {
    if (!fan.any) return null
    let lo = fan.lo, hi = fan.hi
    if (lo === hi) {
      const d = flatPad(lo)
      lo -= d
      hi += d
    }
    const pad = (hi - lo) * 0.06
    return [lo - pad, hi + pad] as const
  })
  const y = (v: number) => (domain ? MTd + ih - ((v - domain[0]) / (domain[1] - domain[0])) * ih : 0)

  /** the dose lines' labels in the right column: at their line ends, shared where lines end within a pixel, spread
   *  apart with leaders (dosefan.ts); a line that runs off the chart is labelled where it leaves instead */
  const column = $derived.by(() => {
    if (!lines || !domain) return []
    const ends = lines.flatMap((d, i) => {
      const last = fan.off[i] ? undefined : d.pts.findLast((p) => finite(p.y))
      return last ? [{ y: y(last.y!), pct: d.pct, t: last.t }] : []
    })
    // the column runs beside the plot, from the svg's top down to the plot's foot: never on the row of the time axis's
    // labels below it ("240 min"), whatever the browser's font
    const top = Math.ceil(line.h / 2) + 1, bottom = Math.max(top, MTd + ih + 2 - Math.ceil(line.h / 2))
    const groups = fitLabels(shareLabels(ends), top, bottom, GAP)
    return placeLabels(groups.map((g) => ({ y: g.y, text: g.text })), top, bottom, GAP).map((p) => {
      const members = ends.filter((e) => groups.find((g) => g.text === p.text)!.pcts.includes(e.pct))
      // (their leaders are drawn from t: the column's width sets the plot's)
      return { ...p, members }
    })
  })
  const MR = $derived(lines ? Math.max(14, 12 + Math.max(0, ...column.map((c) => c.text.length)) * line.ch) : 14)
  const iw = $derived(Math.max(10, width - ML - MR))
  const tmap = $derived(timeMap(t0, t1, logUnit))
  const x = (v: number) => (logUnit === null ? ML + ((v - t0) / (t1 - t0 || 1)) * iw : ML + tmap.pos(v) * iw)
  /** each label's leaders: to its line's last point inside the plot, also for a line that ends before the run */
  const leaders = $derived(column.map((c) => c.members.map((e) => leaderOf({ x: x(e.t), y: e.y }, c.y, ML + iw, c.members.length > 1)).filter((l) => l !== null)))
  /** the words of the lines that run off the chart, in their rows outside the plot (clear of the lines, the playhead and
   *  both axes' labels), from where the line leaves, never into the label column */
  const offLabels = $derived.by(() => {
    let up = 0, down = 0
    return offs.map((o) => {
      const w = o.text.length * line.ch
      const lx = Math.max(2, Math.min(x(o.exit) - 4, ML + iw - w))
      const ly = o.dir === 'down' ? MTd + ih + 18 + GAP * down++ + GAP / 2 : MTd - 3 - GAP * up++ - GAP / 2
      return { pct: o.pct, text: o.text, x: lx, y: ly }
    })
  })
  /** the grade of a dose line: light (25 %) to full (100 %) */
  const grade = (pct: number) => 0.25 + 0.75 * (pct / 100)
  const clipId = $derived(`plot-${card.key.replace(/[^A-Za-z0-9_-]/g, '_')}`)
  /** a line through the points; a missing value starts a new piece */
  function path(pts: Pt[] | null): string {
    if (!pts || !domain) return ''
    let d = '', pen = false
    for (const p of pts) {
      if (p.y === null || !Number.isFinite(p.y)) {
        pen = false
        continue
      }
      d += `${pen ? 'L' : 'M'}${x(p.t).toFixed(1)} ${y(p.y).toFixed(1)}`
      pen = true
    }
    return d
  }
  /** four to six round values on the y axis */
  const yTicks = $derived.by(() => {
    if (!domain) return []
    if (ly) return logTicks(domain[0], domain[1])
    const span = domain[1] - domain[0], raw = span / 5, mag = 10 ** Math.floor(Math.log10(raw))
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw
    const out: number[] = []
    for (let v = Math.ceil(domain[0] / step) * step; v <= domain[1] + 1e-12; v += step) out.push(+v.toPrecision(12))
    return out
  })
  const xTicks = $derived(timeTicks(t0, t1, logUnit, iw))
  const rss = (d: Distance | null) => (d ? fmtDistance(d.rss) : '–')
  const chipTitle = $derived.by(() => {
    if (!chip?.fitted) return ''
    const part = (who: string, d: Distance | null) => (!d ? '' : `${who}: ${d.rss === null ? 'no point compared' : `${d.rss} over ${d.n} point${d.n === 1 ? '' : 's'}`}${d.left_out ? `, ${d.left_out} measured value${d.left_out === 1 ? '' : 's'} left out (${d.reasons.map((r) => `${r.count}: ${r.reason}`).join('; ')})` : ''}`)
    return [`${DISTANCE_WORDS}, in this browser from the curves drawn`, part('as fitted', chip.fitted), part('your change', chip.changed)].filter(Boolean).join('. ')
  })
  const head = $derived(Math.min(Math.max(t, t0), t1))
  /** "N %" kept on one line */
  const nb = (s: string | null) => (s ?? '').replace(/ %/g, '\u00a0%')
  const doseWords = $derived(nb(card.labels.doses))
  /** the y axis's words along it: the card's scale where short, else the page's scale; the whole under ⓘ */
  const yShort = $derived(`${card.scale.length <= 26 ? card.scale : card.view === 'log2' ? 'log2 fold change' : 'fold change'}${ly ? ' (log)' : ''}`)
  /** the dose lines drawn, as a range ("25–100 %") */
  const doseRange = $derived.by(() => {
    const p = (card.deltas ?? card.doses ?? []).map((d) => d.pct)
    return p.length ? `${Math.min(...p)}–${Math.max(...p)}\u00a0%` : ''
  })

  // ---------------------------------------------------------------- change points
  /** shown: the tickbox is on, and this is not the Δ view (which draws none) */
  const cpOn = $derived(marks !== null && !dview)
  const inRun = (m: Mark) => m.t >= t0 && m.t <= t1
  const clampY = (v: number) => Math.min(Math.max(v, MTd), MTd + ih)
  /** as fitted's and your change's: a rule 26 px tall centred on the line where it changes (at its foot where the line
   *  has no point there on this scale) */
  const ruleMarks = $derived.by(() => {
    if (!cpOn || !domain) return []
    return (['fitted', 'changed'] as const).flatMap((curve) => {
      const pts = drawn[curve]
      if (!pts) return []
      return marks![curve].filter(inRun).map((m, i) => {
        const p = pts.find((q) => q.t === m.t)
        const cy = p && p.y !== null && Number.isFinite(p.y) ? y(p.y) : MTd + ih - 13
        return { id: `${curve}-${i}`, curve, t: m.t, x: x(m.t), y1: clampY(cy - 13), y2: clampY(cy + 13), words: hoverWords(curve, m) }
      })
    })
  })
  /** measured's: one span per change, the replicates that share it named together, each on a row under the time axis
   *  (and the dose lines' words below it); spans that would come within 8 px of each other go on the next row */
  const spanGroups = $derived.by(() => {
    if (!cpOn || !domain || !card.measuredSeries.length) return []
    const by = new Map<string, { t: number; after: number; until: number; of: { replicate: string | null; condition: string | null }[] }>()
    for (const m of marks!.measured.filter(inRun)) {
      const k = `${m.after}\u0000${m.until}`
      const one = by.get(k)
      if (one) one.of.push(m)
      else by.set(k, { t: m.t, after: m.after, until: m.until, of: [m] })
    }
    return [...by.values()].sort((a, b) => a.after - b.after)
  })
  /** the rows the plot keeps room for (on SPAN_AXIS) */
  const spanRoom = $derived(spanGroups.length ? Math.max(...spanRowsOn(spanGroups, t0, t1, SPAN_AXIS)) + 1 : 0)
  /** the rows on the card's own time axis, so a wide card stacks no more than its spans need. Its width is the plot's
   *  box less the margins: as wide as the plot is drawn where the card has no dose lines (MR is then 14); with dose
   *  lines their labels' column sets MR from the plot's height, which the rows set, so there the rows stay on SPAN_AXIS.
   *  Never narrower than SPAN_AXIS, so never more rows than the room kept; the drawing alone follows them */
  const spanAxis = $derived(lines ? SPAN_AXIS : Math.max(SPAN_AXIS, width - ML - 14))
  const spanMarks = $derived.by(() => {
    const rows = spanRowsOn(spanGroups, t0, t1, spanAxis)
    return spanGroups.map((m, i) => ({ id: i, t: m.t, after: m.after, until: m.until, row: rows[i], words: hoverWords('measured', m, m.of) }))
  })
  const spanRows = $derived(spanMarks.length ? Math.max(...spanMarks.map((m) => m.row)) + 1 : 0)
  /** where they are drawn: under the time axis's words and the rows of the dose lines' words */
  const spanDrawn = $derived(spanMarks.map((m) => ({ ...m, x1: x(m.after), x2: x(m.until), y: MTd + ih + MB + downs * GAP + m.row * CP_ROW + CP_ROW / 2 })))
  /** the change points in words, for the plot's label */
  const cpWords = $derived(
    cpOn
      ? [...(['fitted', 'changed'] as const).map((c) => ({ c, ts: ruleMarks.filter((m) => m.curve === c).map((m) => fmtNum(+m.t.toPrecision(4))) })), { c: 'measured' as const, ts: spanMarks.map((m) => fmtNum(+m.t.toPrecision(4))) }]
        .filter((p) => p.ts.length).map((p) => `${p.c === 'fitted' ? 'as fitted' : p.c === 'changed' ? 'your change' : 'measured'} at t = ${p.ts.join(', ')}`).join('; ')
      : '',
  )
  /** the card's notes on change points: none found, or measured runs too short to search */
  const cpNotes = $derived.by(() => {
    if (!cpOn || !domain) return []
    const out: string[] = []
    if (!ruleMarks.length && !spanMarks.length) out.push('no change point on this card’s curves (computed by the atlas, cpdust)')
    out.push(...skippedWords(card.measuredSeries))
    return out
  })
  let article: HTMLElement | undefined = $state()
  /** the hover's words, by the pointer */
  let tip = $state<{ x: number; y: number; right: boolean; text: string } | null>(null)
  function hover(e: PointerEvent, text: string) {
    if (!article) return
    const r = article.getBoundingClientRect()
    const px = e.clientX - r.left, py = e.clientY - r.top
    tip = { x: px < r.width / 2 ? px + 12 : r.width - px + 12, y: Math.max(4, py - 34), right: px >= r.width / 2, text }
  }
  /** a similar curve's words, by the pointer (or by the line, for the keyboard): above it, growing upwards (its lines
   *  are long, and a card low in the panel would cut them off below), or under it near the card's top */
  let simTip = $state<{ x: number; right: boolean; top: number | null; bottom: number | null; words: [string, string] } | null>(null)
  function simHover(words: [string, string] | null, at: { x: number; y: number }) {
    if (!article || !words) return void (simTip = null)
    const r = article.getBoundingClientRect()
    const px = at.x - r.left, py = at.y - r.top, above = py > 110
    simTip = { x: px < r.width / 2 ? px + 12 : r.width - px + 12, right: px >= r.width / 2, top: above ? null : py + 16, bottom: above ? r.height - py + 10 : null, words }
  }
  const SIM_KIND: Record<string, string> = { model: 'model curves', measured: 'measured curves' }
  /** what of the similar curves cannot be seen apart where they are drawn: those under as fitted, and those that
   *  coincide (in px of the drawing, so of the plot's box) */
  const simUnseen = $derived(domain && sims.length ? unseenWords(sims, drawn.fitted, y) : [])
  /** the line under the legend: in the Δ view what it leaves out first, then only the notes of the lines it draws */
  const notes = $derived(
    dview
      ? (card.deltaNotes ?? [])
      : [card.note, card.derivedWhy, ...card.foldNotes, ...card.floorNotes, ly ? null : card.floorDrawn, ...card.measuredLeftOut.map((l) => `${l.count} measured value${l.count === 1 ? '' : 's'} not drawn: ${l.reason}`), ...cpNotes, ...(similar?.notes ?? []), drawn.floor ? `${drawn.floor} value${drawn.floor === 1 ? '' : 's'} at the solver’s floor not drawn on log y` : null, drawn.dropped ? `${drawn.dropped} value${drawn.dropped === 1 ? '' : 's'} ≤ 0 not drawn on log y` : null].filter((n): n is string => !!n),
  )
  const simWords = $derived(sims.length ? `; similar (computed by the atlas, top k): ${(similar?.kinds ?? []).map((k) => `${sims.filter((l) => l.kind === k).length} ${SIM_KIND[k]}`).join(', ')}` : '')
  const plotLabel = $derived(
    dview
      ? `${card.long}, ${card.deltaAxis}: ${card.labels.doses} (${card.doseNote}); as fitted is the zero line; over time`
      : `${card.long}: ${[card.measured.length ? card.labels.measured : '', card.fitted ? card.labels.fitted : '', card.changed ? card.labels.changed : '', card.doses ? `${card.labels.doses} (${card.doseNote})` : '', card.derived ? card.labels.derived : ''].filter(Boolean).join('; ')}, over time${cpWords ? `; change points (computed by the atlas, cpdust): ${cpWords}` : ''}${simWords}`,
  )
</script>

<article class="card" data-testid="card" bind:this={article} style:min-height="{height}px" style:--plot-min="{plotMin}px" aria-labelledby="card-{card.key}">
  <header>
    <div class="head-text">
      <h3 id="card-{card.key}">{card.title}</h3>
    </div>
    {#if !dview && chip?.fitted}
      <span class="chip" data-testid="distance" title={chipTitle}>distance {rss(chip.fitted)}{chip.changed ? ' → ' : ''}{#if chip.changed}<b>{rss(chip.changed)}</b>{/if}</span>
    {/if}
    <!-- what each line is in full, how the card is drawn, and its notes: in the page, shown on demand -->
    <Info label="About {card.long}" mark={notes.length > 0 || simUnseen.length > 0} testid="card-info">
      <p class="axis-words">{#if dview}<span data-testid="delta-axis">{card.deltaAxis}</span>{:else}<span class="scale">{card.scale}</span>{#if ly}<span data-testid="log-y"> · log axis</span>{/if}{#if logUnit !== null}<span data-testid="log-x"> · log time</span>{/if}{/if}</p>
      <ul data-testid="legend-full">
        {#if dview}
          {#if card.fitted}<li>{card.labels.fitted}: the zero line</li>{/if}
          <li>{doseWords}: each dose as change from as fitted · {nb(card.doseNote)}</li>
        {:else}
          {#if card.measured.length}<li>{card.labels.measured}</li>{/if}
          {#if card.fitted}<li>{card.labels.fitted}</li>{/if}
          {#if card.changed}<li>{card.labels.changed}</li>{/if}
          {#if card.doses}<li>{doseWords} · {nb(card.doseNote)}</li>{/if}
          {#if card.derived}<li>{card.labels.derived}</li>{/if}
          {#if sims.length}<li>similar (computed by the atlas, top k): {(similar?.kinds ?? []).map((k) => SIM_KIND[k]).join(', ')}</li>{/if}
        {/if}
      </ul>
      {#if notes.length}<p class="note" data-testid="card-note">{notes.join(' · ')}</p>{/if}
      {#if simUnseen.length}<p data-testid="card-unseen">{simUnseen.join(' · ')}</p>{/if}
    </Info>
  </header>
  <!-- the legend in short words, each line named (never told apart by colour alone); in full under ⓘ -->
  <ul class="legend" data-testid="legend">
    {#if dview}
      {#if card.fitted}<li title={card.labels.fitted}><svg width="18" height="10" aria-hidden="true"><line x1="1" x2="17" y1="5" y2="5" class="fitted" /></svg><span>as fitted (model): 0</span></li>{/if}
      <li title={card.labels.doses ?? ''}><svg width="18" height="10" aria-hidden="true"><line x1="1" x2="17" y1="5" y2="5" class="dose" /></svg><span>Δ dose {doseRange} (model)</span></li>
    {:else}
      {#if card.measured.length}<li title={card.labels.measured}><svg width="14" height="10" aria-hidden="true"><circle cx="7" cy="5" r="3" class="meas" /></svg><span>measured</span></li>{/if}
      {#if card.fitted}<li title={card.labels.fitted}><svg width="18" height="10" aria-hidden="true"><line x1="1" x2="17" y1="5" y2="5" class="fitted" /></svg><span>as fitted <i>(model)</i></span></li>{/if}
      {#if card.changed}<li title={card.labels.changed}><svg width="18" height="10" aria-hidden="true"><line x1="1" x2="17" y1="5" y2="5" class="changed" /></svg><span>your change <i>(model)</i></span></li>{/if}
      {#if card.doses}<li title={card.labels.doses ?? ''}><svg width="18" height="10" aria-hidden="true"><line x1="1" x2="17" y1="5" y2="5" class="dose" /></svg><span>dose {doseRange} <i>(model)</i></span></li>{/if}
      {#if card.derived}<li title={card.labels.derived}><svg width="18" height="10" aria-hidden="true"><line x1="1" x2="17" y1="5" y2="5" class="derived" /></svg><span>derived (ptmcurve)</span></li>{/if}
      {#if sims.length}
        {#each similar?.kinds ?? [] as k (k)}<li data-testid="sim-legend" title="similar (computed by the atlas, top k): {SIM_KIND[k]}"><svg width="18" height="10" aria-hidden="true"><line x1="1" x2="17" y1="5" y2="5" class="sim-key {k}" /></svg><span>similar, top k ({k})</span></li>{/each}
      {/if}
    {/if}
  </ul>
  <div class="plot" bind:this={plotEl}>
    {#if !domain}
      <p class="empty-card">{card.empty ?? 'No value to draw.'}</p>
    {:else if width > 0}
      <!-- drawn in the plot's box as last measured; from a change of the box to the browser's next rendering update the
           drawing can be larger than the box is now, and is then fitted into it (its CSS) at one scale for both axes, so
           no word or point is distorted, and never hung out of the card. At rest its scale is 1 -->
      <svg {width} height={plotH} viewBox="0 0 {width} {plotH}" preserveAspectRatio="xMidYMid meet" role="img" aria-label={plotLabel}>
        {#each yTicks as v (v)}
          <line class="grid" x1={ML} x2={ML + iw} y1={y(v)} y2={y(v)} />
          <text class="tick" x={ML - 6} y={y(v) + 3} text-anchor="end">{tickWords(+unY(v).toPrecision(6))}</text>
        {/each}
        <!-- the y axis's words (the card's scale), along it -->
        <text class="y-title" data-testid="y-title" transform="translate(9 {MTd + ih / 2}) rotate(-90)" text-anchor="middle">{dview ? 'Δ from as fitted' : yShort}</text>
        {#each xTicks as v, i (i)}
          <text class="tick" data-testid="x-tick" x={x(v)} y={MTd + ih + TICK_Y} text-anchor={i === 0 ? 'start' : i === xTicks.length - 1 ? 'end' : 'middle'}>{fmtNum(v)}{i === xTicks.length - 1 && timeUnit ? ` ${timeUnit}` : ''}</text>
        {/each}
        <defs><clipPath id={clipId}><rect x={ML} y={MTd} width={iw} height={ih} /></clipPath></defs>
        {#if sims.length}<SimilarLines lines={sims} layer="lines" {path} clip={clipId} onhover={simHover} />{/if}
        {#if dview}
          <path class="fitted" data-testid="zero-line" d={path(zero)} />
        {:else}
          <path class="derived" d={path(drawn.derived)} />
          <path class="fitted" d={path(drawn.fitted)} />
        {/if}
        {#if lines}
          <g clip-path="url(#{clipId})">
            {#each lines as d (d.pct)}<path class="dose" data-pct={d.pct} d={path(d.pts)} style:stroke-opacity={grade(d.pct)}><title>{d.label}{dview ? ', as change from as fitted' : ''}</title></path>{/each}
          </g>
          {#each column as c, i (c.text)}
            {#each leaders[i] ?? [] as l, k (k)}<line class="leader" x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} />{/each}
            <text class="dose-label" data-testid="dose-label" x={ML + iw + 5} y={c.y} dominant-baseline="central">{c.text}</text>
          {/each}
          {#each offLabels as o (o.pct)}<text class="dose-label off" data-testid="dose-label" x={o.x} y={o.y} dominant-baseline="central">{o.text}</text>{/each}
          <text class="dose-label" bind:this={probe} x="0" y="0" visibility="hidden" aria-hidden="true">100 % ↓ to −20.3 by 240 min</text>
        {/if}
        {#if !dview}
          <path class="changed" d={path(drawn.changed)} />
          {#each drawn.measured as p, i (i)}<circle class="meas" cx={x(p.t)} cy={y(p.y)} r="3"><title>{card.labels.measured}{sampleWords(p) ? `, ${sampleWords(p)}` : ''}: {fmtNum(p.raw ?? p.y)} at {fmtNum(p.t)}{timeUnit ? ` ${timeUnit}` : ''}</title></circle>{/each}
        {/if}
        <!-- the marks' words are in the plot's label; the pointer gets them as a tip (the plot is one image to a reader) -->
        {#each ruleMarks as m (m.id)}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <g class="cp cp-{m.curve}" data-testid="cp-mark" data-curve={m.curve} data-t={m.t} onpointerenter={(e) => hover(e, m.words)} onpointerleave={() => (tip = null)}>
            <line class="cp-rule" x1={m.x} x2={m.x} y1={m.y1} y2={m.y2} />
            <rect class="cp-hit" x={m.x - 5} y={m.y1} width="10" height={m.y2 - m.y1} />
          </g>
        {/each}
        {#each spanDrawn as m (m.id)}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <g class="cp cp-measured" data-testid="cp-mark" data-curve="measured" data-t={m.t} onpointerenter={(e) => hover(e, m.words)} onpointerleave={() => (tip = null)}>
            <line class="cp-span" x1={m.x1} x2={m.x2} y1={m.y} y2={m.y} />
            <line class="cp-cap" x1={m.x1} x2={m.x1} y1={m.y - 3.5} y2={m.y + 3.5} />
            <line class="cp-cap" x1={m.x2} x2={m.x2} y1={m.y - 3.5} y2={m.y + 3.5} />
            <rect class="cp-hit" x={m.x1 - 5} y={m.y - 5} width={m.x2 - m.x1 + 10} height="10" />
          </g>
        {/each}
        <line class="playhead" data-testid="playhead" x1={x(head)} x2={x(head)} y1={MTd} y2={MTd + ih} />
      </svg>
      {#if sims.length}
        <!-- the similar curves' links, over the drawing at its size and scale: a layer of their own, since the drawing is
             one image to a reader (its label names them); only their wide unseen strokes take the pointer -->
        <svg class="sim-hits" {width} height={plotH} viewBox="0 0 {width} {plotH}" preserveAspectRatio="xMidYMid meet" role="group" aria-label="{card.long}: the similar curves, each a link">
          <defs><clipPath id="{clipId}-hits"><rect x={ML} y={MTd} width={iw} height={ih} /></clipPath></defs>
          <SimilarLines lines={sims} layer="hits" {path} clip="{clipId}-hits" onhover={simHover} />
        </svg>
      {/if}
    {/if}
  </div>
  {#if tip && cpOn}
    <div class="cp-tip" role="tooltip" data-testid="cp-tip" style:left={tip.right ? null : `${tip.x}px`} style:right={tip.right ? `${tip.x}px` : null} style:top="{tip.y}px">{tip.text}</div>
  {/if}
  {#if simTip && sims.length}
    <div class="cp-tip sim-tip" role="tooltip" data-testid="sim-tip" style:left={simTip.right ? null : `${simTip.x}px`} style:right={simTip.right ? `${simTip.x}px` : null} style:top={simTip.top === null ? null : `${simTip.top}px`} style:bottom={simTip.bottom === null ? null : `${simTip.bottom}px`}><span>{simTip.words[0]}</span> <span class="sim-tip-2">{simTip.words[1]}</span></div>
  {/if}
</article>

<style>
  .card { position: relative; box-sizing: border-box; display: flex; flex-direction: column; min-width: 0; background: var(--atlas-surface); border: 1px solid var(--atlas-border); border-radius: 12px; padding: 8px 12px 4px; }
  /* where the card is narrow the chip goes under the title, never over it; a title too long for the card breaks
     between its words */
  header { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; min-width: 0; }
  .head-text { flex: 1 1 9em; min-width: 0; }
  h3 { display: inline; margin: 0 4px 0 0; font-size: var(--pkv-text-md, 0.95rem); overflow-wrap: normal; word-break: normal; }
  /* the axis words: on the title's line where they fit, else under it as a whole (an inline block goes to the next
     line), wrapping between words only, never inside one; never cut, so "(computed by the atlas)" is always read whole */
  .legend { display: flex; flex-wrap: wrap; gap: 2px 12px; margin: 4px 0 0; padding: 0; list-style: none; font-size: var(--pkv-text-xs); color: var(--atlas-ink-2); }
  .legend li { display: inline-flex; align-items: center; gap: 4px; }
  .legend i { font-style: normal; color: var(--atlas-ink-3); }
  .y-title { font-size: 9.5px; fill: var(--atlas-ink-3); }
  /* a basis of 0 (not 0 %): the drawing never sizes its own box; the box keeps the plot's minimum, the card grows */
  /* the drawing out of the flow: what the card asks of its row is the plot's least height, never the drawing's (which
     follows the plot, and would keep a stretched row from shrinking back) */
  .plot { position: relative; flex: 1 1 0px; min-height: var(--plot-min); overflow: hidden; }
  /* the drawing at its own size (width and height above, never larger than its box once measured), and never larger than
     the box as it is now: only then does the viewBox scale it, uniformly, to fit */
  .plot > svg { position: absolute; left: 0; top: 0; max-width: 100%; max-height: 100%; }
  .empty-card { margin: 12px 0; color: var(--atlas-ink-3); font-size: var(--pkv-text-sm); }
  svg { display: block; overflow: visible; }
  .grid { stroke: var(--atlas-grid); }
  .axis { stroke: var(--atlas-axis); }
  .tick { font-size: 10px; fill: var(--atlas-ink-3); }
  path, line.fitted, line.changed, line.derived { fill: none; }
  .fitted { stroke: var(--atlas-fit); stroke-width: 1.8; }
  .changed { stroke: var(--atlas-change); stroke-width: 2; stroke-dasharray: 6 4; }
  .derived { stroke: var(--atlas-ink-3); stroke-width: 1.5; stroke-dasharray: 1.5 3; }
  /* dotted, light (25 %) to full (100 %): their order reads without colour */
  .dose { stroke: var(--atlas-change); stroke-width: 1.6; stroke-dasharray: 0.1 3.2; stroke-linecap: round; }
  .leader { stroke: var(--atlas-ink-3); stroke-width: 0.6; }
  .dose-label { font-size: 9.5px; fill: var(--atlas-ink-2); font-variant-numeric: tabular-nums; }
  .dnote { color: var(--atlas-ink-3); }
  .nb { white-space: nowrap; }
  .chip { margin-left: auto; flex: none; padding: 0 8px; border-radius: 999px; background: var(--atlas-surface-2); color: var(--atlas-ink-2); font-size: var(--pkv-text-xs); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .chip b { color: var(--atlas-change); }
  .meas { fill: var(--atlas-surface); stroke: var(--atlas-meas); stroke-width: 1.4; }
  /* change points, each in its curve's style: as fitted solid ink, your change dashed in the change colour, measured a
     dotted span with a cap at each end; an unseen box around each takes the pointer */
  .cp-hit { fill: transparent; pointer-events: all; }
  .cp-rule { stroke-width: 2.6; pointer-events: none; }
  .cp-fitted .cp-rule { stroke: var(--atlas-fit); }
  .cp-changed .cp-rule { stroke: var(--atlas-change); stroke-dasharray: 4 2.5; }
  .cp-span { stroke: var(--atlas-meas); stroke-width: 1.6; stroke-dasharray: 1.5 2.5; pointer-events: none; }
  .cp-cap { stroke: var(--atlas-meas); stroke-width: 1.6; pointer-events: none; }
  .cp-tip { position: absolute; z-index: 5; max-width: 240px; padding: 4px 8px; border-radius: 6px; background: var(--atlas-ink); color: var(--atlas-surface); font-size: var(--pkv-text-xs); line-height: 1.3; pointer-events: none; box-shadow: var(--pkv-shadow-pop); }
  .playhead { stroke: var(--atlas-accent); stroke-width: 1.2; }
  /* the similar curves' key in the legend: as their lines are drawn (SimilarLines.svelte) */
  .sim-key { stroke: var(--atlas-ink-3); stroke-width: 1.1; }
  .sim-key.measured { stroke-dasharray: 3 2.5; }
  /* the links' layer lets the pointer through to the drawing except on its lines' unseen strokes */
  .plot > svg.sim-hits { pointer-events: none; }
  .sim-tip { max-width: 320px; }
  .sim-tip > span { display: block; }
  .sim-tip-2 { opacity: 0.8; }
</style>
