<script lang="ts">
  // The Explorer's transport: play or pause and loop, the time, the scrubber with a tick at each measured time (and,
  // with "Show where the dynamics change", a mark at each change point of the cards' curves, changes.ts: ▼ as fitted,
  // ◆ your change, ▽ measured, each named in the words under the scrubber), the speed, linear or log time, the
  // engine's state, and the button of the page's Data sources (lib/ui/DataSources.svelte). Its height is fixed (PANEL):
  // one row of controls over a line of words; narrower than PANEL.transportWide, a second row for the speed, the time
  // axis, the state and the sources, the words then across its width. The time takes its words' width on one line
  // (an unstated unit is long), its number a box wide enough for its longest label, so the scrubber stays
  // put while the time runs. `t` is the page's; a pause, a step, the
  // end of a drag or of a play commits it (to the link). Space and the arrows drive it while the focus is on the page
  // itself or in here, never in a knob, a field or a menu; on the page itself Up and Down stay the page's, to scroll.
  import { fmtNum } from '../plots/segments'
  import { CURVES, type CurveName } from './changes'
  import { PANEL } from './panels'
  import { measuredStep, player, SPEEDS, timeMap } from './transport'

  let { t = $bindable(), t0, t1, timeUnit, measured, logUnit, log = false, status, oncommit, changes = [], onsources }: {
    t: number
    t0: number
    t1: number
    timeUnit: string | null
    /** the run's measured times within t0 to t1, ascending */
    measured: readonly number[]
    /** log time's unit t₁ (transport.ts firstPositive); null: there is no log time */
    logUnit: number | null
    /** log x (the page's lx, set in the Scale panel): the scrubber on log time too */
    log?: boolean
    /** the engine's state in words (transport.ts engineStatus) */
    status: string
    oncommit: (t: number) => void
    /** the change points of the cards' curves to mark, one per time and curve; empty: none shown */
    changes?: readonly { t: number; curve: CurveName }[]
    /** opens the page's Data sources drawer */
    onsources: () => void
  } = $props()
  /** each curve's change-point mark: its own shape (never told apart by colour alone) and its name */
  const CP_MARK: Record<CurveName, { d: string; words: string }> = {
    fitted: { d: 'M1 1h8L5 7z', words: '▼ as fitted' },
    changed: { d: 'M5 0.5L9 4L5 7.5L1 4z', words: '◆ your change' },
    measured: { d: 'M1 1h8L5 7z', words: '▽ measured' },
  }
  /** the scrubber's marks in words: they are unnamed shapes without them */
  const tickWords = $derived.by(() => {
    const curves = CURVES.filter((c) => changes.some((m) => m.curve === c))
    return [
      measured.length ? `ticks: ${measured.length} measured time${measured.length === 1 ? '' : 's'}` : '',
      curves.length ? `change points (computed by the atlas, cpdust): ${curves.map((c) => CP_MARK[c].words).join(', ')}` : '',
    ].filter(Boolean).join(' · ')
  })
  /** what is shown of them: the change points' key alone (the ticks speak for themselves; their words are read) */
  const keyShown = $derived(CURVES.filter((c) => changes.some((m) => m.curve === c)).map((c) => CP_MARK[c].words).join('  '))
  /** the engine's state, short: the engine's name and the time, the whole in its title and to a reader */
  const statusShort = $derived(status.replace('simulated by the atlas (', '').replace(/\) · /, ' · ').replace(/\)$/, ''))

  let playing = $state(false)
  let loop = $state(false)
  let speed = $state(1)
  let frame = 0
  let root: HTMLElement | undefined = $state()

  const map = $derived(timeMap(t0, t1, log ? logUnit : null))
  const at = $derived(map.pos(t))
  const words = (v: number) => `${fmtNum(+v.toPrecision(4))} ${timeUnit ?? '(time unit not stated)'}`

  function play() {
    if (t >= t1) t = t0
    playing = true
    const step = player(() => ({ t, map, speed, loop }), performance.now())
    const tick = (now: number) => {
      const next = step(now)
      if (next) {
        t = next.t
        if (next.done) return pause()
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
  }
  function halt() {
    playing = false
    cancelAnimationFrame(frame)
  }
  function pause() {
    halt()
    oncommit(t)
  }
  const toggle = () => (playing ? pause() : play())
  function restart() {
    t = t0
    if (!playing) oncommit(t)
  }
  $effect(() => () => cancelAnimationFrame(frame))

  const STEPS: Record<string, 1 | -1> = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }
  function keys(e: KeyboardEvent) {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
    const target = e.target as Element
    const inside = !!root?.contains(target)
    // the page itself: the body, or main, which takes the focus on a new page and on a click beside any control
    if (!inside && target !== document.body && target !== document.documentElement && target.id !== 'main') return
    if (target.closest('select')) return
    if (e.key === ' ') {
      // a focused button takes its own Space (play's toggles)
      if (target.closest('button')) return
      e.preventDefault()
      if (!e.repeat) toggle()
    } else if (Object.hasOwn(STEPS, e.key)) {
      // without a measured time to step to, the scrubber's arrows stay its own (hence its step of 1 % then: with
      // step="any" Firefox's arrows go the whole way)
      if (!measured.length || (!inside && (e.key === 'ArrowUp' || e.key === 'ArrowDown'))) return
      e.preventDefault()
      const to = measuredStep(measured, t, STEPS[e.key])
      if (to === null) return
      halt()
      t = to
      oncommit(t)
    }
  }
</script>

<svelte:window onkeydown={keys} />

<!-- the box whose width picks the transport's rows (a container query: no script, no resize loop) -->
<div class="transport-box" style:--h-wide="{PANEL.transport}px" style:--h-narrow="{PANEL.transportNarrow}px">
<div class="transport" data-testid="transport" bind:this={root}>
  <button type="button" class="play primary" aria-label={playing ? 'Pause' : 'Play'} data-testid="play" onclick={toggle}>{playing ? '❚❚' : '▶'}</button>
  <button type="button" class="icon back ghost" aria-label="Back to the start" title="Back to the start" onclick={restart}>
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M5 5v14M19 5l-10 7 10 7z" /></svg>
  </button>
  <button type="button" class="icon loop ghost" aria-label="Loop" title="Loop: {loop ? 'on' : 'off'}" aria-pressed={loop} onclick={() => (loop = !loop)}>
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M17 2l4 4-4 4M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v1a4 4 0 0 1-4 4H3" /></svg>
  </button>
  <output class="time" data-testid="time" aria-live="off"><b>{fmtNum(+t.toPrecision(4))}</b> {timeUnit ?? '(time unit not stated)'}</output>
  <div class="scrub-col">
    <div class="scrubber">
      <div class="track" aria-hidden="true"><div class="done" style:width="{at * 100}%"></div></div>
      <div class="marks" aria-hidden="true">
        {#each measured as m (m)}<span class="mt" data-testid="measured-tick" style:left="{map.pos(m) * 100}%"></span>{/each}
        {#each changes as c (`${c.curve}:${c.t}`)}<svg class="cpm cpm-{c.curve}" data-testid="cp-tick" data-curve={c.curve} data-t={c.t} width="10" height="8" viewBox="0 0 10 8" style:left="{map.pos(c.t) * 100}%"><path d={CP_MARK[c.curve].d} /></svg>{/each}
        <span class="head" data-testid="scrub-head" style:left="{at * 100}%"></span>
      </div>
      <input class="scrub" type="range" min="0" max="1" step={measured.length ? 'any' : 0.01} value={at} aria-label="Time, {timeUnit ?? 'unit not stated'}{log && logUnit !== null ? ', log scale' : ''}" aria-valuetext={words(t)} aria-describedby={tickWords ? 'tick-words' : undefined} data-testid="scrubber"
        oninput={(e) => { halt(); t = map.time(Number(e.currentTarget.value)) }} onchange={() => oncommit(t)} />
    </div>
  </div>
  <!-- the marks are unnamed shapes without these words (the range takes every hover, so no tooltip could say it) -->
  {#if tickWords}<span class="tick-words" id="tick-words"><span class="visually-hidden" data-testid="tick-words">{tickWords}</span>{#if keyShown}<span class="key" aria-hidden="true" title={tickWords} data-testid="tick-key">{keyShown}</span>{/if}</span>{/if}
  <!-- in the row of controls where the transport is wide; a row of their own where it is narrow -->
  <div class="tools">
    <select class="speed" aria-label="Speed" title="Speed: at 1× the time course takes 8 s" bind:value={speed}>
      {#each SPEEDS as s (s)}<option value={s}>{s}×</option>{/each}
    </select>
    <div class="end">
      <span class="status" title={status}><span class="visually-hidden" data-testid="engine-status">{status}</span><span class="short" aria-hidden="true" data-testid="engine-short">{statusShort}</span></span>
      <button type="button" class="ghost sources" aria-haspopup="dialog" data-testid="data-sources-open" onclick={onsources}>Data sources</button>
    </div>
  </div>
</div>
</div>

<style>
  /* fixed rows (its height is PANEL's): the controls 34 px, the words one 13 px line; the layout by the transport's
     width alone, so no browser's metrics make it wrap */
  .transport-box { container-type: inline-size; }
  .transport {
    box-sizing: border-box; height: var(--h-wide); display: grid; align-items: center; gap: 4px 10px; padding: 8px 14px; border-top: 1px solid var(--atlas-border); background: var(--atlas-surface);
    grid-template-columns: 40px 36px 36px max-content minmax(220px, 1fr) auto auto auto; grid-template-rows: 34px 13px;
    grid-template-areas: 'play back loop time scrub speed seg end' '. . . . words words words words';
  }
  .play { grid-area: play; }
  .back { grid-area: back; }
  .loop { grid-area: loop; }
  .time { grid-area: time; }
  .tools { display: contents; }
  .speed { grid-area: speed; }
  .seg { grid-area: seg; }
  .end { grid-area: end; }

  .play { width: 40px; height: 34px; padding: 0; font-size: 0.95rem; }
  .icon { display: inline-flex; align-items: center; justify-content: center; width: 36px; height: 34px; padding: 0; color: var(--atlas-ink); }
  .icon svg { fill: none; stroke: currentColor; stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; }
  .loop[aria-pressed='true'] { background: var(--atlas-accent); color: var(--atlas-surface); }
  /* one line whatever the unit; the number's box holds its longest label (four figures of a small, negative or large
     time, "-0.0001234", "1.234e+4"), so the column keeps its width */
  .time { min-width: 84px; white-space: nowrap; font-size: var(--pkv-text-sm); color: var(--atlas-ink-2); font-variant-numeric: tabular-nums; }
  .time b { display: inline-block; min-width: 8ch; text-align: end; font-size: 1.2rem; color: var(--atlas-ink); }
  /* the marks share the range's own travel: the thumb's centre runs from half a thumb in, to half a thumb from the end */
  .scrub-col { grid-area: scrub; min-width: 0; }
  .scrubber { --thumb: 18px; position: relative; height: 30px; }
  .tick-words { grid-area: words; padding-left: calc(18px / 2); font-size: var(--pkv-text-xs); line-height: 13px; white-space: nowrap; color: var(--atlas-ink-2); }
  .tick-words > .key, .status > .short { display: inline-block; }
  .track { position: absolute; left: calc(var(--thumb) / 2); right: calc(var(--thumb) / 2); top: 12px; height: 6px; border-radius: 3px; background: var(--atlas-surface-2); border: 1px solid var(--atlas-border); box-sizing: border-box; overflow: hidden; }
  .done { height: 100%; background: var(--atlas-accent); }
  .marks { position: absolute; left: calc(var(--thumb) / 2); right: calc(var(--thumb) / 2); top: 0; bottom: 0; }
  .mt { position: absolute; top: 8px; width: 3px; height: 14px; border-radius: 2px; background: var(--atlas-ink-3); transform: translateX(-50%); }
  /* by curve, each in a height of its own so that two curves' marks never cover each other: as fitted a filled ▼ on
     top, your change a ◆ in the change colour between it and the track, measured an open ▽ under the track */
  .cpm { position: absolute; transform: translateX(-50%); overflow: visible; }
  .cpm-fitted { top: -4px; }
  .cpm-changed { top: 4px; }
  .cpm-measured { top: 23px; }
  .cpm path { stroke-width: 1.2; stroke-linejoin: round; }
  .cpm-fitted path { fill: var(--atlas-ink-2); stroke: var(--atlas-ink-2); }
  .cpm-changed path { fill: var(--atlas-change); stroke: var(--atlas-change); }
  .cpm-measured path { fill: var(--atlas-surface); stroke: var(--atlas-ink); }
  .head { position: absolute; top: 6px; width: var(--thumb); height: var(--thumb); box-sizing: border-box; border-radius: 50%; background: var(--atlas-surface); border: 3px solid var(--atlas-accent); transform: translateX(-50%); }
  /* the native range over the drawing, unseen but for its focus: it takes the pointer and the keys */
  .scrub { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; appearance: none; background: transparent; cursor: pointer; }
  .scrub::-webkit-slider-thumb { appearance: none; width: var(--thumb); height: var(--thumb); opacity: 0; }
  .scrub::-moz-range-thumb { width: var(--thumb); height: var(--thumb); border: 0; opacity: 0; }
  .scrub::-moz-range-track { background: transparent; }
  .speed { padding: 4px 2px; }
  .end { display: flex; align-items: center; justify-content: flex-end; gap: 10px; min-width: 0; }
  .status { max-width: 27em; font-size: var(--pkv-text-xs); line-height: 1.3; color: var(--atlas-ink-2); }
  .sources { white-space: nowrap; }
  /* narrower than PANEL.transportWide (a container query cannot read a variable; tests/unit/explore.test.ts keeps the
     two the same): the speed, the time axis, the state and the sources on a row of their own, the words across. Last,
     so it overrides the rules above of the same weight */
  @container (width < 1160px) {
    .transport {
      height: var(--h-narrow); grid-template-columns: 40px 36px 36px max-content minmax(0, 1fr); grid-template-rows: 34px 13px 32px;
      grid-template-areas: 'play back loop time scrub' 'words words words words words' 'tools tools tools tools tools';
    }
    .tools { grid-area: tools; display: flex; align-items: center; gap: 10px; min-width: 0; }
    .end { margin-left: auto; }
    .tick-words { padding-left: 0; }
  }
</style>
