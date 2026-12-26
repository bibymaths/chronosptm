// chronosptm atlas: copied from livegraph 1.0.0, zip supplied by the user on 2026-12-25, sha256 c619132138e3a9ade9527c8f3a037753169977d37338a3fe0e2a4ff1897cdd51, livegraph/viewer/viewer.js; MIT, Copyright (c) 2026 Aditya Mishra; patched, see CHANGES.md. See COPIED.md.
/* livegraph viewer: a 3D force-directed network that keeps moving and follows data over time.
 *
 *   const view = LiveGraph.mount(element, graph, {theme: "midnight", mode: "flow"});
 *   view.update({t: 12.5, values: {ERK: 0.7}});          // stream a new frame
 *   view.update({add: {nodes: [...], links: [...]}});    // grow the network while it runs
 *
 * No dependencies. The graph format is described in docs/SCHEMA.md. Nothing here knows
 * what the nodes mean: names, groups, colours, shapes and units all come from the graph.
 */
(function (global) {
"use strict";

const SHAPES = ["circle", "diamond", "square", "triangle", "hexagon", "pill", "ring", "star", "pentagon", "plus", "wedge"];
const THEMES = ["midnight", "graphite", "daylight"];
const TAU = Math.PI * 2;
const MAX_FRAMES = 2000;      // history kept while streaming
const MAX_PARTICLES = 12000;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
const isNum = (v) => typeof v === "number" && isFinite(v);
function fmt(v) {
  if (!isNum(v)) return "no value";
  const a = Math.abs(v);
  if (a !== 0 && (a < 1e-3 || a >= 1e6)) return v.toExponential(2);
  return String(+v.toPrecision(a >= 1000 ? 6 : 3));
}

/* Any CSS colour -> #rrggbb, because the glow sprites append a two-digit alpha. */
const probe = document.createElement("canvas").getContext("2d");
function hex6(c) {
  if (/^#[0-9a-f]{6}$/i.test(c)) return c;
  probe.fillStyle = "#888888"; probe.fillStyle = c || "#888888";
  if (/^#[0-9a-f]{6}$/i.test(probe.fillStyle)) return probe.fillStyle;
  const m = /rgba?\((\d+), (\d+), (\d+)/.exec(probe.fillStyle);
  return m ? "#" + m.slice(1, 4).map((x) => (+x).toString(16).padStart(2, "0")).join("") : "#888888";
}
function hslHex(h, s, l) {
  const f = (n) => { const k = (n + h / 30) % 12; return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, "0"); };
  return "#" + f(0) + f(8) + f(4);
}

function shapePath(ctx, shape, x, y, r) {
  const poly = (k, rot, inner) => {
    for (let q = 0; q < k; q++) {
      const a = rot + (q * TAU) / k, rr = inner && q % 2 ? r * inner : r * 1.2;
      q ? ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr) : ctx.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    ctx.closePath();
  };
  ctx.beginPath();
  switch (shape) {
    case "diamond": poly(4, 0); break;
    case "square": ctx.rect(x - r, y - r, r * 2, r * 2); break;
    case "triangle": ctx.moveTo(x, y - r * 1.3); ctx.lineTo(x + r * 1.2, y + r * 0.9); ctx.lineTo(x - r * 1.2, y + r * 0.9); ctx.closePath(); break;
    case "wedge": ctx.moveTo(x, y + r * 1.3); ctx.lineTo(x + r * 1.2, y - r * 0.9); ctx.lineTo(x - r * 1.2, y - r * 0.9); ctx.closePath(); break;
    case "hexagon": poly(6, 0); break;
    case "pentagon": poly(5, -Math.PI / 2); break;
    case "star": poly(10, -Math.PI / 2, 0.55); break;
    case "pill": if (ctx.roundRect) ctx.roundRect(x - r * 1.5, y - r * 0.75, r * 3, r * 1.5, r * 0.75); else ctx.rect(x - r * 1.5, y - r * 0.75, r * 3, r * 1.5); break;
    case "ring": ctx.arc(x, y, r * 1.15, 0, TAU); ctx.moveTo(x + r * 0.5, y); ctx.arc(x, y, r * 0.5, 0, TAU, true); break;
    case "plus": {
      const a = r * 1.2, b = r * 0.45;
      [[-b, -a], [b, -a], [b, -b], [a, -b], [a, b], [b, b], [b, a], [-b, a], [-b, b], [-a, b], [-a, -b], [-b, -b]].forEach(([dx, dy], i) => (i ? ctx.lineTo(x + dx, y + dy) : ctx.moveTo(x + dx, y + dy)));
      ctx.closePath(); break;
    }
    default: ctx.arc(x, y, r, 0, TAU);
  }
}

const ICON = {play: '<svg viewBox="0 0 14 14"><path d="M3 1l10 6-10 6z"/></svg>', pause: '<svg viewBox="0 0 14 14"><path d="M2 1h3.5v12H2zM8.5 1H12v12H8.5z"/></svg>'};
const FRAME_HTML = `
  <canvas class="lg-cv" tabindex="0" role="img"></canvas>
  <div class="lg-left lg-glass"><div><h2 class="lg-title"></h2><div class="lg-sub"></div></div>
    <div class="lg-groups"></div><div class="lg-key"></div>
    <div class="lg-opts">
      <div class="lg-row"><span>Node labels</span><span class="lg-seg" role="radiogroup" aria-label="Node labels" data-seg="labels">
        <button type="button" role="radio" data-v="tap">On tap</button><button type="button" role="radio" data-v="all">All</button><button type="button" role="radio" data-v="off">Off</button></span></div>
      <div class="lg-row"><span>Theme</span><span class="lg-seg" role="radiogroup" aria-label="Theme" data-seg="theme">
        <button type="button" role="radio" data-v="midnight">Dark</button><button type="button" role="radio" data-v="graphite">Grey</button><button type="button" role="radio" data-v="daylight">Light</button></span></div>
    </div><div class="lg-note"></div></div>
  <div class="lg-tools lg-glass" role="toolbar" aria-label="View">
    <input type="search" placeholder="Find a node" aria-label="Find a node">
    <span class="lg-seg" role="radiogroup" aria-label="Animation" data-seg="mode">
      <button type="button" role="radio" data-v="orbit" title="Drifting groups with sparks along the links">Orbit</button>
      <button type="button" role="radio" data-v="flow" title="Currents along the links, soft clouds and a heartbeat that follows activity">Flow</button></span>
    <button type="button" class="lg-zoom" data-act="in" aria-label="Zoom in">+</button><button type="button" class="lg-zoom" data-act="out" aria-label="Zoom out">−</button>
    <button type="button" data-act="spin" aria-label="Rotate by itself" title="Rotate by itself">⟳</button>
    <button type="button" data-act="reset" title="Reset the view">Reset</button>
    <button type="button" data-act="legend" aria-label="Legend" title="Show or hide the legend">☰</button>
    <button type="button" data-act="fs" aria-label="Full screen" title="Full screen">⛶</button></div>
  <div class="lg-pulse lg-glass" hidden><canvas aria-hidden="true"></canvas><div><b></b><small></small></div></div>
  <div class="lg-card lg-glass" hidden></div>
  <div class="lg-event lg-glass off" role="status"></div>
  <div class="lg-time lg-glass" hidden>
    <button type="button" class="play" aria-label="Play"></button>
    <div class="lg-track"><input type="range" min="0" max="1000" step="1" value="0" aria-label="Time"></div>
    <span class="lg-clock"></span>
    <span><select aria-label="Playback speed"><option value="0.25">0.25×</option><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option><option value="4">4×</option></select>
    <button type="button" class="live" hidden>Go live</button></span></div>
  <div class="lg-tip" hidden></div>`;

function mount(el, graph, opts = {}) {
  if (!el) throw new Error("LiveGraph.mount: no element to draw into");
  const root = document.createElement("div");
  root.className = "lg"; root.innerHTML = FRAME_HTML; el.appendChild(root);
  const $ = (s) => root.querySelector(s);
  const cv = $(".lg-cv"), ctx = cv.getContext("2d"), card = $(".lg-card"), tip = $(".lg-tip"), pulseBox = $(".lg-pulse");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches, coarse = matchMedia("(pointer: coarse)").matches;
  const off = new AbortController();
  const on = (t, ev, fn, o) => t.addEventListener(ev, fn, {signal: off.signal, ...o});

  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  function basis() {   // two perpendicular unit vectors: a random orbital plane
    let ux = rnd() - 0.5, uy = rnd() - 0.5, uz = rnd() - 0.5; const ul = Math.hypot(ux, uy, uz) || 1; ux /= ul; uy /= ul; uz /= ul;
    let vx = rnd() - 0.5, vy = rnd() - 0.5, vz = rnd() - 0.5; const dot = vx * ux + vy * uy + vz * uz;
    vx -= dot * ux; vy -= dot * uy; vz -= dot * uz; const vl = Math.hypot(vx, vy, vz) || 1;
    return [ux, uy, uz, vx / vl, vy / vl, vz / vl];
  }

  /* ---------------- model ---------------- */
  let meta = {}, kinds = {}, G = [], N = [], L = [], core = null, T = [], EV = [];
  const byId = new Map(), linkById = new Map(), gById = new Map();
  let adj = new Map(), RFIT = 400, RFIT_ALL = 400, RADIUS = 300, globalMax = 0, live = false;
  let tplay = 0, playing = !reduce, speed = 1, follow = true;
  const roleOf = (kind) => (kinds[kind] && kinds[kind].role) || "node";
  const linkKey = (l) => l.id ?? `${l.source}->${l.target}`;

  function makeGroup(d) {
    const g = {id: String(d.id), label: d.label ?? String(d.id), color: d.color, shape: d.shape, order: d.order, act: 0, dust: [], x: 0, y: 0, z: 0, ax: 0, ay: 0, az: 0, max: 0};
    g.head = {id: null, label: g.label, kind: "group", role: "head", g, r: 6, life: 0, x: 0, y: 0, z: 0, S: [0, 0, 0, 1], ph: rnd() * TAU, amp: 5, w: 0.0004};
    G.push(g); gById.set(g.id, g); return g;
  }
  function makeNode(d) {
    const id = String(d.id), g = gById.get(String(d.group)) || makeGroup({id: d.group ?? "nodes"});
    const role = roleOf(d.kind), mover = role === "mover", k = kinds[d.kind] || {};
    const n = {id, label: d.label ?? id, kind: d.kind || "", role, mover, g, r: d.size ?? k.size ?? (role === "hub" ? 7 : mover ? 2 : 4),
      info: d.info || "", tag: d.tag !== false, attrs: d.attrs || null, valueLabel: d.valueLabel, unit: d.unit, val: isNum(d.value) ? d.value : null,
      series: null, data: null, max: 0, min: Infinity, v: null, nv: 0, has: false, life: 0, dying: false, swarm: [],
      shape: d.shape || k.shape || null, S: [0, 0, 0, 1], ph: rnd() * TAU, amp: mover ? 2 + rnd() * 3 : 5, w: 0.00025 + rnd() * 0.0004};
    seen(n, n.val); N.push(n); byId.set(id, n); return n;
  }
  function makeLink(d) {
    const a = byId.get(String(d.source)), b = byId.get(String(d.target));
    if (!a || !b || a === b) { console.warn("livegraph: link skipped, unknown or equal ends", d); return null; }
    const l = {id: linkKey(d), a, b, sign: Math.sign(d.sign || 0), directed: d.directed !== false, w: isNum(d.weight) ? d.weight : 1, kind: d.kind || "", series: null, max: 0, act: 0.5};
    L.push(l); linkById.set(l.id, l); return l;
  }
  function seen(n, v) {   // running range, used to scale a node's value to 0..1
    if (!isNum(v)) return;
    n.max = Math.max(n.max, Math.abs(v)); n.min = Math.min(n.min, v);
    n.g.max = Math.max(n.g.max, n.max); globalMax = Math.max(globalMax, n.max);
  }
  function setParticles(p) {
    const entries = Object.entries(p || {}), total = entries.reduce((s, [, c]) => s + c, 0), k = Math.min(1, MAX_PARTICLES / (total || 1));
    for (const [id, c] of entries) {
      const n = byId.get(id); if (!n) continue;
      n.swarm = Array.from({length: Math.round(c * k)}, () => {
        const rad = n.r * 2 + 6 + Math.pow(rnd(), 0.6) * (16 + n.r * 4);
        return {ang: rnd() * TAU, rad, b: basis(), sp: (0.00007 + rnd() * 0.0002) * (rnd() < 0.5 ? -1 : 1) * (60 / rad), band: Math.floor(rnd() * 3)};
      });
    }
  }
  function load(d, keep) {
    const old = keep ? new Map(N.map((n) => [n.id, n])) : new Map(), oldG = keep ? new Map(G.map((g) => [g.id, g])) : new Map();
    if (keep && !(d.meta || {}).title) d = {...d, meta: {...meta, ...(d.meta || {})}};
    meta = d.meta || {}; kinds = d.kinds || {}; G = []; N = []; L = []; EV = []; T = (d.time || []).slice(); globalMax = 0;
    byId.clear(); linkById.clear(); gById.clear();
    (d.groups || []).forEach(makeGroup); (d.nodes || []).forEach(makeNode); (d.links || []).forEach(makeLink);
    for (const [id, s] of Object.entries(d.series || {})) { const n = byId.get(id); if (n) { n.series = s.slice(); s.forEach((v) => seen(n, v)); } }
    for (const [id, s] of Object.entries(d.linkSeries || {})) { const l = linkById.get(id); if (l) { l.series = s.slice(); s.forEach((v) => { if (isNum(v)) l.max = Math.max(l.max, Math.abs(v)); }); } }
    for (const [id, s] of Object.entries(d.data || {})) { const n = byId.get(id); if (n) { n.data = s; s.y.forEach((v) => seen(n, v)); } } zenLoad(d);   // atlas patch: Zen's layers
    setParticles(d.particles);
    EV = (d.events || []).slice().sort((a, b) => a.t - b.t);
    core = {id: null, label: meta.core || meta.title || "", kind: "core", role: "core", g: G[0], r: 8, life: 0, x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 0, S: [0, 0, 0, 1], ph: 1, amp: 4, w: 0.0004};
    for (const n of N) { const o = old.get(n.id); if (o) { for (const k of ["rx", "ry", "rz", "life", "ph", "amp", "w"]) n[k] = o[k]; n.known = true; } }
    for (const g of G) { const o = oldG.get(g.id); if (o) g.head.life = 1; }
    relayout(old.size > 0);
    if (!keep) tplay = T.length ? (live ? T[T.length - 1] : T[0]) : 0; else if (T.length && (follow || tplay < T[0] || tplay > T[T.length - 1])) tplay = T[T.length - 1];
    theme(); panel(); timebar();
  }

  /* ---------------- layout: a 3D force simulation ----------------
     Each group is pulled toward its own point on a sphere (golden-angle spiral), so groups sit
     apart and read as constellations from any angle. A warm run (nodes added while live) starts
     from where things are; nodes then glide to their new places. */
  // chronosptm atlas patch (CHANGES.md): opts.layoutKernel, when given, runs the iterations below in place of this loop.
  let kernel = opts.layoutKernel || null, layoutJob = 0;
  function relayout(warm) {
    adj = new Map(N.map((n) => [n, new Set()]));
    for (const l of L) { adj.get(l.a).add(l.b); adj.get(l.b).add(l.a); }
    const NC = G.length || 1, R = NC === 1 ? 0 : 130 + NC * 18 + Math.sqrt(N.length) * 9;
    const slots = G.map((g, i) => ({g, o: g.order ?? i})).sort((a, b) => a.o - b.o);
    slots.forEach(({g}, i) => {
      const y = 1 - (2 * (i + 0.5)) / NC, r = Math.sqrt(1 - y * y), t = i * 2.39996 + 0.6;
      g.ax = Math.cos(t) * r * R; g.ay = y * R * 0.82; g.az = Math.sin(t) * r * R;
    });
    const xdeg = new Map(N.map((n) => [n, 0]));
    for (const l of L) { l.cross = l.a.g !== l.b.g; if (l.cross) { xdeg.set(l.a, xdeg.get(l.a) + 1); xdeg.set(l.b, xdeg.get(l.b) + 1); } }
    for (const n of N) {
      const placed = warm && n.rx !== undefined;
      n.x = placed ? n.rx : n.g.ax + (rnd() - 0.5) * 180; n.y = placed ? n.ry : n.g.ay + (rnd() - 0.5) * 180; n.z = placed ? n.rz : n.g.az + (rnd() - 0.5) * 180;
      n.vx = n.vy = n.vz = 0;
    }
    const cnt = N.length, iters = Math.round((warm ? 70 : 220) * Math.min(1, 1500 / (cnt || 1))) || 1;
    const spread = clamp(Math.sqrt(400 / (cnt || 1)), 1, 2.4);
    if (kernel && cnt) return layoutWith(warm, iters, spread);
    for (let it = 0; it < iters; it++) {
      const alpha = (1 - it / iters) * (warm ? 0.6 : 1);
      for (let i = 0; i < cnt; i++) {
        const a = N[i];
        for (let j = i + 1; j < cnt; j++) {
          const b = N[j];
          let dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z; const d2 = dx * dx + dy * dy + dz * dz + 0.01;
          if (d2 > 90000) continue;
          const s = (a.mover && b.mover ? 30 : 90 * spread) * (a.r + b.r) / d2 * alpha, d = Math.sqrt(d2);
          dx /= d; dy /= d; dz /= d;
          a.vx -= dx * s; a.vy -= dy * s; a.vz -= dz * s; b.vx += dx * s; b.vy += dy * s; b.vz += dz * s;
        }
      }
      for (const l of L) {
        const a = l.a, b = l.b, dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, d = Math.hypot(dx, dy, dz) || 1;
        const want = l.cross ? 200 : (a.role === "hub") !== (b.role === "hub") ? 26 + Math.max(a.r, b.r) * 2.4 : 34 * spread;
        const f = (d - want) / d * (l.cross ? 0.008 / Math.max(1, xdeg.get(a), xdeg.get(b)) : 0.06 / Math.max(1, spread)) * alpha, wa = a.mover ? 1 : 0.4, wb = b.mover ? 1 : 0.4;
        a.vx += dx * f * wa; a.vy += dy * f * wa; a.vz += dz * f * wa; b.vx -= dx * f * wb; b.vy -= dy * f * wb; b.vz -= dz * f * wb;
      }
      for (const a of N) {
        const pull = a.role === "hub" ? 0.03 : 0.018;
        a.vx += (a.g.ax - a.x) * pull * alpha; a.vy += (a.g.ay - a.y) * pull * alpha; a.vz += (a.g.az - a.z) * pull * alpha;
        a.x += a.vx *= 0.6; a.y += a.vy *= 0.6; a.z += a.vz *= 0.6;
      }
    }
    settle(warm);
  }
  // chronosptm atlas patch (CHANGES.md): the seeded layout goes to the kernel, and settle() runs at once on the seeded
  // positions (the nodes wait there) and again on the kernel's. A result that comes after the graph changed again is
  // dropped; a kernel that fails is warned about once, and the viewer lays out by itself from then on.
  function layoutWith(warm, iters, spread) {
    const nodes = N.slice(), gi = new Map(G.map((g, i) => [g, i])), ni = new Map(nodes.map((a, i) => [a, i])), job = ++layoutJob;
    const input = {
      x: Float64Array.from(nodes, (a) => a.x), y: Float64Array.from(nodes, (a) => a.y), z: Float64Array.from(nodes, (a) => a.z),
      r: Float64Array.from(nodes, (a) => a.r), role: Uint32Array.from(nodes, (a) => (a.role === "hub" ? 2 : a.mover ? 1 : 0)),
      group: Uint32Array.from(nodes, (a) => gi.get(a.g)), anchors: Float64Array.from(G.flatMap((g) => [g.ax, g.ay, g.az])),
      links: Uint32Array.from(L.flatMap((l) => [ni.get(l.a), ni.get(l.b)])), spread, alpha: warm ? 0.6 : 1, iters,
    };
    settle(warm);
    const use = kernel, whole = (p) => { if (!["x", "y", "z"].every((k) => p && p[k] && p[k].length === nodes.length)) throw new Error("the layout kernel's positions are not one for each node"); return p; };
    Promise.resolve().then(() => use(input)).then(whole).then((p) => {
      if (job !== layoutJob || dead) return;
      nodes.forEach((a, i) => { a.x = p.x[i]; a.y = p.y[i]; a.z = p.z[i]; if (!warm) a.rx = undefined; });
      settle(warm);
    }, (e) => {
      if (dead) return;
      if (kernel) { console.warn("livegraph: the layout kernel failed, the viewer lays out by itself", e); kernel = null; }
      if (job !== layoutJob) return;
      if (!warm) for (const a of nodes) a.rx = undefined;
      relayout(warm);
    });
  }
  function settle(warm) {
    const cnt = N.length, NC = G.length || 1;
    // Centre on the middle of the bulk (5th to 95th percentile), so a big group doesn't skew it.
    const mid = ["x", "y", "z"].map((k) => { if (!cnt) return 0; const v = N.map((n) => n[k]).sort((a, b) => a - b); return (v[Math.floor(cnt * 0.05)] + v[Math.min(cnt - 1, Math.floor(cnt * 0.95))]) / 2; });
    for (const n of N) {
      n.tx = n.x - mid[0]; n.ty = n.y - mid[1]; n.tz = n.z - mid[2];
      if (n.rx === undefined) { n.rx = n.tx; n.ry = n.ty; n.rz = n.tz; }
    }
    for (const g of G) {
      const mem = N.filter((n) => n.g === g && !n.dying);
      g.members = mem;
      if (mem.length) { g.cx = mean(mem, "tx"); g.cy = mean(mem, "ty"); g.cz = mean(mem, "tz"); } else { g.cx = g.ax - mid[0]; g.cy = g.ay - mid[1]; g.cz = g.az - mid[2]; }
      g.spread = Math.max(60, mem.reduce((s, n) => s + Math.hypot(n.tx - g.cx, n.ty - g.cy, n.tz - g.cz), 0) / (mem.length || 1) * 1.3);
      const h = g.head; h.tx = g.cx; h.ty = g.cy; h.tz = g.cz; if (h.rx === undefined || !warm) { h.rx = h.tx; h.ry = h.ty; h.rz = h.tz; }
      if (!g.dust.length) g.dust = Array.from({length: Math.round((coarse ? 900 : 1700) / NC)}, () => { const r = Math.pow(rnd(), 0.6) * 230, [x, y, z] = basis(); return {x: x * r, y: y * r, z: z * r, s: 0.6 + rnd()}; });
      g.blobs = [{n: null, r: g.spread, ph: rnd() * TAU}];
      for (let k = 0; k < Math.min(3, mem.length); k++) g.blobs.push({n: mem[Math.floor(rnd() * mem.length)], r: g.spread * 0.7, ph: rnd() * TAU});
      g.base = Math.min(1, Math.log10(1 + mem.length) / 2.5);
    }
    core.rx = core.ry = core.rz = 0;
    const ds = N.map((n) => Math.hypot(n.tx, n.ty, n.tz)).sort((a, b) => a - b);
    RFIT = (ds[Math.floor(ds.length * 0.99)] || 200) + 40; RFIT_ALL = (ds[ds.length - 1] || 200) + 30; RADIUS = (ds[Math.floor(ds.length * 0.94)] || 200) + 50;
    // Flow lanes: links bundled per pair of groups, so a small bundle is as visible as a big one.
    const pairs = new Map();
    for (const l of L) { if (l.a.mover && l.b.mover) continue; const k = l.a.g.id + "\n" + l.b.g.id; if (!pairs.has(k)) pairs.set(k, []); pairs.get(k).push(l); }
    PAIRS = [...pairs.values()]; flow.length = 0; pulses.length = 0;
    resize();
  }
  const mean = (a, k) => a.reduce((s, n) => s + n[k], 0) / a.length;

  /* chronosptm atlas patch (CHANGES.md): Zen mode's three layers. With meta.value.norm "fitted", a node's `series` is
     your change and the document's `fitted` gives it a second series, as fitted; with its measured `data`, all three
     are divided by the node's as-fitted peak (its largest value as fitted), the fill capped at meta.value.cap. A
     missing value is no value: never 0, never a neighbour's (between two samples, a straight line only where both
     have one). The document's words(id, layer, i) gives the words a card shows in place of a number. */
  let words = null;
  const zen = () => (meta.value && meta.value.norm) === "fitted";
  const zcap = () => (meta.value && isNum(meta.value.cap) ? meta.value.cap : 1.5);
  function zenLoad(d) {
    words = typeof d.words === "function" ? d.words : null;
    for (const n of N) { n.fit = null; n.peak = 0; }
    for (const [id, s] of Object.entries(d.fitted || {})) { const n = byId.get(id); if (n) { n.fit = s.slice(); let m = 0; for (let i = 0; i < s.length; i++) { const v = s[i]; if (isNum(v) && v > m) m = v; } n.peak = m; } }
  }
  /** seen() for every value of s, in one loop (atlas patch: setValues runs once a result) */
  function seenAll(n, s) {
    let max = n.max, min = n.min;
    for (let i = 0; i < s.length; i++) { const v = s[i]; if (!isNum(v)) continue; const a = Math.abs(v); if (a > max) max = a; if (v < min) min = v; }
    n.max = max; n.min = min; if (max > n.g.max) n.g.max = max; if (max > globalMax) globalMax = max;
  }
  function strict(s) { const a = s[idx]; if (!frac) return isNum(a) ? a : null; const b = s[idx + 1]; return isNum(a) && isNum(b) ? a + (b - a) * frac : null; }
  const zlevel = (n, v) => (isNum(v) && n.peak > 0 ? clamp(v / n.peak, 0, zcap()) : null);
  /** the layers at the playhead, not eased: what the node is drawn at once it has caught up */
  function zenLevels() {
    locate(tplay);
    return Object.fromEntries(N.map((n) => [n.id, {ring: n.fit ? zlevel(n, strict(n.fit)) : null, fill: n.series ? zlevel(n, strict(n.series)) : null, dashed: n.data ? zlevel(n, dataAt(n, tplay)) : null}]));
  }
  /* chronosptm atlas patch (CHANGES.md): Zen's Flow draws σ, the entropy production rate (src/lib/zen/flow.ts), given
     by setSigma: on its own grid sig.t, each node's term (null missing), the total, and the words of each time. The
     dots around a node follow its term on the largest term (no dots where it is missing, never 0 passed off as a
     value), the heartbeat's tempo the total on its largest, and the pulse box draws σ(t) with its readout. */
  let sig = null, sigI = 0;
  const SIG_DOTS = 16;
  const sigOn = () => !!sig && zen() && mode === "flow";
  function sigLocate(t) { const u = sig.t, n = u.length; if (!n || t <= u[0]) return 0; if (t >= u[n - 1]) return n - 1; let lo = 0, hi = n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (u[m] <= t) lo = m; else hi = m; } return t - u[lo] < u[hi] - t ? lo : hi; }
  /** a node's dots at the playhead, 0..1 of its swarm; null: no term (no dots) */
  function sigLevel(n) { const s = n.sig; if (!s) return null; const v = s[sigI]; return isNum(v) && sig.max > 0 ? clamp(v / sig.max, 0, 1) : null; }
  function setSigma(f) {
    sig = f && f.t && f.t.length ? f : null; sigI = 0;
    const k = Math.min(1, MAX_PARTICLES / ((N.length || 1) * SIG_DOTS));
    for (const n of N) {
      n.sig = sig && sig.nodes ? sig.nodes[n.id] || null : null;
      n.ssw = n.sig ? (n.ssw || Array.from({length: Math.max(1, Math.round(SIG_DOTS * k))}, () => { const rad = n.r * 2 + 5 + Math.pow(rnd(), 0.6) * (12 + n.r * 3); return {ang: rnd() * TAU, rad, b: basis(), sp: (0.00007 + rnd() * 0.0002) * (rnd() < 0.5 ? -1 : 1) * (60 / rad)}; })) : null;
    }
    const key = sig ? sig.dots + "|" + (sig.legend || []).join("|") : ""; set("mode", mode); if (key !== sigKey) { sigKey = key; panel(); } wake();   // the legend is rebuilt only when its words change, never per result
  }
  let sigKey = "";
  /** a node's card: each layer's value at the playhead, in words where words() has them, "no value" where it has none */
  function zenRows(n) {
    locate(tplay);
    const i = frac >= 0.5 ? idx + 1 : idx, w = (layer) => (words ? words(n.id, layer, i) : null);
    const fv = n.fit ? strict(n.fit) : null, cv = n.series ? strict(n.series) : null, obs = n.data ? dataAt(n, tplay) : null, d = n.data;
    return [
      {layer: "ring", label: "ring · as fitted", value: w("fitted") ?? fmt(fv), level: zlevel(n, fv), note: ""},
      {layer: "fill", label: "fill · your change", value: w("series") ?? fmt(cv), level: zlevel(n, cv), note: (meta.value && meta.value.same) || ""},
      {layer: "dashed", label: "dashed · measured", value: !d ? "no value (not measured)" : obs === null ? "no value (outside the measured times)" : fmt(obs), level: zlevel(n, obs),
        note: obs !== null ? `${d.label || "measured"}: a straight line between samples` : ""},
      ...(sigOn() && n.sig ? [{layer: "sigma", label: "σ term", value: (sig.card && sig.card(n.id, sigI)) || "missing", level: sigLevel(n), note: ""}] : []),   // atlas patch: σ
    ];
  }
  /** a node with no value in any layer: Zen draws it as a faint dotted outline, and no glow */
  const zenNone = (n) => !n.mover && !n.has && !(isNum(n.fv) && n.peak > 0) && !n.data;
  /** the hover tip's values: as the card names them, in words where words() has them (atlas patch) */
  function zenTip(n) { const [ring, fill] = zenRows(n); return `: as fitted ${esc(ring.value)}, your change ${esc(fill.value)}`; }
  /* atlas patch: Zen's layers are drawn from copies of each shape, filled or outlined, at its radius in device pixels
     (to 0.5 px up to 24 px, in 2 % steps above: under 1 % off), unscaled at whole pixels, where each was a path filled or
     stroked a node a frame; the rings keep their width (it is part of the drawing) */
  const ZSHAPE = new Map();
  const zq = (r) => (r <= 24 ? Math.max(0.5, Math.round(r * 2) / 2) : 24 * Math.pow(1.02, Math.round(Math.log(r / 24) / Math.log(1.02))));
  function zenShape(how, shp, col, r, lw) {   // how: "fill", "line" or "dash"; r, lw in CSS pixels
    const rd = zq(r * DPR), key = how + shp + col + rd + "|" + lw;
    let c = ZSHAPE.get(key);
    if (!c) {
      if (ZSHAPE.size > 4000) ZSHAPE.clear();
      const w = Math.ceil(2 * (rd * 1.35 + lw * DPR) + 4); c = document.createElement("canvas"); c.width = c.height = w; c.zshape = how;
      const g = c.getContext("2d"); shapePath(g, shp, w / 2, w / 2, rd);
      if (how === "fill") { g.fillStyle = col; g.fill(); } else { g.strokeStyle = col; g.lineWidth = lw * DPR; if (how === "dash") g.setLineDash([3 * DPR, 2.5 * DPR]); g.stroke(); }
      ZSHAPE.set(key, c);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(c, Math.round(cx0 * DPR - c.width / 2), Math.round(cy0 * DPR - c.height / 2)); ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  }
  let cx0 = 0, cy0 = 0;
  const zenR = (n, lv, sc) => (n.r * (0.62 + 0.85 * lv) * 0.8 + 1.6) * Math.min(2.4, sc) * uiK();   // screenR's scale, for any level
  function zenNode(n, x, y, sc, f, col) {
    const shp = n.shape || n.g.shp, ring = isNum(n.fv) && n.peak > 0 ? n.fnv : null, fill = n.has && n.peak > 0 ? n.nv : null, obs = n.data ? zlevel(n, dataAt(n, tplay)) : null;
    // the node's ground, your change over it, then as fitted and measured as outlines
    cx0 = x; cy0 = y;   // atlas patch: each layer from its shape's copy (zenShape)
    if (ring !== null || fill !== null) { ctx.globalAlpha = f; zenShape("fill", shp, C.fill, zenR(n, Math.max(ring ?? 0, fill ?? 0), sc), 0); }
    if (fill !== null) { ctx.globalAlpha = f * 0.9; zenShape("fill", shp, col, zenR(n, fill, sc), 0); }
    if (ring !== null) { ctx.globalAlpha = f; zenShape("line", shp, C.t1, zenR(n, ring, sc), 1.1); }
    if (obs !== null) { ctx.globalAlpha = f * 0.95; zenShape("dash", shp, C.t1, zenR(n, obs, sc), 1.4); }
    // no value at all: a faint dotted outline, never a value of 0
    if (ring === null && fill === null && obs === null) { ctx.globalAlpha = f * 0.55; ctx.strokeStyle = n.g.col; ctx.lineWidth = 1; ctx.setLineDash([1.5, 2.5]); shapePath(ctx, shp, x, y, zenR(n, 0, sc)); ctx.stroke(); ctx.setLineDash([]); }
  }
  function zenCard(n, val) {
    const rows = zenRows(n), lvl = (v) => (v === null ? "none" : String(v));
    const html = `<div class="mut">${esc((meta.value && meta.value.label) || "value")} · t = ${esc(tfmt(tplay))}</div>` +
      rows.map((r) => `<div class="zrow" data-layer="${r.layer}" data-level="${lvl(r.level)}"><span class="mut">${esc(r.label)}</span> <b>${esc(r.value)}</b>${r.note ? ` <span class="mut">${esc(r.note)}</span>` : ""}</div>`).join("") +
      (meta.value && meta.value.source ? `<div class="mut">${esc(meta.value.source)}</div>` : "");
    if (val.innerHTML !== html) val.innerHTML = html;
    const c = card.querySelector("canvas"); if (!c) return;
    const w = c.clientWidth, h = c.clientHeight, d = Math.min(2, devicePixelRatio || 1); if (!w) return;
    if (c.width !== Math.round(w * d)) { c.width = Math.round(w * d); c.height = Math.round(h * d); }
    const x = c.getContext("2d"); x.setTransform(d, 0, 0, d, 0, 0); x.clearRect(0, 0, w, h);
    const D = n.data, ts = [...(T.length ? [T[0], T[T.length - 1]] : []), ...(D ? [D.t[0], D.t[D.t.length - 1]] : [])], t0 = Math.min(...ts), t1 = Math.max(...ts);
    let lo = Infinity, hi = -Infinity; const see = (v) => { if (isNum(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } };
    (n.fit || []).forEach(see); (n.series || []).forEach(see); if (D) D.y.forEach((v, i) => { const s = (D.sd && D.sd[i]) || 0; see(Math.max(0, v - s)); see(v + s); }); if (lo === Infinity) return;
    lo = 0; if (hi === lo) hi = lo + 1;   // fold change: from 0, never the solver's value a hair below it
    x.font = "11px Inter, system-ui, sans-serif"; const l = 8 + Math.max(x.measureText(fmt(hi)).width, x.measureText(fmt(lo)).width), b = h - 18, X = (t) => l + (t - t0) / (t1 - t0 || 1) * (w - l - 6), Y = (v) => b - (v - lo) / (hi - lo) * (b - 8);
    x.strokeStyle = C.line; x.lineWidth = 1; x.beginPath(); x.moveTo(l, 8); x.lineTo(l, b); x.lineTo(w - 4, b); x.stroke();
    x.fillStyle = C.t2; x.textAlign = "right"; x.textBaseline = "middle"; x.fillText(fmt(hi), l - 4, 10); x.fillText(fmt(lo), l - 4, b - 2); x.textBaseline = "alphabetic"; x.textAlign = "left"; x.fillText(tfmt(t0), l, h - 4); x.textAlign = "right"; x.fillText(tfmt(t1), w - 4, h - 4);
    // as fitted solid, your change dashed (as the Explorer's cards draw them), a line only between two values
    const curve = (s, col, dash, lw) => { if (!s) return; x.strokeStyle = col; x.lineWidth = lw; x.setLineDash(dash); x.beginPath(); let pen = false; const st = Math.max(1, Math.floor(T.length / 600)); for (let i = 0; i < T.length; i += st) { const v = s[i]; if (!isNum(v)) { pen = false; continue; } pen ? x.lineTo(X(T[i]), Y(v)) : x.moveTo(X(T[i]), Y(v)); pen = true; } x.stroke(); x.setLineDash([]); };
    curve(n.fit, C.t1, [], 1.4); curve(n.series, n.g.col, [4, 3], 1.8);
    if (D) D.t.forEach((t, i) => { const s = D.sd && D.sd[i], px = X(t), py = Y(D.y[i]); x.strokeStyle = x.fillStyle = C.t1; x.lineWidth = 1; if (s) { x.beginPath(); x.moveTo(px, Math.min(b, Y(D.y[i] - s))); x.lineTo(px, Y(D.y[i] + s)); x.stroke(); } x.beginPath(); x.arc(px, py, 2.6, 0, TAU); x.fill(); });
    if (T.length) { x.strokeStyle = C.t2; x.lineWidth = 1; x.beginPath(); x.moveTo(X(tplay), 6); x.lineTo(X(tplay), b); x.stroke(); }
  }

  /* ---------------- values over time ---------------- */
  let idx = 0, frac = 0;
  function locate(t) {
    const n = T.length; if (!n) { idx = frac = 0; return; }
    if (t <= T[0]) { idx = 0; frac = 0; return; }
    if (t >= T[n - 1]) { idx = n - 1; frac = 0; return; }
    let lo = 0, hi = n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (T[m] <= t) lo = m; else hi = m; }
    idx = lo; frac = (t - T[lo]) / (T[hi] - T[lo] || 1);
  }
  function at(s) {
    const a = s[idx], b = frac ? s[idx + 1] : a;
    return isNum(a) ? (isNum(b) ? a + (b - a) * frac : a) : isNum(b) ? b : null;
  }
  const scaleMode = () => (meta.value && meta.value.scale) || "level";
  function norm(n, v) {
    if (!isNum(v)) return 0;
    if (zen()) return zlevel(n, v) ?? 0;   // atlas patch: on the node's as-fitted peak, capped
    const how = (meta.value && meta.value.norm) || "node";
    if (how === "range") return n.max > 0 && n.min < Infinity ? clamp((v - n.min) / ((nmax(n) - n.min) || 1), 0, 1) : 0;
    const m = how === "global" ? globalMax : how === "group" ? n.g.max : n.max;
    return m > 0 ? clamp(v / m, scaleMode() === "diverging" ? -1 : 0, 1) : 0;
  }
  function nmax(n) { return n.hi ?? (n.hi = Math.max(...[...(n.series || []), ...((n.data && n.data.y) || []), n.val].filter(isNum))); }
  function dataAt(n, t) {   // measured value at time t, only between the first and last measurement
    const d = n.data; if (!d || !d.t.length || t < d.t[0] || t > d.t[d.t.length - 1]) return null;
    for (let i = 1; i < d.t.length; i++) if (t <= d.t[i]) return d.y[i - 1] + (d.y[i] - d.y[i - 1]) * (t - d.t[i - 1]) / (d.t[i] - d.t[i - 1] || 1);
    return d.y[0];
  }
  let activity = 0;   // how fast the system is changing right now, 0..1
  function sample(dt) {
    locate(tplay);
    let moved = 0, cnt = 0;
    const ease = 1 - Math.exp(-dt / (live && follow ? 160 : 40)), z = zen();
    for (const n of N) {
      n.v = n.series ? (z ? strict(n.series) : at(n.series)) : n.val; n.has = isNum(n.v);
      const want = norm(n, n.v), d = want - n.nv;
      n.nv += reduce || !dt ? d : d * ease;
      if (z) { n.fv = n.fit ? strict(n.fit) : null; const fw = zlevel(n, n.fv) ?? 0; n.fnv = n.fnv === undefined || reduce || !dt ? fw : n.fnv + (fw - n.fnv) * ease; }   // atlas patch
      if (n.series) { moved += Math.abs(d * (dt ? ease : 0)); cnt++; }
    }
    for (const l of L) l.act = l.series ? (l.max ? Math.abs(at(l.series) || 0) / l.max : 0) : l.a.has ? Math.abs(l.a.nv) : 0.5;
    let rate = cnt && dt ? clamp((moved / cnt) / dt * 9000, 0, 1) : 0;
    if (sigOn()) { sigI = sigLocate(tplay); const v = sig.total[sigI]; rate = isNum(v) && sig.maxTotal > 0 ? clamp(v / sig.maxTotal, 0, 1) : 0; }   // atlas patch: the heartbeat follows total σ
    activity += (rate - activity) * Math.min(1, dt / 500);
  }
  function fire(e, now) {
    const ns = (e.nodes || []).map((id) => byId.get(String(id))).filter(Boolean);
    const gs = new Set(ns.map((n) => n.g)); if (e.group != null && gById.has(String(e.group))) gs.add(gById.get(String(e.group)));
    if (!gs.size) G.forEach((g) => gs.add(g));
    gs.forEach((g) => { g.act = 1; if (mode === "flow" && !reduce) for (let k = 0; k < 18; k++) spawnFlow(now - k * 60, g); });
    ns.forEach((n) => { n.flash = now; if (!reduce) for (const l of L) if (l.a === n || l.b === n) for (let k = 0; k < 4; k++) pulses.push({l, t0: now + k * 180, dur: 1300}); });
    const box = $(".lg-event"); box.textContent = e.label || ""; box.classList.toggle("off", !e.label);
    evUntil = now + 3800;
  }
  let evUntil = 0;
  function advance(dt, now) {
    if (!T.length) return;
    const t0 = T[0], t1 = T[T.length - 1], before = tplay;
    if (live && follow) { if (playing) { tplay += (t1 - tplay) * (1 - Math.exp(-dt / 250)); if (t1 - tplay < 1e-6 * (Math.abs(t1) + 1)) tplay = t1; } }
    else if (playing && !dragT) {
      tplay += dt / 1000 * speed * (t1 - t0) / ((meta.time && meta.time.duration) || 30);
      if (tplay >= t1) { if (live) { follow = true; tplay = t1; timebar(); } else if (now > holdUntil) { if (holdUntil) { tplay = t0; holdUntil = 0; } else { holdUntil = now + 1500; tplay = t1; } } else tplay = t1; }
    }
    if (tplay > before) for (const e of EV) if (e.t > before && e.t <= tplay && !e.done) { fire(e, now); if (live && follow) e.done = true; }
    if (tplay < before) { for (const e of EV) if (e.t >= t0 && e.t <= tplay && tplay - e.t < 1e-6) fire(e, now); tplay = Math.max(tplay, t0); }
  }
  let holdUntil = 0, dragT = false;

  /* ---------------- live updates ---------------- */
  function update(p) {
    if (!p || typeof p !== "object") return;
    if (p.snapshot) { live = p.live !== false; load(p.snapshot, true); return; }
    let grew = false;
    if (p.add) {
      (p.add.groups || []).forEach((g) => { if (!gById.has(String(g.id))) makeGroup(g); });
      Object.assign(kinds, p.add.kinds || {});
      (p.add.nodes || []).forEach((n) => { if (byId.has(String(n.id))) { console.warn("livegraph: node already exists", n.id); return; } makeNode(n); });
      (p.add.links || []).forEach((l) => { if (!linkById.has(linkKey(l))) makeLink(l); });
      setParticles(p.add.particles); grew = true;
    }
    if (p.remove) {
      (p.remove.nodes || []).forEach((id) => { const n = byId.get(String(id)); if (n) { n.dying = true; byId.delete(n.id); } });
      const gone = new Set((p.remove.links || []).map(String)); L = L.filter((l) => !gone.has(l.id)); gone.forEach((id) => linkById.delete(id)); grew = true;
    }
    if (p.values || p.links) frameIn(p);
    (p.events || []).forEach((e) => {
      const ev = {...e, t: isNum(e.t) ? e.t : T.length ? T[T.length - 1] : 0}; EV.push(ev);
      if (!T.length || (live && follow && ev.t <= tplay)) { ev.done = true; fire(ev, performance.now()); }   // the playhead is already past it
    });
    if (p.events) { EV.sort((a, b) => a.t - b.t); if (EV.length > 500) EV.splice(0, EV.length - 500); marks(); }
    if (grew) { relayout(true); theme(); panel(); if (picked) openCard(picked); }
  }
  const born = performance.now();
  function frameIn(p) {
    const t = isNum(p.t) ? p.t : (performance.now() - born) / 1000, last = T[T.length - 1];
    if (!live) { live = true; follow = true; if (!T.length) tplay = t; timebar(); }
    if (T.length && t < last) { console.warn(`livegraph: frame at t=${t} is older than t=${last}, skipped`); return; }
    const same = t === last, i = same ? T.length - 1 : T.push(t) - 1;
    const vals = p.values || {}, lv = p.links || {};
    for (const n of N) {
      const v = vals[n.id], has = isNum(v) || v === null;
      if (!n.series) { if (!has) continue; n.series = Array(i).fill(null); }
      if (has) { n.series[i] = v; seen(n, v); if (isNum(v) && n.hi !== undefined) n.hi = Math.max(n.hi, v); } else if (!same) n.series[i] = n.series[i - 1] ?? null;
    }
    for (const l of L) {
      const v = lv[l.id], has = isNum(v);
      if (!l.series) { if (!has) continue; l.series = Array(i).fill(null); }
      if (has) { l.series[i] = v; l.max = Math.max(l.max, Math.abs(v)); } else if (!same) l.series[i] = l.series[i - 1] ?? null;
    }
    if (T.length > MAX_FRAMES) {
      const cut = T.length - MAX_FRAMES; T.splice(0, cut);
      for (const x of [...N, ...L]) if (x.series) x.series.splice(0, cut);
      if (tplay < T[0]) tplay = T[0];
    }
  }

  /* ---------------- theme and sprites ---------------- */
  let C = {}, HALO = new Map(), CORE = new Map();
  function sprite(c, hot) {
    const map = hot ? CORE : HALO; if (map.has(c)) return map.get(c);
    const s = document.createElement("canvas"); s.width = s.height = 128;
    const g = s.getContext("2d"), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    if (hot) { gr.addColorStop(0, C.light ? c : "#ffffff"); gr.addColorStop(0.14, c); gr.addColorStop(0.38, c + "55"); gr.addColorStop(1, c + "00"); }
    else { gr.addColorStop(0, c + "cc"); gr.addColorStop(0.25, c + "40"); gr.addColorStop(0.6, c + "10"); gr.addColorStop(1, c + "00"); }
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128); map.set(c, s); return s;
  }
  /* atlas patch: a sprite is drawn pre-scaled to its size in device pixels (to the pixel up to 48 px, in 6 % steps above:
     under 4 % off) and unscaled at whole pixels, a plain copy where a scaled draw filters every pixel. Above 128 px it
     is drawn scaled, as before, so the copies kept stay small */
  const SCALED = new Map(), BLIT_MAX = 128;
  function blit(img, x, y, r) {   // img centred on (x, y), r its half size, in CSS pixels
    if (!(r > 0)) return;
    const d = spriteSize(2 * r * DPR);
    if (d > BLIT_MAX) { ctx.drawImage(img, x - r, y - r, r * 2, r * 2); return; }
    let m = SCALED.get(img); if (!m) SCALED.set(img, m = new Map());
    let c = m.get(d); if (!c) { c = document.createElement("canvas"); c.width = c.height = d; c.getContext("2d").drawImage(img, 0, 0, d, d); m.set(d, c); }
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(c, Math.round(x * DPR - d / 2), Math.round(y * DPR - d / 2)); ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  }
  /** Zen's halo (atlas patch): the halo's gradient to 0.7 of its radius, where it ends, so it is drawn at 0.7 of the size:
   *  half the pixels painted, the faint outer tail (under 5 % of the colour) left out */
  const ZEN_HALO = 0.7, ZHALO = new Map();
  function zenHalo(c) {
    if (ZHALO.has(c)) return ZHALO.get(c);
    const s = document.createElement("canvas"); s.width = s.height = 128;
    const g = s.getContext("2d"), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, c + "cc"); gr.addColorStop(0.25 / ZEN_HALO, c + "40"); gr.addColorStop(0.6 / ZEN_HALO, c + "10"); gr.addColorStop(1, c + "00");
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128); ZHALO.set(c, s); return s;
  }
  function theme() {
    const cs = getComputedStyle(root), v = (n) => cs.getPropertyValue(n).trim();
    C = {glow: parseFloat(v("--glow")) || 1, blend: v("--blend") || "lighter", light: v("--blend") === "source-over", card: v("--card"), t1: v("--t1"), t2: v("--t2"), t3: v("--t3"), line: v("--line2"),
      up: hex6(v("--up")), down: hex6(v("--down")), accent: hex6(v("--accent")), fill: hex6(v("--nodefill"))};
    HALO = new Map(); CORE = new Map(); SCALED.clear(); ZHALO.clear(); ZSHAPE.clear();   // atlas patch: no copies of the last theme's sprites
    G.forEach((g, i) => { g.col = g.color ? hex6(g.color) : i < 11 ? hex6(v("--c" + i)) : hslHex((i * 137.5) % 360, 0.65, C.light ? 0.38 : 0.62); g.shp = g.shape || SHAPES[i % SHAPES.length]; });
  }
  const colOf = (n) => (scaleMode() === "diverging" && n.has ? (n.v < 0 ? C.down : C.up) : n.role === "core" ? C.accent : n.g.col);

  /* ---------------- camera ---------------- */
  const HOME = {yaw: -0.45, pitch: -0.3, zoom: 1, px: 0, py: 0};
  const cam = {...HOME, vyaw: 0, vpitch: 0, spin: !reduce};
  let W = 0, H = 0, DPR = 1, k0 = 1, userAt = -1e9, OX = 0, OY = 0, aside = 0, lift = 0;   // aside, lift: room made for an open card
  const NARROW = isNum(opts.narrowBelow) ? opts.narrowBelow : 700;   // atlas patch: opts.narrowBelow
  function resize() {
    const r = root.getBoundingClientRect(); if (!r.width || !r.height) return;
    root.classList.toggle("narrow", r.width < NARROW);
    DPR = Math.min(3, devicePixelRatio || 1);
    if (r.width * r.height * DPR * DPR > 6e6) DPR = Math.sqrt(6e6 / (r.width * r.height));
    W = r.width; H = r.height; cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
    const narrow = W < NARROW, lg = $(".lg-left"), iL = !narrow && lg.offsetParent ? lg.offsetWidth + 20 : 0, iT = narrow ? 56 : 30, iB = T.length ? 80 : 20;
    k0 = Math.min(Math.max(160, W - iL - 24), Math.max(160, H - iT - iB - 16)) / (RFIT * (narrow ? 2.1 : 1.62));
    OX = iL / 2; OY = (iT - iB) / 2;
    if (opts.fitFree && !narrow) {   // atlas patch: the whole graph, in any turn, inside the area the panels leave free
      const at = (q) => { const e = $(q); if (!e || e.hidden || !e.offsetParent) return null; const b = e.getBoundingClientRect(); return {l: b.left - r.left, t: b.top - r.top, r: b.right - r.left, b: b.bottom - r.top}; };
      const lgB = at(".lg-left"), tl = at(".lg-tools"), tm = at(".lg-time"), L0 = lgB ? lgB.r + 12 : 14, T0 = tl ? tl.b + 10 : 14, B0 = tm ? H - tm.t + 10 : 14, R0 = 14;
      k0 = Math.max(0.05, Math.min(W - L0 - R0, H - T0 - B0)) / (2 * RFIT_ALL);
      OX = (L0 - R0) / 2; OY = (T0 - B0) / 2;
    }
  }
  const F = 1400;
  let cy = 1, sy = 0, cp = 1, sp = 0, K = 1;
  function project(x, y, z, out) {
    const x1 = x * cy + z * sy, z1 = -x * sy + z * cy, y2 = y * cp - z1 * sp, z2 = y * sp + z1 * cp, s = F / Math.max(200, F + z2) * K;
    out[0] = W / 2 + OX - aside + cam.px + x1 * s; out[1] = H / 2 + OY - lift + cam.py + y2 * s; out[2] = z2; out[3] = s; return out;
  }
  const depthA = (z) => clamp(0.68 - z / (RADIUS * 1.7), 0.25, 1);
  function bend(a, b) {   // control point of a link: bowed away from the centre
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, mz = (a.z + b.z) / 2, l = Math.hypot(mx, my, mz) || 1, d = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) * 0.16;
    return [mx + (mx / l) * d, my + (my / l) * d, mz + (mz / l) * d];
  }

  /* ---------------- animation: orbit and flow ---------------- */
  let mode = "orbit", still = 0;   // still eases 0 (orbit) -> 1 (flow), so switching never jumps
  let PAIRS = []; const flow = [], pulses = [];
  const beat = {bpm: 18, phase: 0, ring: -1e9};
  const lub = (ph) => Math.exp(-(((ph - 0.2) / 0.045) ** 2)) + 0.55 * Math.exp(-(((ph - 0.45) / 0.07) ** 2));
  const ecgAt = (ph) => 0.12 * Math.exp(-(((ph - 0.08) / 0.03) ** 2)) - 0.18 * Math.exp(-(((ph - 0.185) / 0.01) ** 2)) + Math.exp(-(((ph - 0.2) / 0.012) ** 2)) - 0.3 * Math.exp(-(((ph - 0.225) / 0.012) ** 2)) + 0.22 * Math.exp(-(((ph - 0.45) / 0.05) ** 2));
  function pickLink(list) {   // links with an active source carry more traffic
    let l = null; for (let k = 0; k < 6; k++) { l = list[Math.floor(Math.random() * list.length)]; if (Math.random() < 0.06 + 0.94 * l.act * l.act) return l; } return Math.random() < 0.25 ? l : null;
  }
  function spawnFlow(now, g) {
    const o = g ? PAIRS.filter((p) => p[0].a.g === g || p[0].b.g === g) : PAIRS; if (!o.length) return;
    const l = pickLink(o[Math.floor(Math.random() * o.length)]); if (!l) return;
    flow.push({l, t0: now, dur: 2600 + Math.random() * 2600, lane: (Math.random() - 0.5) * 44, u: basis(), ph: Math.random() * TAU, rev: !l.directed && Math.random() < 0.5});
  }

  /* ---------------- drawing ---------------- */
  let picked = null, hover = null, focus = null, focusG = null, last = 0, raf = 0, dead = false, shown = true;
  const tmp = [0, 0, 0, 1];
  const dim = (n) => focus !== null && !focus.has(n);
  const along = (l, u, sw, uv) => {
    const a = l.a, b = l.b, c = l.q, v = 1 - u, A = v * v, B = 2 * v * u, D = u * u, o = sw || 0;
    return project(A * a.x + B * c[0] + D * b.x + (o ? uv[0] * o : 0), A * a.y + B * c[1] + D * b.y + (o ? uv[1] * o : 0), A * a.z + B * c[2] + D * b.z + (o ? uv[2] * o : 0), tmp);
  };
  function step(now) {
    raf = 0; if (dead) return;
    const dt = clamp(now - (last || now), 0, 50); last = now;
    advance(dt, now); sample(dt); draw(now, dt); hud(now, dt);
    if (shown && !document.hidden) raf = requestAnimationFrame(step);
  }
  const wake = () => { if (!raf && !dead && shown && !document.hidden) { last = 0; raf = requestAnimationFrame(step); } };

  function radius(n, nv) { return n.r * (n.has || n.data ? 0.62 + 0.85 * Math.abs(nv) : 1); }
  function screenR(n, nv, sc) { const r = radius(n, nv); return (n.mover ? Math.max(1.1, r * 0.75) : r * 0.8 + 1.6) * Math.min(2.4, sc) * uiK(); }
  const uiK = () => clamp(K * 1.3, 0.8, 1.9);   // keep nodes readable when the graph is small on screen

  function draw(now, dt) {
    if (!W) return;
    cam.yaw += cam.vyaw * dt; cam.pitch = clamp(cam.pitch + cam.vpitch * dt, -1.35, 1.35);
    const damp = Math.pow(0.992, dt); cam.vyaw *= damp; cam.vpitch *= damp;
    if (cam.spin && now - userAt > 3500 && !reduce) cam.yaw += 0.000075 * dt;
    cy = Math.cos(cam.yaw); sy = Math.sin(cam.yaw); cp = Math.cos(cam.pitch); sp = Math.sin(cam.pitch); K = k0 * cam.zoom;
    still += ((mode === "flow" ? 1 : 0) - still) * (dt ? Math.min(1, dt / 450) : 0);
    const flowOn = still > 0.02;
    beat.bpm += ((14 + 60 * activity) - beat.bpm) * Math.min(1, dt / 800);
    const was = beat.phase; beat.phase = (beat.phase + dt * beat.bpm / 60000) % 1;
    if (was < 0.2 && beat.phase >= 0.2) beat.ring = now;
    const pulse = flowOn ? (reduce ? 0.35 : lub(beat.phase)) * still : 0;

    aside += ((picked && W >= 1000 ? 130 : 0) - aside) * (1 - Math.exp(-dt / 300));
    lift += ((picked && W < NARROW ? H * 0.18 : 0) - lift) * (1 - Math.exp(-dt / 300));
    // positions: glide to the layout, then drift
    const glide = 1 - Math.exp(-dt / 420), heads = G.map((g) => g.head), all = [core, ...heads, ...N];
    let gone = false;
    for (const n of all) {
      n.rx += (n.tx - n.rx) * glide; n.ry += (n.ty - n.ry) * glide; n.rz += (n.tz - n.rz) * glide;
      n.life = clamp(n.life + (n.dying ? -dt / 600 : dt / 700), 0, 1); if (n.dying && n.life === 0) gone = true;
      const t = reduce ? 0 : now * n.w, amp = n.amp * (1 - 0.5 * still);
      n.x = n.rx + Math.sin(t + n.ph) * amp; n.y = n.ry + Math.cos(t * 0.83 + n.ph) * amp; n.z = n.rz + Math.sin(t * 0.71 + n.ph * 2) * amp;
      project(n.x, n.y, n.z, n.S);
    }
    if (gone) {
      N = N.filter((n) => !(n.dying && n.life === 0)); const ok = new Set(N); L = L.filter((l) => ok.has(l.a) && ok.has(l.b)); linkById.clear(); L.forEach((l) => linkById.set(l.id, l));
      if (picked && !ok.has(picked)) pick(null); hover = null; relayout(true); panel(); return draw(now, 0);
    }
    for (const l of L) l.q = bend(l.a, l.b);

    ctx.setTransform(DPR, 0, 0, DPR, 0, 0); ctx.clearRect(0, 0, W, H);
    const add = C.blend;

    // soft gas around each group, swelling when an event touches it
    ctx.globalCompositeOperation = add;
    for (const g of G) {
      g.act *= Math.pow(0.9993, dt);
      const vis = Math.max(still, 0.8 * g.act); if (vis < 0.02) continue;
      for (const b of g.blobs) {
        const h = g.head, x = b.n ? (b.n.rx + h.rx) / 2 : h.rx, y = b.n ? (b.n.ry + h.ry) / 2 : h.ry, z = b.n ? (b.n.rz + h.rz) / 2 : h.rz;
        project(x, y, z, tmp);
        const s = b.r * tmp[3] * (1.05 + (reduce ? 0 : 0.1 * Math.sin(now / 2800 + b.ph)) + 0.25 * g.act);
        ctx.globalAlpha = (0.05 + 0.05 * g.base + 0.12 * g.act) * vis * (C.light ? 0.6 : 1) * (focus ? 0.4 : 1);
        blit(sprite(g.col, false), tmp[0], tmp[1], s);   // atlas patch: blit
      }
    }
    // heartbeat glow and ring
    if (flowOn) {
      project(0, 0, 0, tmp);
      const R0 = RADIUS * K * 1.25, s = R0 * (1 + 0.08 * pulse);
      ctx.globalAlpha = (0.05 + 0.11 * pulse) * still * (C.light ? 0.55 : 1); blit(sprite(C.accent, false), tmp[0], tmp[1], s);   // atlas patch: blit
      const age = (now - beat.ring) / 1500;
      if (!reduce && age < 1) {
        ctx.globalCompositeOperation = "source-over"; ctx.globalAlpha = (1 - age) ** 2 * 0.28 * still; ctx.strokeStyle = C.accent; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.ellipse(tmp[0], tmp[1], R0 * age * 0.9, R0 * age * 0.9 * (0.35 + 0.65 * Math.abs(cp)), 0, 0, TAU); ctx.stroke();
      }
    }
    // dust
    ctx.globalCompositeOperation = add;
    for (const g of G) {
      ctx.fillStyle = g.col; ctx.globalAlpha = (focus ? 0.05 : 0.2) * (C.light ? 0.7 : 1) * (1 - 0.45 * still);
      ctx.beginPath(); for (const d of g.dust) { project(g.head.rx + d.x, g.head.ry + d.y, g.head.rz + d.z, tmp); const s = d.s * Math.min(2, tmp[3] / K + 0.2); ctx.rect(tmp[0], tmp[1], s, s); } ctx.fill();   // atlas patch: one fill a group
    }

    // links, one path per colour, strength and sign. Brighter = more active source.
    ctx.globalCompositeOperation = "source-over";
    const paths = new Map();
    for (const l of L) {
      const d = dim(l.a) || dim(l.b), lvl = d ? 0 : focus && !focusG ? 5 : 1 + Math.round(3 * clamp(l.act, 0, 1)), sg = l.sign < 0 ? 1 : 0, key = l.a.g.col + lvl + sg;
      let e = paths.get(key); if (!e) paths.set(key, e = {c: l.a.g.col, lvl, sg, p: new Path2D()});
      project(l.q[0], l.q[1], l.q[2], tmp);
      e.p.moveTo(l.a.S[0], l.a.S[1]); e.p.quadraticCurveTo(tmp[0], tmp[1], l.b.S[0], l.b.S[1]);
    }
    const thin = clamp(Math.sqrt(300 / (L.length || 1)), 0.35, 1);
    for (const e of paths.values()) {
      ctx.globalAlpha = Math.min(0.9, [0.04, 0.13, 0.24, 0.38, 0.55, 0.8][e.lvl] * (e.lvl === 5 || !e.lvl ? 1 : thin) * (C.light ? 1.3 : 1) * (1 + 0.3 * pulse));
      ctx.lineWidth = e.lvl >= 4 ? 1.3 : 0.9; ctx.strokeStyle = e.c; ctx.setLineDash(e.sg ? [4, 4] : []); ctx.stroke(e.p);
    }
    ctx.setLineDash([]);
    // faint spokes from the core to each group title
    ctx.lineWidth = 0.8; ctx.globalAlpha = focus ? 0.03 : 0.12;
    for (const h of heads) { const q = bend(core, h); project(q[0], q[1], q[2], tmp); ctx.strokeStyle = h.g.col; ctx.beginPath(); ctx.moveTo(core.S[0], core.S[1]); ctx.quadraticCurveTo(tmp[0], tmp[1], h.S[0], h.S[1]); ctx.stroke(); }
    // arrow (activates) or bar (inhibits) at the end of the links of the selected node
    if (focus && !focusG) for (const l of L) {
      if (!l.directed || dim(l.a) || dim(l.b) || (l.a !== (picked || hover) && l.b !== (picked || hover))) continue;
      const bx = l.b.S[0], by = l.b.S[1], p = along(l, 0.9), a = Math.atan2(by - p[1], bx - p[0]), rr = screenR(l.b, l.b.nv, l.b.S[3] / K) + 4, x = bx - Math.cos(a) * rr, y = by - Math.sin(a) * rr;
      ctx.globalAlpha = 0.95; ctx.strokeStyle = ctx.fillStyle = l.a.g.col; ctx.lineWidth = 2; ctx.beginPath();
      if (l.sign < 0) { ctx.moveTo(x - Math.sin(a) * 5, y + Math.cos(a) * 5); ctx.lineTo(x + Math.sin(a) * 5, y - Math.cos(a) * 5); ctx.stroke(); }
      else { ctx.moveTo(x, y); ctx.lineTo(x - Math.cos(a - 0.45) * 9, y - Math.sin(a - 0.45) * 9); ctx.lineTo(x - Math.cos(a + 0.45) * 9, y - Math.sin(a + 0.45) * 9); ctx.closePath(); ctx.fill(); }
    }
    ctx.globalCompositeOperation = add;

    // orbit mode: sparks run from source to target, more often where the source is active
    if (!reduce && L.length) {
      const want = Math.round(Math.min(coarse ? 45 : 90, L.length * 0.8) * (1 - still));
      for (let tries = 0; pulses.length < want && tries < 20; tries++) { const l = pickLink(L); if (l) pulses.push({l, t0: now - Math.random() * 900, dur: 1000 + Math.random() * 1800, rev: !l.directed && Math.random() < 0.5}); }
      for (let q = pulses.length - 1; q >= 0; q--) {
        const p = pulses[q], t = (now - p.t0) / p.dur; if (t < 0) continue; if (t >= 1 || !p.l.q) { pulses.splice(q, 1); continue; }
        along(p.l, p.rev ? 1 - t : t); const s = 7 * Math.min(2, tmp[3] / K) * uiK() * (1 - Math.abs(t - 0.5));
        ctx.globalAlpha = (dim(p.l.a) || dim(p.l.b) ? 0.08 : 0.9) * C.glow; blit(sprite(p.l.a.g.col, true), tmp[0], tmp[1], s);   // atlas patch: blit
      }
    }
    // flow mode: currents along the links, each particle with a short tail
    if (flowOn && !reduce) {
      const want = Math.round(Math.min(coarse ? 240 : 480, 60 + L.length * 4) * still);
      for (let tries = 0; flow.length < want && tries < 40; tries++) spawnFlow(now - Math.random() * 1500);
      for (let q = flow.length - 1; q >= 0; q--) {
        const p = flow[q], t = (now - p.t0) / p.dur; if (t >= 1 || !p.l.q || (flow.length > want && Math.random() < 0.02)) { flow.splice(q, 1); continue; }
        if (t < 0) continue;
        const dm = focus && (dim(p.l.a) || dim(p.l.b)); ctx.fillStyle = p.l.a.g.col;
        for (let k = 0; k < 3; k++) {
          const u = Math.max(0, t - k * 0.012), sw = Math.sin(Math.PI * u) * (p.lane + 10 * Math.sin(now / 900 + p.ph + u * 6)); along(p.l, p.rev ? 1 - u : u, sw || 1e-9, p.u);
          const s = (2 - k * 0.45) * clamp(tmp[3] / K, 0.7, 1.8) * uiK(); ctx.globalAlpha = (dm ? 0.06 : 0.7) * (1 - k * 0.3) * Math.sin(Math.PI * t) * still; ctx.fillRect(tmp[0] - s / 2, tmp[1] - s / 2, s, s);
        }
      }
    } else flow.length = 0;
    // swarms: particles orbiting their node; with values, the number shown follows the value
    for (const n of N) {
      if (!n.swarm.length) continue;
      const show = n.has ? Math.ceil(n.swarm.length * Math.abs(n.nv)) : n.swarm.length, dm = dim(n); ctx.fillStyle = colOf(n);
      for (let i = 0; i < show; i++) {
        const p = n.swarm[i]; if (dm && p.band) continue;
        const ca = Math.cos(p.ang) * p.rad, sa = Math.sin(p.ang) * p.rad, b = p.b; project(n.x + b[0] * ca + b[3] * sa, n.y + b[1] * ca + b[4] * sa, n.z + b[2] * ca + b[5] * sa, tmp);
        const s = clamp(1.5 * tmp[3] / K * uiK(), 0.8, 2.8); ctx.globalAlpha = (dm ? 0.05 : 0.3 + p.band * 0.25) * (C.light ? 0.75 : 1) * n.life; ctx.fillRect(tmp[0] - s / 2, tmp[1] - s / 2, s, s);
        if (!reduce) { p.ang += p.sp * dt * (1 - 0.5 * still) * (n.has ? 0.6 + 1.6 * Math.abs(n.nv) : 1); if (Math.random() < 0.015) p.band = (p.band + 1) % 3; }
      }
    }
    // atlas patch: Flow's σ dots, one path a node, as many as its term on the largest; none where it is missing
    if (flowOn && sig && zen()) for (const n of N) {
      const q = n.ssw, lv = q ? sigLevel(n) : null; if (lv === null) continue;
      const show = Math.ceil(q.length * lv), dm = dim(n); if (!show) continue;
      ctx.fillStyle = n.g.col; ctx.globalAlpha = (dm ? 0.06 : 0.5) * (C.light ? 0.75 : 1) * n.life * still; ctx.beginPath();
      for (let i = 0; i < show; i++) {
        const p = q[i], ca = Math.cos(p.ang) * p.rad, sa = Math.sin(p.ang) * p.rad, b = p.b; project(n.x + b[0] * ca + b[3] * sa, n.y + b[1] * ca + b[4] * sa, n.z + b[2] * ca + b[5] * sa, tmp);
        const sz = clamp(1.6 * tmp[3] / K * uiK(), 0.9, 3); ctx.rect(tmp[0] - sz / 2, tmp[1] - sz / 2, sz, sz);
        if (!reduce) p.ang += p.sp * dt * (0.6 + 1.6 * lv);
      }
      ctx.fill();
    }
    // nodes, far to near, with halos
    all.sort((a, b) => b.S[2] - a.S[2]);
    for (const n of all) {
      const [x, y, z, s] = n.S, sc = s / K, title = n.role === "head" || n.role === "core", dm = title ? focus !== null && n.g !== focusG : dim(n), f = depthA(z) * (dm ? 0.15 : 1) * n.life, big = title || n.role === "hub", hot = n === hover || n === picked, col = colOf(n), lvl = n.has ? Math.abs(n.nv) : zen() ? 0 : 1;
      if (n.role === "core" && meta.core === false) continue;
      const fl = n.flash ? Math.max(0, 1 - (now - n.flash) / 1600) : 0;
      if ((big || n.r >= 2.4 || hot) && !(zen() && !title && !hot && zenNone(n))) {   // atlas patch: no value, no glow
        const br = (big || n.has) && !reduce ? 1 + 0.12 * Math.sin(now / 900 + n.ph) * (1 - still) + 0.12 * pulse : 1;
        const g = (radius(n, n.nv) * 5 + (big ? 14 : 4)) * sc * uiK() * br * (hot ? 1.5 : 1) * (1 + fl);
        ctx.globalCompositeOperation = add; ctx.globalAlpha = Math.min(1, f * C.glow * (n.mover ? 0.45 : title ? 0.5 : 0.15 + 0.85 * lvl) * (1 + fl));
        if (zen()) blit(zenHalo(col), x, y, g * ZEN_HALO); else blit(sprite(col, false), x, y, g);   // atlas patch: Zen's halo, blit
        if (n.role === "hub" && !n.has) blit(sprite(col, true), x, y, g * 0.42);
        if (title) {   // slow dashed ring marks the centre of each constellation
          ctx.globalCompositeOperation = "source-over"; ctx.globalAlpha = f * 0.35; ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.setLineDash([2, 6]); ctx.lineDashOffset = reduce ? 0 : -now / 90;
          ctx.beginPath(); ctx.ellipse(x, y, g * 0.6, g * 0.6 * (0.35 + 0.65 * Math.abs(cp)), 0, 0, TAU); ctx.stroke(); ctx.setLineDash([]); continue;
        }
      }
      ctx.globalCompositeOperation = "source-over";
      if (zen() && !n.mover) { zenNode(n, x, y, sc, f, col); continue; }   // atlas patch
      const r = screenR(n, n.nv, sc); shapePath(ctx, n.shape || n.g.shp, x, y, r);
      if (n.mover) { ctx.globalAlpha = f * (n.has ? 0.35 + 0.65 * lvl : 1); ctx.fillStyle = col; ctx.fill(); }
      else {
        ctx.globalAlpha = f; ctx.fillStyle = C.fill; ctx.fill();
        if (n.has) { ctx.globalAlpha = f * (0.08 + 0.92 * lvl); ctx.fillStyle = col; ctx.fill(); } else { ctx.globalAlpha = f * 0.9; ctx.fillStyle = C.light ? C.card : "#f2f9ff"; ctx.fill(); }
        ctx.globalAlpha = f; ctx.lineWidth = 1.5; ctx.strokeStyle = n.g.col; ctx.stroke();
      }
      const obs = n.data ? dataAt(n, tplay) : null;   // measured value: dashed ring; it meets the node's edge when model and data agree
      if (obs !== null) { ctx.globalAlpha = f * 0.95; ctx.strokeStyle = C.t1; ctx.lineWidth = 1.4; ctx.setLineDash([3, 2.5]); shapePath(ctx, n.shape || n.g.shp, x, y, screenR(n, norm(n, obs), sc)); ctx.stroke(); ctx.setLineDash([]); }
    }
    ctx.globalAlpha = 1; labels(heads);
  }

  /* ---------------- labels: nearest and most important first, never overlapping ---------------- */
  let labelMode = "tap";
  function labels(heads) {
    const fs = coarse ? 12.5 : 12, font = "Inter, system-ui, -apple-system, 'Segoe UI', sans-serif", placed = [], sel = picked || hover;
    ctx.textBaseline = "middle"; ctx.textAlign = "left";
    const edge = new Map();
    for (const n of N) { if (dim(n)) continue; const e = edge.get(n.g) || [1e9, -1e9]; e[0] = Math.min(e[0], n.S[1]); e[1] = Math.max(e[1], n.S[1]); edge.set(n.g, e); }
    let list = labelMode === "off" ? (sel ? [sel] : []) : labelMode === "all" || focus ? N.filter((n) => n.tag && !dim(n) && (labelMode === "all" || !n.mover || n === sel)) : [];
    list = list.filter((n) => n !== sel).sort((a, b) => (b.role === "hub") - (a.role === "hub") || a.S[2] - b.S[2]);
    const want = [...(sel ? [sel] : []), ...heads, ...list], max = W < NARROW ? 22 : 90;
    for (const n of want) {
      if (placed.length >= max) break;
      const head = n.role === "head", isSel = n === sel, [sx, sy2, z] = n.S;
      if (head && focus && focusG !== n.g && ![...focus].some((m) => m.g === n.g)) continue;
      if (sx < -40 || sy2 < -20 || sx > W + 40 || sy2 > H + 20) continue;
      const label = String(n.label).slice(0, W < NARROW ? 24 : 34), h = fs + 7;
      ctx.font = head ? `600 ${fs + 1}px ${font}` : `500 ${fs}px ${font}`;
      const w = ctx.measureText(label).width + 12, e = edge.get(n.g), up = head && e ? e[0] - sy2 - 18 : -26, dn = head && e ? e[1] - sy2 + 18 : 26;
      const spots = head ? [[-w / 2, up], [-w / 2, dn], [-w / 2, -26], [14, up], [-w - 14, up], [-w / 2, up - 22], [-w / 2, dn + 22]] : [[10, -13], [10, 13], [-w - 10, -13], [-w - 10, 13]];
      let box = null;
      for (const [dx, dy] of spots) {
        const b = [sx + dx, sy2 + dy - h / 2, w, h]; if (b[0] < 4 || b[0] + w > W - 4 || b[1] < 4 || b[1] + h > H - 4) continue;
        if (!placed.some((p) => b[0] < p[0] + p[2] + 3 && p[0] < b[0] + w + 3 && b[1] < p[1] + p[3] + 2 && p[1] < b[1] + h + 2)) { box = b; break; }
      }
      if (!box) continue;
      placed.push(box); ctx.globalAlpha = (isSel || head ? 1 : 0.35 + 0.65 * depthA(z)) * n.life;
      const ty = box[1] + h / 2 + 0.5;
      if (head) { ctx.lineJoin = "round"; ctx.lineWidth = 4; ctx.strokeStyle = C.light ? "#ffffffe0" : "#000000c0"; ctx.strokeText(label, box[0] + 6, ty); ctx.fillStyle = n.g.col; ctx.fillText(label, box[0] + 6, ty); continue; }
      ctx.strokeStyle = n.g.col; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(sx, sy2); ctx.lineTo(box[0] < sx ? box[0] + w : box[0], ty); ctx.globalAlpha *= 0.6; ctx.stroke(); ctx.globalAlpha /= 0.6;
      ctx.fillStyle = C.card; ctx.beginPath(); ctx.roundRect ? ctx.roundRect(box[0], box[1], w, h, 6) : ctx.rect(box[0], box[1], w, h); ctx.globalAlpha *= 0.86; ctx.fill(); ctx.globalAlpha /= 0.86;
      if (isSel) ctx.stroke(); ctx.fillStyle = C.t1; ctx.fillText(label, box[0] + 6, ty);
    }
    ctx.globalAlpha = 1;
  }

  /* ---------------- panels ---------------- */
  function panelText() {   // atlas patch: the panel's words alone, without rebuilding its lists
    $(".lg-title").textContent = meta.title || "Network"; $(".lg-sub").textContent = meta.subtitle || ""; $(".lg-note").textContent = meta.note || ""; $(".lg-note").hidden = !meta.note;
    cv.setAttribute("aria-label", `3D network: ${meta.title || "graph"}, ${N.length} nodes in ${G.length} groups, ${L.length} links`);
  }
  function panel() {
    panelText();
    const box = $(".lg-groups"); box.textContent = "";
    for (const g of G) {
      const b = document.createElement("button"), c = document.createElement("canvas"), x = c.getContext("2d"); b.type = "button"; c.width = c.height = 42;
      x.fillStyle = g.col; shapePath(x, g.shp, 21, 21, 12); x.fill();
      b.append(c, Object.assign(document.createElement("span"), {textContent: g.label, title: g.label}), Object.assign(document.createElement("small"), {textContent: String(N.filter((n) => n.g === g && !n.dying).length)}));
      b.setAttribute("aria-pressed", String(focusG === g)); b.onclick = () => focusGroup(focusG === g ? null : g); box.append(b);
    }
    const rows = [], icon = (shp) => { const c = document.createElement("canvas"), x = c.getContext("2d"); c.width = 78; c.height = 36; x.strokeStyle = C.t1; x.lineWidth = 3.5; shapePath(x, shp, 39, 18, 11); x.stroke(); return `<img alt="" width="26" height="12" src="${c.toDataURL()}">`; }, line = (d, end) => `<svg viewBox="0 0 26 12"><path d="M1 6H${end === "bar" ? 23 : 18}" stroke="currentColor" stroke-width="1.6" ${d ? 'stroke-dasharray="3 3"' : ""}/>${end === "bar" ? '<path d="M24 1v10" stroke="currentColor" stroke-width="2"/>' : '<path d="M17 1.500l8 4.500-8 4.500z" fill="currentColor"/>'}</svg>`;
    for (const [k, d] of Object.entries(kinds)) if (d.shape && SHAPES.includes(d.shape) && N.some((n) => n.kind === k)) rows.push([icon(d.shape), d.label || k]);
    if (meta.legend) rows.push([`<svg viewBox="0 0 26 12"><circle cx="13" cy="6" r="2.600" fill="currentColor"/><circle cx="13" cy="6" r="4" fill="none" stroke="currentColor"/><circle cx="13" cy="6" r="5.400" fill="none" stroke="currentColor" stroke-width=".900" stroke-dasharray="2 1.500"/></svg>`, meta.legend]);   // atlas patch
    if (!meta.legend && N.some((n) => n.series || n.val !== null)) rows.push([`<svg viewBox="0 0 26 12"><circle cx="5" cy="6" r="2.500" fill="none" stroke="currentColor"/><circle cx="18" cy="6" r="5.200" fill="currentColor"/></svg>`, scaleMode() === "diverging" ? "Size: change. Warm: up, blue: down" : (meta.value && meta.value.norm) === "global" || (meta.value && meta.value.norm) === "group" ? "Size and fill: value" : "Size and fill: value, relative to the node's own peak"]);
    if (!meta.legend && N.some((n) => n.data)) rows.push([`<svg viewBox="0 0 26 12"><circle cx="13" cy="6" r="5" fill="none" stroke="currentColor" stroke-width="1.400" stroke-dasharray="3 2.200"/></svg>`, "Dashed outline: measured data"]);
    if (L.some((l) => l.sign > 0)) rows.push([line(false), (meta.links && meta.links.positive) || "Increases"]);
    if (L.some((l) => l.sign < 0)) rows.push([line(true, "bar"), (meta.links && meta.links.negative) || "Decreases"]);
    if (sigOn()) { rows.push([`<svg viewBox="0 0 26 12"><g fill="currentColor"><rect x="3" y="3" width="2" height="2"/><rect x="10" y="7" width="2" height="2"/><rect x="16" y="2" width="2" height="2"/><rect x="21" y="8" width="2" height="2"/></g></svg>`, sig.dots || "dots: the node's σ term"]); for (const t of sig.legend || []) rows.push([`<svg viewBox="0 0 26 12"><path d="M1 9 6 5l5 2 5-5 9 4" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>`, t]); }   // atlas patch: σ
    if (N.some((n) => n.swarm.length)) rows.push([`<svg viewBox="0 0 26 12"><g fill="currentColor"><rect x="3" y="3" width="2" height="2"/><rect x="10" y="7" width="2" height="2"/><rect x="16" y="2" width="2" height="2"/><rect x="21" y="8" width="2" height="2"/></g></svg>`, meta.particleLabel || "Particles"]);
    $(".lg-key").innerHTML = rows.map(([s, t]) => `<div>${s}<span>${esc(t)}</span></div>`).join(""); $(".lg-key").hidden = !rows.length;
  }
  const unitOf = (n) => n.unit ?? (meta.value && meta.value.unit) ?? "";
  const tfmt = (t) => { const span = T.length > 1 ? T[T.length - 1] - T[0] : 1; return (span > 50 ? Math.round(t) : span > 5 ? t.toFixed(1) : fmt(t)) + (meta.time && meta.time.unit ? " " + meta.time.unit : ""); };
  function what(n) {   // "Phosphosite, NF-kB"; the kind is left out when it only repeats the group's name
    const k = (kinds[n.kind] && kinds[n.kind].label) || n.kind;
    return !k || n.g.label.toLowerCase().startsWith(k.toLowerCase()) ? n.g.label : `${k}, ${n.g.label}`;
  }
  function openCard(n) {
    const into = L.filter((l) => l.b === n && l.directed), out = L.filter((l) => l.a === n && l.directed), both = L.filter((l) => !l.directed && (l.a === n || l.b === n));
    const nb = (h, ls) => ls.length ? `<div class="nbh">${h}</div><div class="nb">${ls.slice(0, 24).map((l) => { const m = l.a === n ? l.b : l.a; return `<button type="button" data-id="${esc(m.id)}">${l.sign < 0 ? "⊣ " : l.sign > 0 ? "→ " : ""}${esc(m.label)}</button>`; }).join("")}${ls.length > 24 ? `<span class="mut">and ${ls.length - 24} more</span>` : ""}</div>` : "";
    card.innerHTML = `<h3>${esc(n.label)}</h3><div class="mut">${esc(what(n))}</div>` + (n.info ? `<p>${esc(n.info)}</p>` : "") +
      (n.attrs ? `<p class="mut">${Object.entries(n.attrs).map(([k, v]) => `${esc(k)}: ${esc(v)}`).join("<br>")}</p>` : "") + `<div class="val"></div>` + (n.series || n.data ? "<canvas></canvas>" + (zen() ? '<div class="mut zkey">solid: as fitted · dashed: your change · dots: measured (± SD)</div>' : "") : "") +
      nb("Acted on by", into) + nb("Acts on", out) + nb("Linked to", both) + '<button type="button" class="x" aria-label="Close">×</button>';
    card.hidden = false; root.classList.add("carded"); card.querySelector(".x").onclick = () => pick(null);
    card.querySelectorAll("[data-id]").forEach((b) => { b.onclick = () => pick(byId.get(b.dataset.id)); });
  }
  function drawCard() {
    const n = picked, val = card.querySelector(".val"); if (!val) return;
    if (zen()) return zenCard(n, val);   // atlas patch
    const obs = dataAt(n, tplay), u = unitOf(n), name = n.valueLabel || (meta.value && meta.value.label) || "Value";
    const html = n.has || n.data ? `<b>${fmt(n.v)}</b> ${esc(u)} <span class="mut">${esc(name)}</span>` + (obs !== null ? `<br><span class="mut">Measured ${fmt(obs)}, interpolated between samples</span>` : "") : "";
    if (val.innerHTML !== html) val.innerHTML = html;
    const c = card.querySelector("canvas"); if (!c) return;
    const w = c.clientWidth, h = c.clientHeight, d = Math.min(2, devicePixelRatio || 1); if (!w) return;
    if (c.width !== Math.round(w * d)) { c.width = Math.round(w * d); c.height = Math.round(h * d); }
    const x = c.getContext("2d"); x.setTransform(d, 0, 0, d, 0, 0); x.clearRect(0, 0, w, h);
    const D = n.data, ts = [...(T.length ? [T[0], T[T.length - 1]] : []), ...(D ? [D.t[0], D.t[D.t.length - 1]] : [])], t0 = Math.min(...ts), t1 = Math.max(...ts);
    let lo = Infinity, hi = -Infinity; const see = (v) => { if (isNum(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } };
    (n.series || []).forEach(see); if (D) D.y.forEach((v, i) => { const s = (D.sd && D.sd[i]) || 0; see(v < 0 ? v - s : Math.max(0, v - s)); see(v + s); }); if (lo === Infinity) return;
    if (lo > 0) lo = 0; if (hi < 0) hi = 0; if (hi === lo) hi = lo + 1;
    x.font = "11px Inter, system-ui, sans-serif"; const l = 8 + Math.max(x.measureText(fmt(hi)).width, x.measureText(fmt(lo)).width), b = h - 18, X = (t) => l + (t - t0) / (t1 - t0 || 1) * (w - l - 6), Y = (v) => b - (v - lo) / (hi - lo) * (b - 8);
    x.strokeStyle = C.line; x.lineWidth = 1; x.beginPath(); x.moveTo(l, 8); x.lineTo(l, b); x.lineTo(w - 4, b); x.stroke();
    x.fillStyle = C.t2; x.textAlign = "right"; x.textBaseline = "middle"; x.fillText(fmt(hi), l - 4, 10); x.fillText(fmt(lo), l - 4, b - 2); x.textBaseline = "alphabetic"; x.textAlign = "left"; x.fillText(tfmt(t0), l, h - 4); x.textAlign = "right"; x.fillText(tfmt(t1), w - 4, h - 4);
    if (n.series) { x.strokeStyle = n.g.col; x.lineWidth = 1.8; x.beginPath(); let pen = false; const st = Math.max(1, Math.floor(T.length / 600)); for (let i = 0; i < T.length; i += st) { const v = n.series[i]; if (!isNum(v)) { pen = false; continue; } pen ? x.lineTo(X(T[i]), Y(v)) : x.moveTo(X(T[i]), Y(v)); pen = true; } x.stroke(); }
    if (D) D.t.forEach((t, i) => { const s = D.sd && D.sd[i], px = X(t), py = Y(D.y[i]); x.strokeStyle = x.fillStyle = C.t1; x.lineWidth = 1; if (s) { x.beginPath(); x.moveTo(px, Math.min(b, Y(D.y[i] - s))); x.lineTo(px, Y(D.y[i] + s)); x.stroke(); } x.beginPath(); x.arc(px, py, 2.6, 0, TAU); x.fill(); });
    if (T.length) { x.strokeStyle = C.t2; x.lineWidth = 1; x.beginPath(); x.moveTo(X(tplay), 6); x.lineTo(X(tplay), b); x.stroke(); }
  }
  function setFocus() {
    const n = picked || hover;
    focus = n ? new Set([n, ...(adj.get(n) || [])]) : focusG ? new Set(N.filter((m) => m.g === focusG)) : null;
  }
  function pick(n) {
    picked = n || null; if (picked) focusG = null; setFocus();
    if (picked) openCard(picked); else { card.hidden = true; root.classList.remove("carded"); }
    root.querySelectorAll(".lg-groups button").forEach((b, i) => b.setAttribute("aria-pressed", String(G[i] === focusG)));
    if (opts.onPick) opts.onPick(picked ? picked.id : null);
  }
  function focusGroup(g) { focusG = g; const f = g; pick(null); focusG = f; setFocus(); root.querySelectorAll(".lg-groups button").forEach((b, i) => b.setAttribute("aria-pressed", String(G[i] === focusG))); }

  /* ---------------- timeline and heartbeat ---------------- */
  const range = $(".lg-track input"), play = $(".lg-time .play"), liveBtn = $(".lg-time .live"), spd = $(".lg-time select");
  function timebar() {
    const was = $(".lg-time").hidden; $(".lg-time").hidden = !T.length; if (was !== !T.length) resize();
    play.innerHTML = playing ? ICON.pause : ICON.play; play.setAttribute("aria-label", playing ? "Pause" : "Play");
    liveBtn.hidden = !live; spd.hidden = live; liveBtn.setAttribute("aria-pressed", String(live && follow)); liveBtn.textContent = live && follow ? "Live" : "Go live"; marks();
  }
  function marks() {
    const tr = $(".lg-track"); tr.querySelectorAll("i").forEach((i) => i.remove()); if (T.length < 2 || live) return;
    for (const e of EV) { const f = (e.t - T[0]) / (T[T.length - 1] - T[0]); if (f < 0 || f > 1) continue; const i = document.createElement("i"); i.style.left = `calc(8px + (100% - 16px) * ${f})`; i.title = e.label || ""; tr.append(i); }
  }
  function setPlaying(v) { playing = v; if (v && live && tplay < T[T.length - 1]) follow = false; if (v && !live && T.length && tplay >= T[T.length - 1]) tplay = T[0]; timebar(); }
  play.onclick = () => setPlaying(!playing);
  liveBtn.onclick = () => { follow = true; playing = true; timebar(); };
  spd.onchange = () => { speed = +spd.value; };
  range.oninput = () => { follow = false; holdUntil = 0; tplay = T[0] + range.value / 1000 * (T[T.length - 1] - T[0]); timebar(); };
  range.onpointerdown = () => { dragT = true; }; on(global, "pointerup", () => { dragT = false; }); on(global, "pointercancel", () => { dragT = false; });
  function hud(now) {
    if (T.length) {
      const f = T.length > 1 ? (tplay - T[0]) / (T[T.length - 1] - T[0]) : 1; if (!dragT) range.value = Math.round(f * 1000);
      const s = tfmt(tplay), k = $(".lg-clock"); if (k.textContent !== s) { k.textContent = s; range.setAttribute("aria-valuetext", s); }
    }
    if (evUntil && now > evUntil) { $(".lg-event").classList.add("off"); evUntil = 0; }
    if (picked) drawCard();
    if (mode !== "flow" || pulseBox.hidden) return;
    const c = pulseBox.querySelector("canvas"), w = 104, h = 28, d = Math.min(2, devicePixelRatio || 1), x = c.getContext("2d"); if (c.width !== w * d) { c.width = w * d; c.height = h * d; }
    x.setTransform(d, 0, 0, d, 0, 0); x.clearRect(0, 0, w, h); const g = x.createLinearGradient(0, 0, w, 0); g.addColorStop(0, C.accent + "00"); g.addColorStop(0.35, C.accent); x.strokeStyle = g; x.lineWidth = 1.6; x.beginPath();
    if (sigOn()) { sigPulse(x, w, h); return; }   // atlas patch: σ(t) and its readout
    for (let i = 0; i <= w; i++) { const ph = ((beat.phase - 1.6 * (1 - i / w)) % 1 + 2) % 1, y = h * 0.62 - ecgAt(ph) * h * 0.5; i ? x.lineTo(i, y) : x.moveTo(i, y); } x.stroke();
    const txt = activity > 0.45 ? "Changing fast" : activity > 0.12 ? "Changing" : "Steady", b = pulseBox.querySelector("b"); if (b.textContent !== txt) b.textContent = txt;
  }

  /** σ(t) over the whole grid, a line only between two values, with the playhead's point; the readout's words (atlas patch) */
  function sigPulse(x, w, h) {
    const u = sig.t, tot = sig.total, n = u.length, t0 = u[0], t1 = u[n - 1], X = (t) => 2 + (t - t0) / (t1 - t0 || 1) * (w - 4), Y = (v) => h - 3 - (sig.maxTotal > 0 ? v / sig.maxTotal : 0) * (h - 6);
    x.strokeStyle = C.accent; x.lineWidth = 1.4; x.beginPath(); let pen = false; const st = Math.max(1, Math.floor(n / 200));
    for (let i = 0; i < n; i += st) { const v = tot[i]; if (!isNum(v)) { pen = false; continue; } pen ? x.lineTo(X(u[i]), Y(v)) : x.moveTo(X(u[i]), Y(v)); pen = true; } x.stroke();
    const v = tot[sigI]; x.fillStyle = C.t1; if (isNum(v)) { x.beginPath(); x.arc(X(u[sigI]), Y(v), 2.4, 0, TAU); x.fill(); } else { x.fillRect(X(u[sigI]) - 0.5, 2, 1, h - 4); }
    const b = pulseBox.querySelector("b"), sm = pulseBox.querySelector("small"), r = sig.readout ? sig.readout(sigI) : "", o = sig.over ? sig.over(sigI) : "";
    if (b.textContent !== r) b.textContent = r; if (sm.textContent !== o) sm.textContent = o;
  }

  /* ---------------- controls ---------------- */
  const store = (k, v) => { try { if (v === undefined) return localStorage.getItem("livegraph-" + k); localStorage.setItem("livegraph-" + k, v); } catch (e) { /* storage may be off */ } return null; };
  const setters = {
    mode(m) { const was = mode; mode = m === "flow" ? "flow" : "orbit"; const has = N.some((n) => n.series) || live || !!sig; pulseBox.hidden = mode !== "flow" || !has; pulseBox.dataset.sigma = String(sigOn()); if (!sigOn()) pulseBox.querySelector("small").textContent = "Heartbeat follows how fast values change"; if (sig && was !== mode) panel(); return mode; },   // atlas patch: σ
    theme(t) { if (opts.lockTheme) t = opts.theme || "midnight"; root.dataset.theme = THEMES.includes(t) ? t : "midnight"; theme(); panel(); return root.dataset.theme; },
    labels(l) { labelMode = ["off", "tap", "all"].includes(l) ? l : "tap"; return labelMode; },
  };
  function set(name, v, save) {
    const got = setters[name](v); root.querySelectorAll(`[data-seg=${name}] button`).forEach((b) => b.setAttribute("aria-checked", String(b.dataset.v === got))); if (save) store(name, got);
    if (save && name === "mode" && opts.onMode) opts.onMode(got);   // atlas patch: the page keeps the mode (its link)
  }
  root.querySelectorAll("[data-seg]").forEach((s) => s.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) set(s.dataset.seg, b.dataset.v, true); }));
  function zoomBy(f, mx = W / 2 + OX, my = H / 2 + OY) {
    const z = clamp(cam.zoom * f, 0.35, 8), s = z / cam.zoom, cx = W / 2 + OX, cy2 = H / 2 + OY;
    cam.px = (mx - cx) - ((mx - cx) - cam.px) * s; cam.py = (my - cy2) - ((my - cy2) - cam.py) * s; cam.zoom = z; userAt = performance.now();
  }
  function home() { Object.assign(cam, HOME, {vyaw: 0, vpitch: 0}); focusGroup(null); }
  const actBtn = (a) => root.querySelector(`[data-act=${a}]`);
  const nativeFs = !!(document.fullscreenEnabled && root.requestFullscreen) && !coarse;
  const syncFs = () => { actBtn("fs").setAttribute("aria-pressed", String(document.fullscreenElement === root || root.classList.contains("fs"))); resize(); };
  const ACT = {
    in: () => zoomBy(1.25), out: () => zoomBy(0.8), reset: home,
    spin: () => { cam.spin = !cam.spin; actBtn("spin").setAttribute("aria-pressed", String(cam.spin)); },
    legend: () => { const h = root.classList.toggle("nolegend"); actBtn("legend").setAttribute("aria-pressed", String(!h)); resize(); },
    fs: () => { if (nativeFs) { document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen().catch(() => { root.classList.toggle("fs"); syncFs(); }); } else { root.classList.toggle("fs"); syncFs(); } },
  };
  Object.keys(ACT).forEach((a) => { actBtn(a).onclick = ACT[a]; }); on(document, "fullscreenchange", syncFs);
  const find = $(".lg-tools input");
  const search = () => { const q = find.value.trim().toLowerCase(); if (!q) return pick(null); const hit = N.find((n) => n.label.toLowerCase() === q || n.id.toLowerCase() === q) || N.find((n) => n.label.toLowerCase().startsWith(q)) || N.find((n) => (n.label + " " + n.id).toLowerCase().includes(q)); find.setCustomValidity(hit ? "" : "No match"); if (hit) pick(hit); };
  find.oninput = search;

  function nearest(x, y, rad) { let best = null, bz = Infinity; for (const n of N) { if (n.dying || !n.life) continue; const [a, b, z, s] = n.S, r = Math.max(rad, screenR(n, n.nv, s / K) + 3); if ((a - x) ** 2 + (b - y) ** 2 < r * r && z < bz) { bz = z; best = n; } } return best; }
  const ptrs = new Map(); let g = null;
  const rel = (ev) => { const r = cv.getBoundingClientRect(); return [ev.clientX - r.left, ev.clientY - r.top]; };
  on(cv, "contextmenu", (ev) => ev.preventDefault());
  on(cv, "pointerdown", (ev) => {
    cv.setPointerCapture(ev.pointerId); ptrs.set(ev.pointerId, rel(ev)); userAt = performance.now(); cam.vyaw = cam.vpitch = 0;
    if (ptrs.size === 1) g = {type: ev.button === 2 || ev.button === 1 || ev.shiftKey ? "pan" : "orbit", start: rel(ev), prev: rel(ev), t: performance.now(), moved: false, px: cam.px, py: cam.py};
    else if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; g = {type: "pinch", d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, z: cam.zoom, mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], px: cam.px, py: cam.py, moved: true}; }
    cv.classList.add("drag");
  });
  on(cv, "pointermove", (ev) => {
    const p = rel(ev);
    if (ptrs.has(ev.pointerId)) {
      ptrs.set(ev.pointerId, p); userAt = performance.now(); if (!g) return;
      if (g.type === "pinch" && ptrs.size === 2) { const [a, b] = [...ptrs.values()]; cam.zoom = clamp(g.z * Math.hypot(a[0] - b[0], a[1] - b[1]) / g.d, 0.35, 8); cam.px = g.px + (a[0] + b[0]) / 2 - g.mid[0]; cam.py = g.py + (a[1] + b[1]) / 2 - g.mid[1]; return; }
      if (ptrs.size !== 1) return;
      const dx = p[0] - g.start[0], dy = p[1] - g.start[1]; if (Math.hypot(dx, dy) > 6) g.moved = true; if (!g.moved) return; tip.hidden = true;
      if (g.type === "pan") { cam.px = g.px + dx; cam.py = g.py + dy; return; }
      const now = performance.now(), mdt = Math.max(8, now - g.t), mx = p[0] - g.prev[0], my = p[1] - g.prev[1];
      cam.yaw += mx * 0.006; cam.pitch = clamp(cam.pitch + my * 0.006, -1.35, 1.35); cam.vyaw = (mx * 0.006) / mdt; cam.vpitch = (my * 0.006) / mdt; g.prev = p; g.t = now; return;
    }
    if (ev.pointerType !== "mouse") return;
    hover = nearest(p[0], p[1], 12); if (!picked) setFocus();
    if (hover && hover !== picked) {
      tip.innerHTML = `<b>${esc(hover.label)}</b><br>${esc(hover.g.label)}${zen() ? zenTip(hover) : hover.has ? `: ${fmt(hover.v)} ${esc(unitOf(hover))}` : ""}`; tip.hidden = false;
      tip.style.left = Math.min(p[0] + 14, W - tip.offsetWidth - 8) + "px"; tip.style.top = Math.min(p[1] + 14, H - tip.offsetHeight - 8) + "px";
    } else tip.hidden = true;
  });
  const endPtr = (ev) => {
    const was = g; ptrs.delete(ev.pointerId);
    if (ptrs.size === 1 && was && was.type === "pinch") { const [q] = [...ptrs.values()]; g = {type: "orbit", start: q, prev: q, t: performance.now(), moved: true}; return; }
    if (ptrs.size) return;
    cv.classList.remove("drag"); tip.hidden = true;
    if (was && !was.moved && ev.type === "pointerup") { const [x, y] = rel(ev); const hit = nearest(x, y, ev.pointerType === "mouse" ? 12 : 24); hit ? pick(hit) : focusGroup(null); }
    if (was && performance.now() - was.t > 80) cam.vyaw = cam.vpitch = 0; g = null;
  };
  on(cv, "pointerup", endPtr); on(cv, "pointercancel", endPtr);
  on(cv, "pointerleave", (ev) => { if (ev.pointerType === "mouse" && !ptrs.size) { hover = null; tip.hidden = true; if (!picked) setFocus(); } });
  on(cv, "wheel", (ev) => { ev.preventDefault(); const [x, y] = rel(ev); zoomBy(Math.exp(-ev.deltaY * 0.0013), x, y); }, {passive: false});
  on(cv, "dblclick", home);
  on(cv, "keydown", (ev) => {
    const k = ev.key;
    if (k === "ArrowLeft") cam.yaw -= 0.12; else if (k === "ArrowRight") cam.yaw += 0.12; else if (k === "ArrowUp") cam.pitch = Math.max(-1.35, cam.pitch - 0.12); else if (k === "ArrowDown") cam.pitch = Math.min(1.35, cam.pitch + 0.12);
    else if (k === "+" || k === "=") zoomBy(1.2); else if (k === "-") zoomBy(1 / 1.2); else if (k === " " && T.length) setPlaying(!playing); else if (k === "0" || k === "Escape") home(); else return;
    ev.preventDefault(); userAt = performance.now();
  });

  // chronosptm atlas patch (CHANGES.md): new values for the same nodes and links (Zen mode, each simulation of your
  // change): series, fitted, data, words, time and meta; the layout, the camera, the playhead and the open card stay
  function setValues(d) {
    T = (d.time || []).slice(); globalMax = 0; G.forEach((g) => { g.max = 0; });
    for (const n of N) { n.series = null; n.data = null; n.max = 0; n.min = Infinity; n.hi = undefined; }
    for (const [id, s] of Object.entries(d.series || {})) { const n = byId.get(id); if (n) { n.series = s.slice(); seenAll(n, s); } }   // atlas patch: seenAll
    for (const [id, s] of Object.entries(d.data || {})) { const n = byId.get(id); if (n) { n.data = s; seenAll(n, s.y); } }
    zenLoad(d);
    setMeta(d.meta || {});
    if (T.length) tplay = clamp(tplay, T[0], T[T.length - 1]);
    timebar(); wake();
  }

  /** new meta (atlas patch): the panel's lists (groups, key) are rebuilt only when more than its words (title, subtitle,
   *  note) changed; words alone are set in place */
  function setMeta(m) {
    if (JSON.stringify(m) === JSON.stringify(meta)) return;
    const rest = (x) => JSON.stringify({...x, title: null, subtitle: null, note: null}), lists = rest(m) !== rest(meta);
    meta = m; if (lists) panel(); else panelText();
  }

  /* ---------------- live connection ---------------- */
  let source = null, retry = 0;
  function connect(url) {
    disconnect();
    const take = (ev) => { let m; try { m = JSON.parse(ev.data); } catch (e) { console.warn("livegraph: message is not JSON", e); return; } update(m); };
    if (/^wss?:/.test(url)) { const ws = new WebSocket(url); source = ws; ws.onmessage = take; ws.onclose = () => { if (source === ws && !dead) retry = setTimeout(() => connect(url), 2000); }; }
    else { source = new EventSource(url); source.onmessage = take; }   // EventSource reconnects by itself
  }
  function disconnect() { clearTimeout(retry); const s = source; source = null; if (s) s.close(); }

  /* ---------------- start ---------------- */
  const ro = new ResizeObserver(resize); ro.observe(root);
  const io = new IntersectionObserver((es) => { shown = es[es.length - 1].isIntersecting; wake(); }); io.observe(root);
  on(document, "visibilitychange", wake);
  root.dataset.theme = opts.theme || (opts.lockTheme ? "" : store("theme")) || "midnight";
  if (root.dataset.theme && !THEMES.includes(root.dataset.theme)) root.dataset.theme = "midnight";
  if (opts.lockTheme) $("[data-seg=theme]").closest(".lg-row").remove();   // atlas patch: no Theme row
  live = !!opts.live; load(graph || {}, false);
  if (el.clientWidth < NARROW) root.classList.add("nolegend");
  set("theme", root.dataset.theme); set("mode", opts.mode || store("mode") || "orbit"); set("labels", opts.labels || store("labels") || "tap");
  actBtn("spin").setAttribute("aria-pressed", String(cam.spin)); actBtn("legend").setAttribute("aria-pressed", String(!root.classList.contains("nolegend")));
  resize(); for (const e of EV) if (T.length && e.t === T[0]) fire(e, performance.now());
  wake(); if (opts.live) connect(opts.live);

  return {
    update, connect, disconnect,
    play: () => setPlaying(true), pause: () => setPlaying(false),
    seek(t) { if (T.length) { follow = false; holdUntil = 0; tplay = clamp(t, T[0], T[T.length - 1]); timebar(); } },
    select: (id) => pick(id == null ? null : byId.get(String(id))), focusGroup: (id) => focusGroup(id == null ? null : gById.get(String(id)) || null),
    setTheme: (t) => set("theme", t), setMode: (m) => set("mode", m), setLabels: (l) => set("labels", l), resize,
    state: () => ({t: tplay, playing, live, follow, mode, nodes: N.length, links: L.length, frames: T.length, picked: picked && picked.id, activity, values: Object.fromEntries(N.map((n) => [n.id, n.v])),
      sigma: sigOn() ? {i: sigI, readout: sig.readout ? sig.readout(sigI) : null, over: sig.over ? sig.over(sigI) : null, dots: Object.fromEntries(N.filter((n) => n.sig).map((n) => [n.id, sigLevel(n)]))} : null,   // atlas patch: σ
      levels: zen() ? zenLevels() : null, card: picked && zen() ? zenRows(picked).map((r) => ({label: r.label, value: r.value})) : null}),   // atlas patch: levels, card
    setValues, setMeta, setSigma,   // atlas patch: setMeta, setSigma
    destroy() { dead = true; cancelAnimationFrame(raf); disconnect(); off.abort(); ro.disconnect(); io.disconnect(); root.remove(); },
  };
}

/** a sprite's size in device pixels, for px wanted (atlas patch): to the pixel up to 48, then in 6 % steps (under 4 % off) */
function spriteSize(px) { return px <= 48 ? Math.max(1, Math.round(px)) : Math.round(48 * Math.pow(1.06, Math.round(Math.log(px / 48) / Math.log(1.06)))); }

global.LiveGraph = {mount, SHAPES, THEMES, version: "1.0.0", spriteSize};   // atlas patch: spriteSize, for its test
})(typeof window !== "undefined" ? window : globalThis);
