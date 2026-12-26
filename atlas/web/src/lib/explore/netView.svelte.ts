// What NetCascade.svelte and NetSbgn.svelte share: the drawing's size, its nodes and edges, the frame written at every
// t (netFrame.ts), and the hover and pick of a node or an edge with the data of its card. Made once in a renderer's
// script, from a getter of its props (read live, so every derived value follows the props).
import type { Box, Edge, Node } from './graph'
import { applyFrame, cardStyle, drawnEdges, drawnNodes, frameAttrs, nodeCard, PAD, type Area, type NetProps, type NetStyle, type NodeCard } from './netFrame'

type Hover = { node: number } | { edge: number; x: number; y: number }

export class NetView {
  readonly #props: () => NetProps
  readonly style: NetStyle
  /** the prefix of the renderer's element ids */
  readonly p: string
  readonly cardId: string
  svg: SVGSVGElement | undefined = $state()
  /** the element the cards are placed in (the drawing's box) */
  stage: HTMLDivElement | undefined = $state()
  hover: Hover | null = $state(null)

  /** the drawing: the layout with a margin of PAD for the halo and the ▲ or ▼ of a node on its edge */
  readonly W: number
  readonly H: number
  readonly nodes: ReturnType<typeof drawnNodes>
  readonly edges: ReturnType<typeof drawnEdges>
  readonly byKey: Map<string, Node>
  readonly hoveredNode: number | null
  readonly hoveredEdge: number | null
  /** the hovered (or focused) node's card at t, and where it goes */
  readonly nodeHover: { card: NodeCard; place: string } | null
  /** the hovered edge, its ends and evidence, and where its card goes (at the pointer) */
  readonly edgeHover: { edge: Edge; from: Node | undefined; to: Node | undefined; rows: ReturnType<NetProps['evidence']>; place: string } | null

  /** where a card goes: beside its area (in the drawing), placed in the window (the card is position: fixed), so the
   *  band's scrolling body, as short as 160 px, never cuts it; never taller than the window has room for on that side
   *  (cardStyle), and where its rows need more, it shows those that fit and says how many more */
  #place(a: Area): string {
    const r = this.stage?.getBoundingClientRect()
    const doc = typeof document === 'undefined' ? null : document.documentElement
    return cardStyle({ ...a, x: a.x + (r?.left ?? 0), y: a.y + (r?.top ?? 0) }, doc?.clientWidth ?? this.W, doc?.clientHeight ?? this.H)
  }

  /** the renderer's props, as they are now */
  get props(): NetProps {
    return this.#props()
  }

  constructor(props: () => NetProps, style: NetStyle, uid: string) {
    this.#props = props
    this.style = style
    this.p = `net-${uid}`
    this.cardId = `${this.p}-card`
    this.W = $derived(this.props.layout.width + 2 * PAD)
    this.H = $derived(this.props.layout.height + 2 * PAD)
    this.nodes = $derived(drawnNodes(this.props.graph, this.props.layout))
    this.edges = $derived(drawnEdges(this.props.graph, this.props.layout))
    this.byKey = $derived(new Map(this.props.graph.nodes.map((n) => [n.key, n])))
    this.hoveredNode = $derived(this.hover && 'node' in this.hover ? this.hover.node : null)
    this.hoveredEdge = $derived(this.hover && 'edge' in this.hover ? this.hover.edge : null)
    this.nodeHover = $derived.by(() => {
      if (this.hoveredNode === null) return null
      const { graph, layout, fitted, changed, t, tolerance, timeUnit, measuredAt, scaled } = this.props
      const n = graph.nodes[this.hoveredNode], box: Box | undefined = n && layout.nodes.get(n.key)
      if (!box) return null
      return {
        card: nodeCard(n, fitted, changed, t, { tolerance, timeUnit, measuredAt, scaled }),
        place: this.#place({ ...box, x: box.x + PAD, y: box.y + PAD }),
      }
    })
    this.edgeHover = $derived.by(() => {
      const h = this.hover
      if (!h || !('edge' in h)) return null
      const edge = this.edges[h.edge]?.edge
      if (!edge) return null
      return { edge, from: this.byKey.get(edge.from), to: this.byKey.get(edge.to), rows: this.props.evidence(edge), place: this.#place({ x: h.x, y: h.y, w: 0, h: 0 }) }
    })
    // every t: attributes only, in place
    $effect(() => {
      const { layout, fitted, changed, t, graph, tolerance, dim, scaled } = this.props
      const frame = frameAttrs(layout, fitted, changed, t, { graph, prefix: this.p, style: this.style, tolerance, dim, scaled })
      if (this.svg) applyFrame(this.svg, frame)
    })
  }

  enter = (i: number) => {
    this.hover = { node: i }
    this.props.onhover?.({ node: this.props.graph.nodes[i].key })
  }

  leave = () => {
    if (this.hover === null) return
    this.hover = null
    this.props.onhover?.(null)
  }

  /** over the edge layer: the edge under the pointer, its card placed where the pointer came onto it */
  edgeMove = (e: PointerEvent) => {
    const at = (e.target as Element).getAttribute('data-edge')
    if (at === null || !this.stage || this.hoveredEdge === +at) return
    const r = this.stage.getBoundingClientRect()
    this.hover = { edge: +at, x: e.clientX - r.left, y: e.clientY - r.top }
    const edge = this.edges[+at]?.edge
    if (edge) this.props.onhover?.({ edge })
  }

  pick = (key: string) => this.props.onpick?.(key)

  pickKey = (e: KeyboardEvent, key: string) => {
    if (e.key !== 'Enter' && e.key !== ' ') return
    e.preventDefault()
    this.pick(key)
  }
}
