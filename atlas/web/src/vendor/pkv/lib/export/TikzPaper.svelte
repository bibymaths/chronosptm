<!-- chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/export/TikzPaper.svelte; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md. -->
<!-- TikZ layout options of the export dialog: computed defaults, overrides and a live preview
     drawn from the computed layout. Empty fields mean "computed". -->
<script lang="ts">
  import { onDestroy, untrack } from 'svelte'
  import { renderOffscreen, type ExportTarget, type Rendered } from './render'
  import type { ExportSettings } from './settings'
  import { fontsFor, normalisePaper, parseSettingsComment, PAPER_DEFAULTS, resolveSettings, targetSize, TARGETS, type Target } from '../tikz/paper/settings'
  import type { BuiltModel } from '../tikz/paper/model'
  import type { Layout } from '../tikz/paper/layout'

  let { settings = $bindable(), target }: { settings: ExportSettings; target: (() => ExportTarget) | null } = $props()

  const p = $derived(settings.paper)
  const computed = $derived(fontsFor(normalisePaper(p)))
  let model = $state.raw<BuiltModel | null>(null)
  let svg = $state('')
  let info = $state<{ layout: Layout; problems: string[] } | null>(null)
  let status = $state('')
  let rendered: Rendered | null = null
  let renderedKey = ''
  let seq = 0

  function drop() {
    rendered?.destroy()
    rendered = null
    renderedKey = ''
    model = null
  }
  onDestroy(() => {
    seq++
    drop()
  })

  // render the panel once per width; later changes only recompute the layout
  $effect(() => {
    if (settings.tikzLayout !== 'paper' || !target) return
    const width = targetSize(normalisePaper(p)).widthMm
    const t = untrack(target)
    const key = `${t.id}:${width}`
    if (key === renderedKey) return
    untrack(() => load(t, width, key))
  })

  async function load(t: ExportTarget, width: number, key: string) {
    const mine = ++seq
    drop()
    renderedKey = key
    status = 'Preparing the preview…'
    try {
      const s = { ...$state.snapshot(settings), widthMm: width, heightMm: null }
      const r = await renderOffscreen(t, s)
      if (mine !== seq) return r.destroy()
      rendered = r
      const { paperModel } = await import('../tikz/zip')
      model = paperModel(t, r, s)
      status = ''
    } catch (e) {
      if (mine === seq) status = (e as Error).message
    }
  }

  $effect(() => {
    const m = model
    const paper = normalisePaper($state.snapshot(p) as typeof p)
    const title = settings.title
    if (!m || !target) return
    const preset = untrack(target).tikz
    void (async () => {
      try {
        const [{ layoutFigure, checkLayout }, { previewSvg }] = await Promise.all([import('../tikz/paper/layout'), import('../tikz/paper/preview')])
        const s = resolveSettings(paper, preset)
        const layout = layoutFigure(m, s, { title })
        svg = previewSvg(m, layout, s)
        info = { layout, problems: checkLayout(layout).map((q) => q.detail) }
        status = ''
      } catch (e) {
        svg = ''
        info = null
        status = (e as Error).message
      }
    })()
  })

  const num = (v: string) => (v === '' ? null : Number(v))
  function set<K extends keyof typeof PAPER_DEFAULTS>(k: K, v: (typeof PAPER_DEFAULTS)[K]) {
    settings.paper = { ...settings.paper, [k]: v }
  }
  let pasted = $state('')
  function apply(text: string, from = 'The pasted text') {
    const found = parseSettingsComment(text)
    if (found) {
      settings.paper = found
      status = ''
      pasted = ''
    } else status = `${from} has no saved TikZ settings`
  }
  async function loadFrom(files: FileList | null) {
    const f = files?.[0]
    if (!f) return
    apply(await f.text(), f.name)
  }
</script>

<fieldset>
  <legend>TikZ layout</legend>
  <div class="row">
    <label class="radio"><input type="radio" name="tikz-layout" checked={settings.tikzLayout !== 'paper'} onchange={() => (settings.tikzLayout = 'screen')} data-testid="tikz-screen" /> As on screen</label>
    <label class="radio"><input type="radio" name="tikz-layout" checked={settings.tikzLayout === 'paper'} onchange={() => (settings.tikzLayout = 'paper')} data-testid="tikz-paper" /> Paper target</label>
  </div>
  {#if settings.tikzLayout === 'paper'}
    <div class="row">
      <label>Target <select value={p.target} onchange={(e) => set('target', e.currentTarget.value as Target)} data-testid="tikz-target">{#each Object.entries(TARGETS) as [k, t]}<option value={k}>{t.label}</option>{/each}</select></label>
      {#if p.target === 'custom'}
        <label>Width (mm) <input type="number" min="40" max="600" value={p.widthMm ?? ''} placeholder={String(TARGETS.custom.widthMm)} oninput={(e) => set('widthMm', num(e.currentTarget.value))} /></label>
        <label>Max height (mm) <input type="number" min="30" max="600" value={p.heightMm ?? ''} placeholder={String(TARGETS.custom.maxHeightMm)} oninput={(e) => set('heightMm', num(e.currentTarget.value))} /></label>
      {/if}
      <label>Base size <select value={p.baseFont} onchange={(e) => set('baseFont', +e.currentTarget.value as 8 | 9 | 10 | 11)} data-testid="tikz-base">{#each [8, 9, 10, 11] as v}<option value={v}>{v} pt</option>{/each}</select></label>
      <label>Orientation <select value={p.orientation} onchange={(e) => set('orientation', e.currentTarget.value as typeof p.orientation)}><option value="auto">auto{info ? ` (${info.layout.orientation})` : ''}</option><option value="portrait">portrait</option><option value="landscape">landscape</option></select></label>
    </div>
    <div class="row">
      {#each [['titlePt', 'Title pt', computed.title], ['labelPt', 'Axis label pt', computed.label], ['tickPt', 'Tick pt', computed.tick], ['legendPt', 'Legend pt', computed.legend]] as const as [k, l, v]}
        <label>{l} <input type="number" min="6" max="24" step="0.5" value={p[k] ?? ''} placeholder={String(v)} oninput={(e) => set(k, num(e.currentTarget.value))} /></label>
      {/each}
    </div>
    <div class="row">
      <label>Legend <select value={p.legend} onchange={(e) => set('legend', e.currentTarget.value as typeof p.legend)} data-testid="tikz-legend">{#each ['auto', 'top', 'bottom', 'right', 'inside', 'none'] as v}<option value={v}>{v}</option>{/each}</select></label>
      <label>Legend columns <input type="number" min="1" max="8" value={p.legendColumns ?? ''} placeholder="auto" oninput={(e) => set('legendColumns', num(e.currentTarget.value))} /></label>
      <label>Grid columns <input type="number" min="1" max="6" value={p.columns ?? ''} placeholder={info ? String(info.layout.columns) : 'auto'} oninput={(e) => set('columns', num(e.currentTarget.value))} /></label>
    </div>
    <div class="row">
      <label>x ticks <input type="number" min="2" max="20" value={p.xTicks ?? ''} placeholder="auto" oninput={(e) => set('xTicks', num(e.currentTarget.value))} /></label>
      <label>y ticks <input type="number" min="2" max="20" value={p.yTicks ?? ''} placeholder="auto" oninput={(e) => set('yTicks', num(e.currentTarget.value))} /></label>
      <label>x label rotation <select value={p.rotate == null ? '' : String(p.rotate)} onchange={(e) => set('rotate', e.currentTarget.value === '' ? null : (+e.currentTarget.value as 0 | 45 | 90))}><option value="">auto</option><option value="0">0°</option><option value="45">45°</option><option value="90">90°</option></select></label>
      <label>Colour map <select value={p.colormap} onchange={(e) => set('colormap', e.currentTarget.value as typeof p.colormap)}><option value="auto">auto</option><option value="viridis">viridis</option><option value="cividis">cividis</option><option value="greys">greys</option><option value="diverging">diverging</option><option value="screen">as on screen</option></select></label>
    </div>
    <div class="row">
      <label>Colour bar <select value={p.colorbar} onchange={(e) => set('colorbar', e.currentTarget.value as typeof p.colorbar)} data-testid="tikz-colorbar"><option value="auto">auto</option><option value="right">right</option><option value="bottom">below</option></select></label>
      <label>Cell labels <select value={p.cellLabels} onchange={(e) => set('cellLabels', e.currentTarget.value as typeof p.cellLabels)} data-testid="tikz-cell-labels"><option value="auto">when they fit</option><option value="never">never</option></select></label>
    </div>
    <div class="row">
      <label>Reproduce an export <input type="text" placeholder="paste the .tex settings line" bind:value={pasted} data-testid="tikz-paste" /></label>
      <button type="button" onclick={() => apply(pasted)} disabled={!pasted.trim()} data-testid="tikz-apply">Apply</button>
      <button type="button" onclick={() => (settings.paper = { ...PAPER_DEFAULTS, target: p.target })} data-testid="tikz-reset">Reset to computed defaults</button>
      <label>Load settings from an exported .tex <input type="file" accept=".tex" onchange={(e) => loadFrom(e.currentTarget.files)} /></label>
    </div>
    {#if target}
      {#if svg}
        <!-- shown as an image: labels come from the bundle, so the SVG is never injected as markup -->
        <div class="preview" data-testid="tikz-preview" data-width-mm={info?.layout.pageWidth}><img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`} alt="Layout preview" /></div>
        {#if info}<p class="hint">Preview of the computed layout ({info.layout.pageWidth.toFixed(0)} × {info.layout.pageHeight.toFixed(0)} mm; fonts {Object.values(info.layout.fonts).join('/')} pt). It is drawn by the browser, so fonts and marks differ slightly from the TeX result.</p>{/if}
        {#if info?.problems.length}<p class="err" role="alert" data-testid="tikz-problems">With these settings: {info.problems.slice(0, 3).join('; ')}{info.problems.length > 3 ? `; and ${info.problems.length - 3} more` : ''}.</p>{/if}
      {/if}
    {:else}
      <p class="hint">The preview is shown when one panel is exported; each panel keeps its own preset.</p>
    {/if}
    {#if status}<p class="hint" role="status">{status}</p>{/if}
  {/if}
</fieldset>

<style>
  fieldset { border: 1px solid var(--pkv-border); border-radius: 8px; margin: 0 0 10px; padding: 8px 12px; }
  legend { font-size: var(--pkv-text-sm); font-weight: 600; padding: 0 4px; }
  .row { display: flex; flex-wrap: wrap; gap: 10px 16px; align-items: center; font-size: var(--pkv-text-sm); margin-bottom: 6px; }
  .row label { display: inline-flex; gap: 6px; align-items: center; }
  input[type='number'] { width: 5em; }
  .preview { background: #fff; border: 1px solid var(--pkv-border); border-radius: 6px; padding: 6px; max-height: 360px; overflow: auto; display: flex; justify-content: center; }
  .preview img { max-width: 100%; height: auto; object-fit: contain; }
  .hint { font-size: var(--pkv-text-xs); color: var(--pkv-ink-2); margin: 6px 0 0; }
  .err { color: var(--pkv-bad-ink); background: var(--pkv-bad-bg); padding: 6px 10px; border-radius: 6px; font-size: var(--pkv-text-sm); }
</style>
