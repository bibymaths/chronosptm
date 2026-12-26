<script lang="ts">
  // A splitter between two panels: drag it, or focus it and use the arrow keys (one step), Home (the least) and End
  // (the most); a double click restores the default. `value` is the size of the panel it resizes, in px, within
  // min..max. `invert`: the panel is after the splitter (left of the knobs, above the curves are not), so moving the
  // splitter towards the start grows it. A role="separator" with its value, so a screen reader says the size.
  import { PANEL } from './panels'

  let {
    orientation,
    value = $bindable(),
    min,
    max,
    initial,
    label,
    invert = false,
    step = PANEL.step,
    testid,
    controls,
    oncommit,
  }: {
    /** 'horizontal': a bar between panels above and below (it moves up and down); 'vertical': between left and right */
    orientation: 'horizontal' | 'vertical'
    value: number
    min: number
    max: number
    /** the size a double click restores */
    initial: number
    label: string
    invert?: boolean
    step?: number
    testid?: string
    /** the id of the panel it resizes */
    controls?: string
    /** after a drag, a key or a double click: the size to keep */
    oncommit?: (v: number) => void
  } = $props()

  const clamp = (v: number) => Math.round(Math.min(Math.max(v, min), Math.max(min, max)))
  let drag: { at: number; from: number; id: number } | null = null
  const pos = (e: PointerEvent) => (orientation === 'horizontal' ? e.clientY : e.clientX)

  function down(e: PointerEvent) {
    if (e.button !== 0) return
    e.preventDefault()
    ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
    drag = { at: pos(e), from: value, id: e.pointerId }
  }
  function move(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.id) return
    const d = pos(e) - drag.at
    value = clamp(drag.from + (invert ? -d : d))
  }
  function up(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.id) return
    drag = null
    oncommit?.(value)
  }
  function key(e: KeyboardEvent) {
    const more = orientation === 'horizontal' ? (invert ? 'ArrowUp' : 'ArrowDown') : invert ? 'ArrowLeft' : 'ArrowRight'
    const less = orientation === 'horizontal' ? (invert ? 'ArrowDown' : 'ArrowUp') : invert ? 'ArrowRight' : 'ArrowLeft'
    let v: number
    if (e.key === more) v = value + step
    else if (e.key === less) v = value - step
    else if (e.key === 'Home') v = min
    else if (e.key === 'End') v = max
    else return
    e.preventDefault()
    value = clamp(v)
    oncommit?.(value)
  }
  function reset() {
    value = clamp(initial)
    oncommit?.(value)
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions (a focusable separator is interactive: WAI-ARIA window splitter) -->
<div
  class="splitter {orientation}"
  role="separator"
  tabindex="0"
  aria-orientation={orientation}
  aria-label={label}
  aria-valuenow={value}
  aria-valuemin={min}
  aria-valuemax={Math.max(min, max)}
  aria-controls={controls}
  title="{label}: drag, or use the arrow keys; a double click restores {initial} px"
  data-testid={testid}
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={up}
  onkeydown={key}
  ondblclick={reset}
></div>

<style>
  .splitter { position: relative; flex: none; background: var(--atlas-border); touch-action: none; z-index: 4; }
  .splitter.horizontal { height: 6px; cursor: row-resize; }
  .splitter.vertical { width: 6px; cursor: col-resize; }
  .splitter::after { content: ''; position: absolute; inset: 0; margin: auto; border-radius: 2px; background: var(--atlas-border-strong); }
  .splitter.horizontal::after { width: 36px; height: 2px; }
  .splitter.vertical::after { height: 36px; width: 2px; }
  .splitter:hover, .splitter:focus-visible { background: var(--atlas-accent-soft); }
  .splitter:hover::after, .splitter:focus-visible::after { background: var(--atlas-accent); }
  .splitter:focus-visible { outline: 2px solid var(--pkv-focus); outline-offset: -1px; }
</style>
