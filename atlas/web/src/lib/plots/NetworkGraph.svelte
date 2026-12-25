<script lang="ts">
  // A network neighbourhood drawn as SVG on the CPU: the centre, its 1-hop neighbours on the inner ring, 2-hop on the
  // outer ring (angles in id order). Edge types differ by dash pattern and arrowhead, named in the legend; each node
  // is a link to its page.
  import type { PanelReport } from '../../vendor/pkv/lib/panels/types'
  import type { Edge, NetNode } from '../data/types'
  import { okabeIto } from '../../vendor/pkv/lib/ui/palette'

  let { center, nodes, edges, hops, hrefOf, report }: { center: string; nodes: (NetNode & { hop: number })[]; edges: Edge[]; hops: number; hrefOf: (n: NetNode) => string; report: PanelReport } = $props()
  const W = 720
  const H = $derived(hops === 2 ? 620 : 420)
  const cx = W / 2
  const cy = $derived(H / 2)
  const R = [0, 150, 270]
  const pos = $derived.by(() => {
    const m = new Map<string, { x: number; y: number }>()
    for (const h of [0, 1, 2]) {
      const ring = nodes.filter((n) => n.hop === h).sort((a, b) => a.id.localeCompare(b.id))
      ring.forEach((n, i) => {
        const a = (2 * Math.PI * i) / Math.max(1, ring.length) - Math.PI / 2 + (h === 2 ? Math.PI / Math.max(1, ring.length) : 0)
        m.set(n.id, h === 0 ? { x: cx, y: cy } : { x: cx + R[h] * Math.cos(a), y: cy + R[h] * Math.sin(a) })
      })
    }
    return m
  })
  const types = $derived([...new Set(edges.map((e) => e.edge_type ?? 'edge type not stated'))].sort())
  const DASH: Record<number, string> = { 0: '', 1: '6 4', 2: '2 3', 3: '10 3 2 3' }
  const style = (t: string | null) => {
    const i = types.indexOf(t ?? 'edge type not stated')
    return { stroke: okabeIto[(i + 1) % okabeIto.length], dash: DASH[i % 4] }
  }
  const directed = (t: string | null) => !!t && t.includes('->') && !t.includes('<->')
  const label = (n: NetNode) => n.gene ?? n.id
  const sub = (n: NetNode) => (n.residue && n.position !== null ? `${n.residue}${n.position}` : '')
  $effect(() => {
    report.rows = edges.map((e) => ({ kind: 'network edge (ptmweave)', ...e }))
  })
</script>

<svg viewBox={`0 0 ${W} ${H + 24 * types.length + 10}`} width="100%" role="group" aria-label={`Network neighbourhood of ${center}, ${hops} hop${hops === 1 ? '' : 's'}: ${nodes.length} nodes, ${edges.length} edges`} style="max-width: 900px; font-family: var(--pkv-font)">
  <defs>
    {#each types as t, i (t)}
      <marker id={`arr-${i}`} viewBox="0 0 10 10" refX="22" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill={style(t).stroke} /></marker>
    {/each}
  </defs>
  {#each edges as e, i (i)}
    {@const a = pos.get(e.source_id)}
    {@const b = pos.get(e.target_id)}
    {#if a && b}
      <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={style(e.edge_type).stroke} stroke-width="2" stroke-dasharray={style(e.edge_type).dash} marker-end={directed(e.edge_type) ? `url(#arr-${types.indexOf(e.edge_type ?? 'edge type not stated')})` : undefined}>
        <title>{e.source_id} {e.edge_type} {e.target_id}; sign {e.sign ?? 'null'}; score {e.score ?? 'null'}; {e.evidence_class ?? ''}; {e.source_db ?? ''} {e.db_version ?? ''}; {e.reference ?? 'no reference'}; licence {e.licence ?? 'not stated'}</title>
      </line>
    {/if}
  {/each}
  {#each nodes as n (n.id)}
    {@const p = pos.get(n.id)!}
    <a href={hrefOf(n)} aria-label={`${label(n)} ${sub(n)} (${n.kind ?? 'node'}, ${n.hop} hop${n.hop === 1 ? '' : 's'})`}>
      <circle cx={p.x} cy={p.y} r={n.hop === 0 ? 14 : 10} fill={n.kind === 'site' ? 'var(--pkv-surface)' : 'var(--pkv-accent-soft)'} stroke="var(--pkv-ink)" stroke-width={n.hop === 0 ? 3 : 1.5} />
      {#if n.kind === 'site'}<circle cx={p.x} cy={p.y} r="3" fill="var(--pkv-ink)" />{/if}
      <text x={p.x} y={p.y + (n.hop === 0 ? 30 : 24)} text-anchor="middle" font-size="12" fill="var(--pkv-ink)">{label(n)}{sub(n) ? ` ${sub(n)}` : ''}</text>
    </a>
  {/each}
  {#each types as t, i (t)}
    <g transform={`translate(16, ${H + 8 + 24 * i})`}>
      <line x1="0" y1="8" x2="40" y2="8" stroke={style(t).stroke} stroke-width="2" stroke-dasharray={style(t).dash} marker-end={directed(t) ? `url(#arr-${i})` : undefined} />
      <text x="52" y="12" font-size="12" fill="var(--pkv-ink)">{t}{directed(t) ? ' (directed)' : ' (undirected)'}</text>
    </g>
  {/each}
</svg>
