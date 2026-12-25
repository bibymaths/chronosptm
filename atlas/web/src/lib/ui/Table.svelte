<script lang="ts" module>
  export interface Col {
    key: string
    label: string
    num?: boolean
    digits?: number
    /** a link for the cell, or null for none */
    href?: (row: Record<string, any>) => string | null
    fmt?: (v: any, row: Record<string, any>) => string
    mono?: boolean
  }
</script>

<script lang="ts">
  // A table of rows as stored or as computed (its card says which kind). A null is shown as the word "null",
  // never as 0 or a blank.
  import type { PanelReport } from '../../vendor/pkv/lib/panels/types'
  import { fmtNum } from '../plots/segments'

  let { rows, cols, caption, report, max = 500 }: { rows: Record<string, any>[]; cols: Col[]; caption: string; report?: PanelReport; max?: number } = $props()
  $effect(() => {
    if (report) report.rows = rows.map((r) => Object.fromEntries(cols.map((c) => [c.key, r[c.key] ?? null])))
  })
  const shown = $derived(rows.slice(0, max))
  const cell = (c: Col, r: Record<string, any>) => {
    const v = r[c.key]
    if (v === null || v === undefined || (typeof v === 'number' && Number.isNaN(v))) return null
    if (c.fmt) return c.fmt(v, r)
    if (typeof v === 'number') return c.num || c.digits ? fmtNum(v, c.digits ?? 6) : String(v)
    if (typeof v === 'boolean') return v ? 'true' : 'false'
    if (Array.isArray(v)) return v.join(', ')
    if (typeof v === 'object') return JSON.stringify(v)
    return String(v)
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex (a scrollable region must take keyboard focus: axe scrollable-region-focusable) -->
<div class="scroll" role="region" aria-label={caption} tabindex="0">
  <table class="data">
    <caption class="sr">{caption}</caption>
    <thead><tr>{#each cols as c (c.key)}<th scope="col" class:nowrap={c.key === 'kind'}>{c.label}</th>{/each}</tr></thead>
    <tbody>
      {#each shown as r, i (i)}
        <tr>
          {#each cols as c (c.key)}
            {@const v = cell(c, r)}
            {@const h = c.href ? c.href(r) : null}
            <td class:num={c.num} class:null={v === null} class:sha={c.mono} class:nowrap={c.key === 'kind'}>{#if v === null}null{:else if h}<a href={h}>{v}</a>{:else}{v}{/if}</td>
          {/each}
        </tr>
      {:else}
        <tr><td colspan={cols.length} class="muted">No rows.</td></tr>
      {/each}
    </tbody>
  </table>
</div>
{#if rows.length > max}<p class="muted">Showing {max} of {rows.length} rows; the panel menu’s CSV export holds them all.</p>{/if}

<style>
  .nowrap { white-space: nowrap; }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
</style>
