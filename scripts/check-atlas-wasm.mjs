#!/usr/bin/env node
// Loads the three atlas-core modules built by scripts/build-atlas-wasm.sh and checks, with no dependencies:
//
// - each module validates (the relaxed one too) and has no imports, and the exports of WASM_ABI.md;
// - atlas_isa() is 0 / 3 / 4, and atlas_set_isa refuses instruction sets the module does not have;
// - the same seeded random inputs (SplitMix64) give bit-identical outputs in every module, and in the SIMD
//   modules also with atlas_set_isa(0) (forced scalar): resample, distances, Frechet, top-k, on valid curves and
//   on invalid values (NaN, infinities, huge values, reversed ranges);
// - the same 200 series give identical change points (out and counts) in all of these, with both penalties, and
//   finite series near ±f64::MAX (differences, range or sum overflowing) give none and do not trap;
// - the same seeded series (lengths 0 to 1000, NaN on either side, padding, infinities, huge values) give
//   bit-identical residual sums of squares and counts (atlas_rss_batch) in all of these, equal to a JavaScript
//   reading of the canonical order (four accumulators by point index mod 4, (a0 + a1) + (a2 + a3), then the tail);
// - the same seeded graphs (1 to 600 nodes, with and without movers, some with nodes on cell boundaries and far
//   outliers, some with infinities, NaN, huge values) give bit-identical force layouts (atlas_force_layout: positions
//   and velocities) in all of these, equal to a JavaScript reading of the canonical order over the spatial grid
//   (cells of side 320, floor(floor(v / 64) / 5) in BigInt; the nodes in cell order, z, y, x, then index; for each
//   node the nodes of the 27 cells around its own in that order, in four accumulators by place mod 4,
//   (a0 + a1) + (a2 + a3), the cut-off as a mask; springs in link order; pull, damping and positions in node order),
//   and the grid leaves out no pair inside the cut-off;
// - the same seeded fluxes (lengths 0 to 10000, six tolerances, at and around atol, below it, near equilibrium,
//   subnormal, huge, not finite) give bit-identical σ terms and bound flags (atlas_sigma_terms) in all of these, equal
//   to a JavaScript reading of the rule with fdlibm's log as src/ln.rs ports it (a negative flux counted as +0; a
//   term that overflows, missing); and seeded terms (1 to 100 pairs, 0 to 1000 times, NaN, infinities, near the
//   largest float64, both signs) bit-identical totals, flags and missing counts (atlas_sigma_total), equal to a
//   JavaScript reading of the canonical order (a term that is not finite is missing and makes the total a lower
//   bound; every term missing, or a sum too large to add up, no total);
// - the error codes of invalid arguments, and that a refused change-point, rss, force or σ call writes nothing.
//
// --bench also times the distance and Frechet kernels, the force layout of INVENTED Zen graphs of 1500 and 200
// nodes (livegraph's 220 iterations), and the σ terms and totals of INVENTED fluxes, in every module and forced
// scalar.
//
// usage: node scripts/check-atlas-wasm.mjs DIR [--bench]
// Exit status 1 on any difference.

import { readFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const dir = args.find((a) => !a.startsWith("--")) ?? ".";
const bench = args.includes("--bench");
const VARIANTS = { scalar: 0, simd128: 3, relaxed: 4 };
const EXPORTS = [
  "memory", "atlas_abi_version", "atlas_alloc_f32", "atlas_free_f32", "atlas_alloc_u32", "atlas_free_u32",
  "atlas_isa", "atlas_set_isa", "atlas_resample", "atlas_distances", "atlas_frechet", "atlas_top_k",
  "atlas_alloc_f64", "atlas_free_f64", "atlas_cp_detect_batch", "atlas_rss_batch", "atlas_force_layout",
  "atlas_alloc_u8", "atlas_free_u8", "atlas_sigma_terms", "atlas_sigma_total",
];

let failures = 0;
const fail = (msg) => {
  failures++;
  if (failures <= 20) console.error(`FAIL ${msg}`);
};

// ---------------------------------------------------------------- SplitMix64
class Rng {
  constructor(seed) {
    this.s = BigInt.asUintN(64, BigInt(seed));
  }
  next() {
    this.s = BigInt.asUintN(64, this.s + 0x9e3779b97f4a7c15n);
    let z = this.s;
    z = BigInt.asUintN(64, (z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n);
    z = BigInt.asUintN(64, (z ^ (z >> 27n)) * 0x94d049bb133111ebn);
    return z ^ (z >> 31n);
  }
  unit() {
    return Number(this.next() >> 40n) / 2 ** 24;
  }
  below(n) {
    return Number(this.next() % BigInt(n));
  }
  pick(xs) {
    return xs[this.below(xs.length)];
  }
}

const f = Math.fround;

// ---------------------------------------------------------------- modules
const modules = {};
for (const [name, code] of Object.entries(VARIANTS)) {
  const path = join(dir, `atlas-core-${name}.wasm`);
  const bytes = readFileSync(path);
  if (!WebAssembly.validate(bytes)) {
    fail(`${name}: ${path} does not validate in this engine`);
    continue;
  }
  const mod = new WebAssembly.Module(bytes);
  const imports = WebAssembly.Module.imports(mod);
  if (imports.length !== 0) fail(`${name}: imports ${JSON.stringify(imports)}`);
  const names = WebAssembly.Module.exports(mod).map((e) => e.name).sort();
  if (JSON.stringify(names) !== JSON.stringify([...EXPORTS].sort())) fail(`${name}: exports ${names}`);
  const x = new WebAssembly.Instance(mod, {}).exports;
  if (x.atlas_abi_version() !== 5) fail(`${name}: abi ${x.atlas_abi_version()}`);
  if (x.atlas_isa() !== code) fail(`${name}: atlas_isa() = ${x.atlas_isa()}, expected ${code}`);
  for (const other of [1, 2, 3, 4, 5, 99]) {
    const has = other === code || (other === 3 && code === 4);
    const rc = x.atlas_set_isa(other);
    if ((rc === 0) !== has) fail(`${name}: atlas_set_isa(${other}) = ${rc}`);
  }
  x.atlas_set_isa(code);
  modules[name] = { x, code };
}
if (Object.keys(modules).length !== 3) {
  console.error(`check-atlas-wasm: ${failures} failure(s)`);
  process.exit(1);
}

// ---------------------------------------------------------------- calls
function put(x, data) {
  const p = x.atlas_alloc_f32(data.length);
  new Float32Array(x.memory.buffer, p, data.length).set(data);
  return p;
}
function putU32(x, data) {
  const p = x.atlas_alloc_u32(data.length);
  new Uint32Array(x.memory.buffer, p, data.length).set(data);
  return p;
}
const bits = (x, p, n) => Array.from(new Uint32Array(x.memory.buffer, p, n));

function resample(x, times, values, r) {
  const [pt, pv, po] = [put(x, times), put(x, values), x.atlas_alloc_f32(r)];
  const rc = x.atlas_resample(times.length, pt, pv, r, po);
  const out = bits(x, po, r);
  x.atlas_free_f32(pt, times.length);
  x.atlas_free_f32(pv, values.length);
  x.atlas_free_f32(po, r);
  return { rc, out };
}

// kernel: "distances" or "frechet"; set: {r, rows, t0, t1, noise}; q: index of the query row in the set
function compare(x, kernel, set, q, s, minOverlap, scaled, timeScale) {
  const n = set.t0.length;
  const ps = [put(x, set.rows), put(x, set.t0), put(x, set.t1), put(x, set.noise)];
  const po = x.atlas_alloc_f32(n);
  const qrow = ps[0] + q * set.r * 4; // the query row inside the rows buffer
  const common = [set.r, qrow, set.t0[q], set.t1[q], set.noise[q], n, ps[0], ps[1], ps[2], ps[3], s, minOverlap,
    scaled ? 1 : 0];
  const rc = kernel === "distances" ? x.atlas_distances(...common, po) : x.atlas_frechet(...common, timeScale, po);
  const out = bits(x, po, n);
  const dist = Array.from(new Float32Array(x.memory.buffer, po, n));
  x.atlas_free_f32(ps[0], set.rows.length);
  for (const p of ps.slice(1)) x.atlas_free_f32(p, n);
  x.atlas_free_f32(po, n);
  return { rc, out, dist };
}

function topK(x, dist, k, excluded) {
  const n = dist.length;
  const [pd, pe] = [put(x, dist), putU32(x, excluded)];
  const [pr, pk] = [x.atlas_alloc_u32(k), x.atlas_alloc_f32(k)];
  const rc = x.atlas_top_k(n, pd, k, pe, excluded.length, pr, pk);
  const out = [...Array.from(new Int32Array(x.memory.buffer, pr, k)), ...bits(x, pk, k)];
  x.atlas_free_f32(pd, n);
  x.atlas_free_u32(pe, excluded.length);
  x.atlas_free_u32(pr, k);
  x.atlas_free_f32(pk, k);
  return { rc, out };
}

// every module and, for the SIMD ones, forced scalar too
function runs(fn) {
  const out = [];
  for (const [name, { x, code }] of Object.entries(modules)) {
    out.push([name, fn(x)]);
    if (code !== 0) {
      x.atlas_set_isa(0);
      out.push([`${name} (forced scalar)`, fn(x)]);
      x.atlas_set_isa(code);
    }
  }
  return out;
}

let checks = 0;
function same(what, results) {
  checks++;
  const [refName, ref] = results[0];
  const want = JSON.stringify(ref);
  for (const [name, got] of results.slice(1)) {
    if (JSON.stringify(got) !== want) fail(`${what}: ${name} differs from ${refName}`);
  }
  return ref;
}

// ---------------------------------------------------------------- inputs
function curve(rng) {
  const n = rng.below(5) === 0 ? 2 : 2 + rng.below(11);
  let t = f(rng.pick([0, -0, rng.unit() * 120 - 60, Math.floor(rng.unit() * 5), rng.unit() * 20000]));
  const scale = rng.pick([0.01, 0.5, 5, 60, 2000]);
  const times = [];
  const values = [];
  for (let j = 0; j < n; j++) {
    times.push(t);
    let step = rng.below(3) === 0 ? scale : (0.01 + 0.99 * rng.unit()) * scale;
    let next = f(t + step);
    while (!(next > t)) next = f(t + (step *= 2));
    t = next;
    values.push(f(rng.pick([0, -0, Math.round(rng.unit() * 6 - 3), rng.unit() * 6 - 3, rng.unit() * 6 - 3])));
  }
  return { times, values };
}

function noise(rng) {
  return rng.below(5) === 0 ? NaN : f(rng.pick([0.05, 0.1, 0.25, 1, 0.01 + 2 * rng.unit()]));
}

// a query (row 0) and candidates: copies, sub-ranges of the query, ranges outside it, unrelated curves
function scene(rng, ref, r, n) {
  const set = { r, rows: [], t0: [], t1: [], noise: [] };
  const push = (times, values, nz) => {
    const { rc, out } = resample(ref, times, values, r);
    if (rc !== 0) throw new Error(`resample rc ${rc}`);
    set.rows.push(...new Float32Array(new Uint32Array(out).buffer));
    set.t0.push(times[0]);
    set.t1.push(times[times.length - 1]);
    set.noise.push(nz);
  };
  const q = curve(rng);
  push(q.times, q.values, noise(rng));
  const [q0, q1] = [set.t0[0], set.t1[0]];
  while (set.t0.length < n) {
    const kind = rng.below(5);
    if (kind === 0) {
      const i = rng.below(set.t0.length);
      set.rows.push(...set.rows.slice(i * r, (i + 1) * r));
      set.t0.push(set.t0[i]);
      set.t1.push(set.t1[i]);
      set.noise.push(rng.below(2) ? set.noise[i] : noise(rng));
    } else if (kind <= 2) {
      const span = q1 - q0;
      const a = f(q0 + span * rng.pick([0, 0, 0.25, 0.5, rng.unit() * 1.5 - 0.5]));
      const b = f(a + span * rng.pick([0.5, 0.49, 0.51, 1, 0.01, 2, rng.unit() * 1.5]));
      const k = 2 + rng.below(6);
      const times = Array.from({ length: k }, (_, j) => f(a + (b - a) * f(j / (k - 1))));
      if (!times.every((t, j) => j === 0 || t > times[j - 1])) continue;
      push(times, times.map(() => f(rng.unit() * 6 - 3)), noise(rng));
    } else if (kind === 3) {
      const span = Math.max(q1 - q0, 1);
      const a = f(rng.below(2) ? q1 + span * 2 * rng.unit() : q0 - 3 * span);
      const b = f(a + span);
      if (!(b > a)) continue;
      push([a, b], [f(rng.unit() * 2 - 1), f(rng.unit() * 2 - 1)], noise(rng));
    } else {
      const c = curve(rng);
      push(c.times, c.values, noise(rng));
    }
  }
  return set;
}

const SPECIALS = [NaN, Infinity, -Infinity, 3e38, -3e38, 1e20, f(2 ** -128), -0, 0];

// ---------------------------------------------------------------- checks
const rng = new Rng(0x5eed_a71a5);
const ref = modules.scalar.x;

for (let c = 0; c < 300; c++) {
  const { times, values } = curve(rng);
  if (c % 4 === 3) values.forEach((_, j) => rng.below(3) === 0 && (values[j] = f(rng.pick(SPECIALS))));
  const r = rng.pick([16, 32, 64, 128]);
  const res = same(`resample ${c}`, runs((x) => resample(x, times, values, r)));
  if (res.rc !== 0) fail(`resample ${c}: rc ${res.rc}`);
}

let comparable = 0;
let total = 0;
for (let c = 0; c < 160; c++) {
  const r = rng.pick([16, 32, 64]);
  const set = scene(rng, ref, r, 1 + rng.below(60));
  const invalid = c % 5 === 4;
  if (invalid) {
    set.rows.forEach((_, i) => rng.below(20) === 0 && (set.rows[i] = rng.pick(SPECIALS)));
    for (let i = 0; i < set.t0.length; i++) {
      const w = rng.below(10);
      if (w === 0) set.t0[i] = rng.pick(SPECIALS);
      if (w === 1) [set.t0[i], set.t1[i]] = [set.t1[i], set.t0[i]];
      if (w === 2) set.noise[i] = rng.pick([0, -1, Infinity]);
    }
  }
  const s = rng.pick([16, 32, 48]);
  const minOverlap = f(rng.pick([0, 0.25, 0.5, 0.5, 1, rng.unit(), ...(invalid ? [NaN, -1] : [])]));
  const scaled = rng.below(2) === 1;
  const ts = f(rng.pick([1, 10, 60, 0.5, 0.1 + 100 * rng.unit()]));
  const q = rng.below(Math.min(2, set.t0.length));
  const d = same(`distances ${c}`, runs((x) => compare(x, "distances", set, q, s, minOverlap, scaled, ts)));
  const fr = same(`frechet ${c}`, runs((x) => compare(x, "frechet", set, q, s, minOverlap, scaled, ts)));
  if (d.rc !== 0 || fr.rc !== 0) fail(`scene ${c}: rc ${d.rc} ${fr.rc}`);
  if (!invalid) {
    comparable += d.dist.filter((v) => !Number.isNaN(v)).length;
    total += d.dist.length;
  }
  const n = set.t0.length;
  for (const k of [0, 1, 5, 20, n + 3]) {
    const excluded = Array.from({ length: n }, (_, i) => i).filter(() => rng.below(6) === 0);
    const tk = same(`top_k ${c} k ${k}`, runs((x) => topK(x, d.dist, k, excluded)));
    if (tk.rc < 0 || tk.rc > k) fail(`top_k ${c}: rc ${tk.rc}`);
  }
}
if (!(comparable > total / 5 && comparable < total)) fail(`${comparable} of ${total} pairs comparable`);

// error codes (WASM_ABI.md)
const errs = same("error codes", runs((x) => {
  const set = { r: 16, rows: new Array(32).fill(0.5), t0: [0, 0], t1: [1, 1], noise: [0.1, 0.1] };
  return [
    resample(x, [0, 1], [0, 1], 24).rc, // 1 resolution
    compare(x, "distances", set, 0, 8, 0.5, true, 1).rc, // 2 grid
    resample(x, [0], [0], 16).rc, // 4 too few knots
    resample(x, [0, 0], [0, 1], 16).rc, // 5 times
    compare(x, "frechet", set, 0, 16, 0.5, true, 0).rc, // 6 time scale
  ];
}));
if (JSON.stringify(errs) !== JSON.stringify([1, 2, 4, 5, 6])) fail(`error codes ${errs}`);

// ---------------------------------------------------------------- change points
const UNTOUCHED = 0xdeadbeef;

// ys: nSeries x n values; out and counts start filled with UNTOUCHED, so that what a call did not write shows
function detect(x, ys, nSeries, n, pen, floor) {
  const cells = nSeries * n;
  const py = x.atlas_alloc_f64(cells);
  const [po, pc] = [putU32(x, new Array(3 * cells).fill(UNTOUCHED)), putU32(x, new Array(nSeries).fill(UNTOUCHED))];
  new Float64Array(x.memory.buffer, py, cells).set(ys);
  const rc = x.atlas_cp_detect_batch(py, nSeries, n, pen, floor, po, pc);
  const out = bits(x, po, 3 * cells);
  const counts = bits(x, pc, nSeries);
  x.atlas_free_f64(py, cells);
  x.atlas_free_u32(po, 3 * cells);
  x.atlas_free_u32(pc, nSeries);
  return { rc, out, counts };
}

// series i of length n: steps with noise, a ramp, a plateau, quantised noise (ties), a constant; a few hold a NaN or
// an infinity
function series(rng, i, n) {
  const levels = 1 + rng.below(5);
  const sd = rng.pick([0, 0.05, 0.5, 2]);
  const scale = rng.pick([1e-6, 1, 1, 1e6]);
  const [a, b] = [rng.below(n), rng.below(n)].sort((p, q) => p - q);
  const step = Array.from({ length: levels }, () => rng.unit() * 8 - 4);
  const y = Array.from({ length: n }, (_, j) => {
    const base = [step[Math.floor((j * levels) / n)], (Math.min(Math.max(j, a), b) - a) / Math.max(b - a, 1) * 4,
      j >= a && j < b ? 3 : 0, Math.round(rng.unit() * 2 - 1), 2.5][i % 5];
    return scale * (i % 5 >= 3 ? base : base + sd * (rng.unit() - 0.5));
  });
  if (i % 23 === 7) y[rng.below(n)] = rng.pick([NaN, Infinity, -Infinity]);
  return y;
}

const cpRng = new Rng(0xc4a_9e5);
let changes = 0;
for (const n of [3, 7, 60, 241]) {
  const nSeries = 50;
  const ys = Array.from({ length: nSeries }, (_, i) => series(cpRng, i, n)).flat();
  for (const pen of [0, 1]) {
    const got = same(`change points n ${n} pen ${pen}`, runs((x) => detect(x, ys, nSeries, n, pen, 0.1)));
    const total = got.counts.reduce((s, c) => s + c, 0);
    if (got.rc !== total) fail(`change points n ${n} pen ${pen}: rc ${got.rc}, ${total} changes counted`);
    if (got.out.slice(3 * total).some((v) => v !== UNTOUCHED)) fail(`change points n ${n} pen ${pen}: wrote past rc`);
    changes += total;
  }
}
if (!(changes > 100)) fail(`${changes} change points: the comparison says too little`);

// finite values near ±f64::MAX: their differences, range or sum overflow, so the noise estimate, the scale or a scaled
// value is not finite; no change, never a trap (src/changepoint/mod.rs detect), beside a series with one change
{
  const M = Number.MAX_VALUE;
  const huge = [[1e308, -1e308, 1e308, -1e308], [M, -M, M, -M, M, -M, M], [-1e308, 0, 1e308],
    [-1e308, -5e307, 0, 5e307, 1e308, 1e308, 1e308], [1e308, 1.7e308, 1e308, 1.7e308, 1e308, 1.7e308],
    [0, 0, 0, M, -M, 0, 0, 0]];
  for (const [i, y] of huge.entries()) {
    const step = y.map((_, j) => (2 * j < y.length ? 0 : 1));
    for (const pen of [0, 1]) {
      for (const floor of [0.1, 0]) {
        let got;
        try {
          got = same(`huge series ${i} pen ${pen} floor ${floor}`, runs((x) => detect(x, [...step, ...y], 2, y.length, pen, floor)));
        } catch (e) {
          fail(`huge series ${i} pen ${pen} floor ${floor}: ${e.message}`);
          continue;
        }
        if (got.counts[1] !== 0 || got.rc !== got.counts[0]) fail(`huge series ${i} pen ${pen} floor ${floor}: counts ${got.counts}, rc ${got.rc}`);
      }
    }
  }
}

const cpErrs = same("change point error codes", runs((x) => {
  const ys = [0, 0, 0, 1, 1, 1];
  const refused = [detect(x, ys, 1, 6, 2, 0.1), detect(x, ys, 1, 6, 0, -1), detect(x, ys, 1, 6, 0, NaN),
    detect(x, ys, 1, 6, 0, Infinity)];
  for (const r of refused) {
    if ([...r.out, ...r.counts].some((v) => v !== UNTOUCHED)) fail(`change points: a refused call (${r.rc}) wrote`);
  }
  // 2^16 series of 2^16 values do not fit the address space; a null pointer for a batch that is not empty
  return [...refused.map((r) => r.rc), x.atlas_cp_detect_batch(0, 65536, 65536, 0, 0.1, 0, 0),
    x.atlas_cp_detect_batch(0, 1, 6, 0, 0.1, 0, 0)];
}));
if (JSON.stringify(cpErrs) !== JSON.stringify([-10, -11, -11, -11, -8, -9])) fail(`change point error codes ${cpErrs}`);

// ---------------------------------------------------------------- distance to measured (rss)
// what a call did not write shows as UNTOUCHED (counts) or as the bits of UNTOUCHED_F64 (sums)
const UNTOUCHED_F64 = new Float64Array(new BigUint64Array([0xdeadbeefdeadbeefn]).buffer)[0];

function rss(x, m, s, nSeries, nPoints) {
  const cells = nSeries * nPoints;
  const [pm, ps] = [x.atlas_alloc_f64(cells), x.atlas_alloc_f64(cells)];
  const [pr, pn] = [x.atlas_alloc_f64(nSeries), putU32(x, new Array(nSeries).fill(UNTOUCHED))];
  new Float64Array(x.memory.buffer, pm, cells).set(m);
  new Float64Array(x.memory.buffer, ps, cells).set(s);
  new Float64Array(x.memory.buffer, pr, nSeries).fill(UNTOUCHED_F64);
  const rc = x.atlas_rss_batch(pm, ps, nSeries, nPoints, pr, pn);
  const sums = Array.from(new BigUint64Array(x.memory.buffer, pr, nSeries), (b) => b.toString(16));
  const n = bits(x, pn, nSeries);
  x.atlas_free_f64(pm, cells);
  x.atlas_free_f64(ps, cells);
  x.atlas_free_f64(pr, nSeries);
  x.atlas_free_u32(pn, nSeries);
  return { rc, sums, n };
}

// the canonical order in JavaScript doubles (IEEE float64, no fused multiply-add); a NaN sum as 0x7ff8000000000000
function rssReference(m, s) {
  const n = m.length;
  const full = n - (n % 4);
  const a = [0, 0, 0, 0];
  let count = 0;
  for (let j = 0; j < full; j++) {
    if (Number.isNaN(m[j]) || Number.isNaN(s[j])) continue;
    const d = m[j] - s[j];
    a[j % 4] = a[j % 4] + d * d;
    count++;
  }
  let total = a[0] + a[1] + (a[2] + a[3]);
  for (let j = full; j < n; j++) {
    if (Number.isNaN(m[j]) || Number.isNaN(s[j])) continue;
    const d = m[j] - s[j];
    total = total + d * d;
    count++;
  }
  const bitsOf = (v) => new BigUint64Array(new Float64Array([Number.isNaN(v) ? NaN : v]).buffer)[0].toString(16);
  return { sum: bitsOf(total), count };
}

const rssRng = new Rng(0x7255_d157);
const RSS_SPECIALS = [Infinity, -Infinity, 1.7976931348623157e308, 1e200, 2.2250738585072014e-308, 5e-324, -0, 0, NaN];
function rssValue(rng) {
  return [() => rng.pick([0, -0]), () => Math.round(rng.unit() * 8 - 4), () => rng.unit() * 1e-6,
    () => rng.unit() * 1e6 - 5e5, () => rng.unit() * 6 - 3][rng.below(5)]();
}
const rssLengths = [...Array.from({ length: 41 }, (_, i) => i), 63, 64, 65, 127, 255, 256, 257, 511, 999, 1000];
let rssCounted = 0;
let rssLeftOut = 0;
for (const [c, nPoints] of rssLengths.entries()) {
  const nSeries = 1 + (nPoints % 5);
  const cells = nSeries * nPoints;
  const specials = c % 3 === 2;
  const m = Array.from({ length: cells }, () => rssValue(rssRng));
  const s = m.map((v) => v + rssValue(rssRng) * 0.1);
  for (let i = 0; i < cells; i++) {
    const w = rssRng.below(14);
    if (w === 0) m[i] = NaN;
    if (w === 1) s[i] = NaN;
    if (w === 2) [m[i], s[i]] = [NaN, NaN];
    if (specials && rssRng.below(4) === 0) m[i] = rssRng.pick(RSS_SPECIALS);
    if (specials && rssRng.below(4) === 0) s[i] = rssRng.pick(RSS_SPECIALS);
  }
  // the last series is shorter: padded with NaN
  if (nSeries > 1) for (let i = cells - rssRng.below(nPoints + 1); i < cells; i++) [m[i], s[i]] = [NaN, NaN];
  const got = same(`rss ${nPoints} points`, runs((x) => rss(x, m, s, nSeries, nPoints)));
  if (got.rc !== 0) fail(`rss ${nPoints} points: rc ${got.rc}`);
  for (let i = 0; i < nSeries; i++) {
    const want = rssReference(m.slice(i * nPoints, (i + 1) * nPoints), s.slice(i * nPoints, (i + 1) * nPoints));
    if (got.sums[i] !== want.sum || got.n[i] !== want.count) {
      fail(`rss ${nPoints} points, series ${i}: ${got.sums[i]} ${got.n[i]}, the canonical order gives ${want.sum} ${want.count}`);
    }
    rssCounted += want.count;
    rssLeftOut += nPoints - want.count;
  }
}
// a comparison that says something: many points of each kind
if (!(rssLeftOut > 500 && rssCounted > rssLeftOut)) fail(`rss: ${rssCounted} counted, ${rssLeftOut} left out`);

const rssErrs = same("rss error codes", runs((x) => {
  // 2^16 series of 2^16 points do not fit the address space; null pointers for a batch that is not empty
  const refused = [x.atlas_rss_batch(0, 0, 65536, 65536, 0, 0), x.atlas_rss_batch(0, 0, 1, 6, 0, 0)];
  // series of no points: a sum of +0.0 and a count of 0 each
  const empty = rss(x, [], [], 3, 0);
  return [...refused, empty.rc, ...empty.sums, ...empty.n];
}));
if (JSON.stringify(rssErrs) !== JSON.stringify([8, 9, 0, "0", "0", "0", 0, 0, 0])) fail(`rss error codes ${rssErrs}`);

// ---------------------------------------------------------------- force layout (Zen mode)
// livegraph's anchors on a golden-angle sphere (viewer.js relayout), x, y, z per group
function forceAnchors(groups, n) {
  const R = groups === 1 ? 0 : 130 + groups * 18 + Math.sqrt(n) * 9;
  const a = [];
  for (let i = 0; i < groups; i++) {
    const y = 1 - (2 * (i + 0.5)) / groups, r = Math.sqrt(1 - y * y), t = i * 2.39996 + 0.6;
    a.push(Math.cos(t) * r * R, y * R * 0.82, Math.sin(t) * r * R);
  }
  return a;
}
const forceSpread = (n) => Math.min(2.4, Math.max(1, Math.sqrt(400 / Math.max(n, 1))));

// an INVENTED graph of n nodes, seeded as the viewer seeds it (the group's anchor +- 90); roles 0 node, 1 mover, 2 hub
function forceGraph(rng, n, movers) {
  const groups = 1 + rng.below(Math.min(Math.max(n, 1), 8));
  const anchors = forceAnchors(groups, n);
  const runs = rng.below(2) === 0;
  const group = Array.from({ length: n }, (_, i) => (runs ? Math.floor((i * groups) / n) : rng.below(groups)));
  const role = Array.from({ length: n }, () => {
    const w = rng.below(10);
    return w === 0 ? 2 : movers && w <= 4 ? 1 : 0;
  });
  const r = role.map((ro) => (ro === 2 ? 7 : ro === 1 ? 2 : rng.below(4) === 0 ? 1 + 9 * rng.unit() : 4));
  const state = [[], [], [], [], [], []];
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) state[k].push(anchors[3 * group[i] + k] + (rng.unit() - 0.5) * 180);
    for (let k = 3; k < 6; k++) state[k].push(rng.below(3) === 0 ? (rng.unit() - 0.5) * 4 : 0);
  }
  if (n > 2 && rng.below(3) === 0) for (let k = 0; k < 3; k++) state[k][1] = state[k][0];
  const links = [];
  for (let l = 0; l < Math.floor((n * 3) / 2); l++) {
    const [a, b] = [rng.below(n), rng.below(n)];
    if (a !== b) links.push(a, b);
  }
  return { n, state, r, role, group, anchors, links, spread: forceSpread(n), alpha: rng.pick([1, 0.6]) };
}

const f64bits = (v) => new BigUint64Array(new Float64Array([Number.isNaN(v) ? NaN : v]).buffer)[0].toString(16);

// the six state arrays after the call, as bits (what a call did not write shows as the input's bits)
function forceLayout(x, g, iters, sizes = {}) {
  const n = sizes.n ?? g.n, ng = sizes.groups ?? g.anchors.length / 3, nl = sizes.links ?? g.links.length / 2;
  const ps = g.state.map((a) => {
    const p = x.atlas_alloc_f64(a.length);
    new Float64Array(x.memory.buffer, p, a.length).set(a);
    return p;
  });
  const pr = x.atlas_alloc_f64(g.r.length);
  new Float64Array(x.memory.buffer, pr, g.r.length).set(g.r);
  const pa = x.atlas_alloc_f64(g.anchors.length);
  new Float64Array(x.memory.buffer, pa, g.anchors.length).set(g.anchors);
  const [prole, pg, pl] = [putU32(x, g.role), putU32(x, g.group), putU32(x, g.links)];
  const rc = x.atlas_force_layout(n, ...ps, pr, prole, pg, ng, pa, nl, pl, g.spread, g.alpha, iters);
  const out = ps.map((p, k) => Array.from(new Float64Array(x.memory.buffer, p, g.state[k].length), f64bits));
  ps.forEach((p, k) => x.atlas_free_f64(p, g.state[k].length));
  x.atlas_free_f64(pr, g.r.length);
  x.atlas_free_f64(pa, g.anchors.length);
  x.atlas_free_u32(prole, g.role.length);
  x.atlas_free_u32(pg, g.group.length);
  x.atlas_free_u32(pl, g.links.length);
  return { rc, out };
}

// a position's cell on one axis, as atlas-core's force::cell: floor(v / 64) (exact) as an i64, saturating, NaN 0,
// then floored by 5
const I64_MAX = (1n << 63n) - 1n, I64_MIN = -(1n << 63n);
function forceCell(v) {
  const q = Math.floor(v / 64);
  const a = Number.isNaN(q) ? 0n : q >= 2 ** 63 ? I64_MAX : q <= -(2 ** 63) ? I64_MIN : BigInt(q);
  const r = a % 5n;
  return a / 5n - (r < 0n ? 1n : 0n);
}

// the canonical order over the grid and livegraph's rules in JavaScript doubles (IEEE float64, no fused
// multiply-add); NaN as 0x7ff8000000000000. Each node's candidates are found by comparing its cell with every other
// node's, in place order: no runs, and no pair computed once for both nodes.
function forceReference(g, iters, seen) {
  const n = g.n;
  const [x, y, z, vx, vy, vz] = g.state.map((a) => a.slice());
  const mover = (i) => g.role[i] === 1, hub = (i) => g.role[i] === 2;
  const max = (a, b) => (a > b ? a : b);
  const nl = g.links.length / 2;
  const xdeg = new Array(n).fill(0);
  for (let l = 0; l < nl; l++) {
    const [a, b] = [g.links[2 * l], g.links[2 * l + 1]];
    if (g.group[a] !== g.group[b]) {
      xdeg[a]++;
      xdeg[b]++;
    }
  }
  for (let it = 0; it < iters; it++) {
    const alpha = (1 - it / iters) * g.alpha;
    const c = Array.from({ length: n }, (_, i) => [forceCell(z[i]), forceCell(y[i]), forceCell(x[i])]);
    const cmp = (a, b) => {
      for (let k = 0; k < 3; k++) if (c[a][k] !== c[b][k]) return c[a][k] < c[b][k] ? -1 : 1;
      return a - b;
    };
    const byPlace = Array.from({ length: n }, (_, i) => i).sort(cmp);
    const place = new Array(n);
    byPlace.forEach((i, p) => (place[i] = p));
    const neighbours = (i, j) => c[i].every((v, k) => v - c[j][k] >= -1n && v - c[j][k] <= 1n);
    const rep = [];
    for (let i = 0; i < n; i++) {
      const acc = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
      for (const j of byPlace) {
        if (j === i) continue;
        const dx = x[i] - x[j], dy = y[i] - y[j], dz = z[i] - z[j];
        const d2 = dx * dx + dy * dy + dz * dz + 0.01;
        if (!neighbours(i, j)) {
          if (d2 <= 90000 && [dx, dy, dz].every(Number.isFinite)) seen.leftOut++;
          continue;
        }
        if (d2 > 90000) {
          seen.far++;
          continue;
        }
        seen.near++;
        if (c[i].some((v, k) => v !== c[j][k])) seen.across++;
        if (Math.abs(x[i]) > 1e5 || Math.abs(y[i]) > 1e5 || Math.abs(z[i]) > 1e5) seen.outliers++;
        const k = mover(i) && mover(j) ? 30 : 90 * g.spread;
        const w = (k * (g.r[i] + g.r[j])) / (d2 * Math.sqrt(d2));
        const q = place[j] % 4;
        acc[0][q] = acc[0][q] + dx * w;
        acc[1][q] = acc[1][q] + dy * w;
        acc[2][q] = acc[2][q] + dz * w;
      }
      rep.push(acc.map((a) => a[0] + a[1] + (a[2] + a[3])));
    }
    for (let i = 0; i < n; i++) {
      vx[i] = vx[i] + rep[i][0] * alpha;
      vy[i] = vy[i] + rep[i][1] * alpha;
      vz[i] = vz[i] + rep[i][2] * alpha;
    }
    for (let l = 0; l < nl; l++) {
      const [a, b] = [g.links[2 * l], g.links[2 * l + 1]];
      const cross = g.group[a] !== g.group[b];
      const want = cross ? 200 : hub(a) !== hub(b) ? 26 + max(g.r[a], g.r[b]) * 2.4 : 34 * g.spread;
      const k = cross ? 0.008 / Math.max(1, xdeg[a], xdeg[b]) : 0.06 / max(1, g.spread);
      const [wa, wb] = [mover(a) ? 1 : 0.4, mover(b) ? 1 : 0.4];
      const dx = x[b] - x[a], dy = y[b] - y[a], dz = z[b] - z[a];
      let d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      d = d > 0 ? d : 1;
      const f = ((d - want) / d) * k * alpha;
      vx[a] = vx[a] + dx * f * wa;
      vy[a] = vy[a] + dy * f * wa;
      vz[a] = vz[a] + dz * f * wa;
      vx[b] = vx[b] - dx * f * wb;
      vy[b] = vy[b] - dy * f * wb;
      vz[b] = vz[b] - dz * f * wb;
    }
    for (let i = 0; i < n; i++) {
      const pull = hub(i) ? 0.03 : 0.018;
      const [ax, ay, az] = g.anchors.slice(3 * g.group[i], 3 * g.group[i] + 3);
      vx[i] = vx[i] + (ax - x[i]) * pull * alpha;
      vy[i] = vy[i] + (ay - y[i]) * pull * alpha;
      vz[i] = vz[i] + (az - z[i]) * pull * alpha;
      vx[i] = vx[i] * 0.6;
      vy[i] = vy[i] * 0.6;
      vz[i] = vz[i] * 0.6;
      x[i] = x[i] + vx[i];
      y[i] = y[i] + vy[i];
      z[i] = z[i] + vz[i];
    }
  }
  return [x, y, z, vx, vy, vz].map((a) => a.map(f64bits));
}

// some nodes on the grid's hard places: on a cell boundary (a multiple of 320) or a float step beside one, and small
// clusters far from everything (1e6 to 1e300, and 2^60, where floats are 256 apart) inside each other's cut-off
const bitsStep = (v, d) => new Float64Array(new BigUint64Array([new BigUint64Array(new Float64Array([v]).buffer)[0] + d]).buffer)[0];
function forceHard(rng, g) {
  for (let i = 0; i < g.n; i++) {
    for (let k = 0; k < 3; k++) {
      if (rng.below(4) !== 0) continue;
      const v = Math.round(g.state[k][i] / 320) * 320 + 0; // + 0: no -0
      const w = rng.below(3);
      g.state[k][i] = w === 0 ? v : w === 1 ? bitsStep(v, 1n) : v === 0 ? -5e-324 : bitsStep(v, -1n);
    }
  }
  const centres = [1e6, -3.7e9, 1e12, 2 ** 60, -(2 ** 62), 1e18, 1e300];
  for (let c = rng.below(3); c > 0; c--) {
    const at = [rng.pick(centres), rng.pick(centres), rng.pick(centres)];
    for (let m = 1 + rng.below(3); m > 0; m--) {
      const i = rng.below(g.n);
      for (let k = 0; k < 3; k++) g.state[k][i] = at[k] + (rng.unit() - 0.5) * 200;
    }
  }
}

const forceRng = new Rng(0xf04c_e1a7);
const FORCE_SPECIALS = [Infinity, -Infinity, 1.7976931348623157e308, 1e300, 5e-324, -0, 0, NaN];
const forceSizes = [...Array.from({ length: 40 }, (_, i) => [i + 1, 1 + ((i + 1) % 7)]), [63, 3], [64, 3], [65, 3],
  [130, 3], [257, 2], [600, 2]];
const forceSeen = { near: 0, far: 0, across: 0, outliers: 0, leftOut: 0 };
let forceNaN = 0;
for (const [c, [n, iters]] of forceSizes.entries()) {
  for (const movers of [false, true]) {
    const g = forceGraph(forceRng, n, movers);
    if (n > 0 && c % 3 !== 0) forceHard(forceRng, g);
    const specials = c % 4 === 3 && movers;
    if (specials) {
      for (let i = 0; i < n; i++) {
        for (let k = 0; k < 6; k++) if (forceRng.below(25) === 0) g.state[k][i] = forceRng.pick(FORCE_SPECIALS);
        if (forceRng.below(30) === 0) g.r[i] = forceRng.pick(FORCE_SPECIALS);
      }
    }
    const got = same(`force ${n} nodes, movers ${movers}`, runs((x) => forceLayout(x, g, iters)));
    if (got.rc !== 0) fail(`force ${n} nodes: rc ${got.rc}`);
    const want = forceReference(g, iters, forceSeen);
    if (JSON.stringify(got.out) !== JSON.stringify(want)) fail(`force ${n} nodes, movers ${movers}: not the canonical order`);
    forceNaN += got.out.flat().filter((b) => b === "7ff8000000000000").length;
  }
}
// a comparison that says something: candidates inside and beyond the cut-off, pairs inside it across cells and far
// out, and NaN outputs where the input had them; and no pair inside the cut-off left out by the grid
const fs = forceSeen;
if (!(fs.near > 100000 && fs.far > 10000 && fs.across > 10000 && fs.outliers > 20 && forceNaN > 50)) {
  fail(`force: ${fs.near} near, ${fs.far} far, ${fs.across} across cells, ${fs.outliers} far out, ${forceNaN} NaN`);
}
if (fs.leftOut !== 0) fail(`force: the grid left out ${fs.leftOut} pairs inside the cut-off`);

const forceErrs = same("force error codes", runs((x) => {
  const g = forceGraph(new Rng(3), 9, true);
  const codes = [];
  const before = JSON.stringify(g.state.map((a) => a.map(f64bits)));
  const refused = (h, sizes) => {
    const r = forceLayout(x, h, 5, sizes);
    if (JSON.stringify(r.out) !== before) fail(`force: a refused call (${r.rc}) wrote`);
    codes.push(r.rc);
  };
  refused({ ...g, role: g.role.map((v, i) => (i === 4 ? 3 : v)) }); // 13: an unknown role
  refused({ ...g, group: g.group.map((v, i) => (i === 2 ? g.anchors.length / 3 : v)) }); // 12: a group with no anchor
  refused({ ...g, links: [...g.links, 0, 9] }); // 12: a link to a node that is not there
  refused(g, { n: 268435456 }); // 8: 2^28 nodes of float64 do not fit one buffer
  // null pointers for a graph that is not empty
  codes.push(x.atlas_force_layout(9, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 1, 5));
  // no node, no group, no link: nothing to do
  codes.push(x.atlas_force_layout(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 220));
  return codes;
}));
if (JSON.stringify(forceErrs) !== JSON.stringify([13, 12, 12, 8, 9, 0])) fail(`force error codes ${forceErrs}`);

// ---------------------------------------------------------------- entropy production rate σ (Zen mode's Flow view)
// fdlibm's log as src/ln.rs ports it (libm 0.2.16's log), read again in JavaScript doubles: the words of x through a
// DataView, the polynomial and the final sum in the order written; every NaN as NaN
const LN2_HI = 6.93147180369123816490e-01, LN2_LO = 1.90821492927058770002e-10;
const LG = [6.666666666666735130e-01, 3.999999999940941908e-01, 2.857142874366239149e-01, 2.222219843214978396e-01,
  1.818357216161805012e-01, 1.531383769920937332e-01, 1.479819860511658591e-01];
const lnView = new DataView(new ArrayBuffer(8));
function lnReference(x) {
  lnView.setFloat64(0, x);
  let hx = lnView.getUint32(0), k = 0;
  const lo = () => lnView.getUint32(4);
  if (hx < 0x00100000 || hx >>> 31 !== 0) {
    if ((hx & 0x7fffffff) === 0 && lo() === 0) return -Infinity;
    if (hx >>> 31 !== 0) return NaN;
    k -= 54;
    x *= 18014398509481984; // 2^54
    lnView.setFloat64(0, x);
    hx = lnView.getUint32(0);
  } else if (hx >= 0x7ff00000) return x;
  else if (hx === 0x3ff00000 && lo() === 0) return 0;
  hx = (hx + (0x3ff00000 - 0x3fe6a09e)) >>> 0;
  k += (hx >>> 20) - 0x3ff;
  lnView.setUint32(0, ((hx & 0x000fffff) + 0x3fe6a09e) >>> 0);
  const m = lnView.getFloat64(0);
  const fr = m - 1, hfsq = 0.5 * fr * fr, s = fr / (2 + fr), z = s * s, w = z * z;
  const t1 = w * (LG[1] + w * (LG[3] + w * LG[5]));
  const t2 = z * (LG[0] + w * (LG[2] + w * (LG[4] + w * LG[6])));
  const r = t2 + t1;
  return s * (hfsq + r) + k * LN2_LO - hfsq + fr + k * LN2_HI;
}
// ln((1 + s) / (1 - s)) = 2s + s R(s^2), the same R
function lnRatioReference(s) {
  const z = s * s, w = z * z;
  const t1 = w * (LG[1] + w * (LG[3] + w * LG[5]));
  const t2 = z * (LG[0] + w * (LG[2] + w * (LG[4] + w * LG[6])));
  return 2 * s + s * (t2 + t1);
}
// the rule of one term (src/sigma.rs): the value and the bound flag; a flux below 0, or -0, counts as +0; a term
// that comes out not finite (an overflow) is missing, as a flux that is not finite makes it
function sigmaTermReference(jf, jr, atol) {
  if (!Number.isFinite(jf) || !Number.isFinite(jr)) return [NaN, 0];
  [jf, jr] = [jf > 0 ? jf : 0, jr > 0 ? jr : 0];
  const d = jf - jr, sum = jf + jr, u = d / sum;
  const [v, b] = jf > atol && jr > atol
    ? [d * (Math.abs(u) < 0.125 && sum < Infinity ? lnRatioReference(u) : lnReference(jf / jr)), 0]
    : jf > atol || jr > atol ? [d * (2 * u), 1] : [0, 0];
  return Number.isFinite(v) ? [v, b] : [NaN, 0];
}
const hex64 = (v) => new BigUint64Array(new Float64Array([Number.isNaN(v) ? NaN : v]).buffer)[0].toString(16);
const fromBits64 = (b) => new Float64Array(new BigUint64Array([BigInt.asUintN(64, b)]).buffer)[0];
const toBits64 = (v) => new BigUint64Array(new Float64Array([v]).buffer)[0];

function sigmaTerms(x, jf, jr, atol) {
  const n = jf.length;
  const [pf, pr, pv, pb] = [x.atlas_alloc_f64(n), x.atlas_alloc_f64(n), x.atlas_alloc_f64(n), x.atlas_alloc_u8(n)];
  new Float64Array(x.memory.buffer, pf, n).set(jf);
  new Float64Array(x.memory.buffer, pr, n).set(jr);
  new Float64Array(x.memory.buffer, pv, n).fill(UNTOUCHED_F64);
  new Uint8Array(x.memory.buffer, pb, n).fill(0xa5);
  const rc = x.atlas_sigma_terms(pf, pr, n, atol, pv, pb);
  const values = Array.from(new BigUint64Array(x.memory.buffer, pv, n), (b) => b.toString(16));
  const flags = Array.from(new Uint8Array(x.memory.buffer, pb, n));
  x.atlas_free_f64(pf, n);
  x.atlas_free_f64(pr, n);
  x.atlas_free_f64(pv, n);
  x.atlas_free_u8(pb, n);
  return { rc, values, flags };
}
function sigmaTotal(x, terms, flags, nPairs, nTimes) {
  const cells = nPairs * nTimes;
  const [pt, pb] = [x.atlas_alloc_f64(cells), x.atlas_alloc_u8(cells)];
  const [po, pob, pm] = [x.atlas_alloc_f64(nTimes), x.atlas_alloc_u8(nTimes), putU32(x, new Array(nTimes).fill(UNTOUCHED))];
  new Float64Array(x.memory.buffer, pt, cells).set(terms);
  new Uint8Array(x.memory.buffer, pb, cells).set(flags);
  new Float64Array(x.memory.buffer, po, nTimes).fill(UNTOUCHED_F64);
  new Uint8Array(x.memory.buffer, pob, nTimes).fill(0xa5);
  const rc = x.atlas_sigma_total(pt, pb, nPairs, nTimes, po, pob, pm);
  const totals = Array.from(new BigUint64Array(x.memory.buffer, po, nTimes), (b) => b.toString(16));
  const any = Array.from(new Uint8Array(x.memory.buffer, pob, nTimes));
  const missing = bits(x, pm, nTimes);
  x.atlas_free_f64(pt, cells);
  x.atlas_free_u8(pb, cells);
  x.atlas_free_f64(po, nTimes);
  x.atlas_free_u8(pob, nTimes);
  x.atlas_free_u32(pm, nTimes);
  return { rc, totals, any, missing };
}
// the canonical order of one time (pair-major terms): pairs p < 4 floor(P / 4) into a[p mod 4], (a0 + a1) + (a2 + a3),
// then the rest in order; a term that is not finite (NaN, ±∞) left out and counted; the flag when any flag is set or a
// term is missing (the total is then a lower bound); every term missing (of at least one pair), or a sum that is not
// finite (too large to add up): no total, NaN, flag 0, the missing terms still counted
function sigmaTotalReference(terms, flags, nPairs, nTimes, t) {
  const full = nPairs - (nPairs % 4);
  const a = [0, 0, 0, 0];
  let missing = 0, any = 0;
  for (let p = 0; p < nPairs; p++) {
    const v = terms[p * nTimes + t];
    if (flags[p * nTimes + t] !== 0) any = 1;
    if (!Number.isFinite(v)) missing++;
    else if (p < full) a[p % 4] = a[p % 4] + v;
  }
  let sum = a[0] + a[1] + (a[2] + a[3]);
  for (let p = full; p < nPairs; p++) {
    const v = terms[p * nTimes + t];
    if (Number.isFinite(v)) sum = sum + v;
  }
  if ((nPairs > 0 && missing === nPairs) || !Number.isFinite(sum)) [sum, any] = [NaN, 0];
  else if (missing > 0) any = 1;
  return { total: hex64(sum), any, missing };
}

const sigmaRng = new Rng(0x51_9a_f1_0e);
const unit53 = (rng) => Number(rng.next() >> 11n) / 2 ** 53;
const logUniform = (rng, lo, hi) => Math.exp(Math.log(lo) + (Math.log(hi) - Math.log(lo)) * unit53(rng));
// an INVENTED flux for a solver tolerance atol: at it, a hair above or below, under it (zeros, negatives), huge or
// subnormal, not finite, small integers, rates of several scales
function sigmaFlux(rng, atol) {
  switch (rng.below(16)) {
    case 0: return atol;
    case 1: return atol > 0 ? fromBits64(toBits64(atol) + 1n) : 5e-324;
    case 2: return atol > 0 ? fromBits64(toBits64(atol) - 1n) : -0;
    case 3: return atol * unit53(rng);
    case 4: return rng.pick([0, -0, -atol, -1e-15, -3]);
    case 5: return rng.pick([1e200, 1e300, 1.7976931348623157e308, 5e-324, 1e-310, 2.2e-308]);
    case 6: return rng.pick([NaN, Infinity, -Infinity]);
    case 7: return Math.round(unit53(rng) * 8);
    case 8: return logUniform(rng, 1e-12, 1e6);
    default: return logUniform(rng, 1e-4, 1e2);
  }
}
const SIGMA_ATOLS = [1e-8, 1e-12, 0, 1e-300, 5e-324, 0.5];
const sigmaLengths = [...Array.from({ length: 41 }, (_, i) => i), 63, 64, 65, 1000, 10000];
const sigmaKinds = { exact: 0, near: 0, bound: 0, zero: 0, missing: 0, negativeSide: 0, overflowed: 0 };
for (const n of sigmaLengths) {
  for (const atol of SIGMA_ATOLS) {
    const jf = [], jr = [];
    for (let i = 0; i < n; i++) {
      const a = sigmaFlux(sigmaRng, atol);
      // a third near equilibrium: within a few percent or a few ulps, or equal
      const w = sigmaRng.below(6);
      const b = w === 0 ? a * (1 + (unit53(sigmaRng) - 0.5) * 0.1)
        : w === 1 && Number.isFinite(a) && a > 0 ? fromBits64(toBits64(a) + BigInt(sigmaRng.below(5)))
        : w === 2 ? a : sigmaFlux(sigmaRng, atol);
      if (sigmaRng.below(2) === 0) [jf[i], jr[i]] = [a, b];
      else [jf[i], jr[i]] = [b, a];
    }
    const got = same(`sigma terms ${n} at atol ${atol}`, runs((x) => sigmaTerms(x, jf, jr, atol)));
    if (got.rc !== 0) fail(`sigma terms ${n} at atol ${atol}: rc ${got.rc}`);
    for (let i = 0; i < n; i++) {
      const [v, b] = sigmaTermReference(jf[i], jr[i], atol);
      if (got.values[i] !== hex64(v) || got.flags[i] !== b) {
        fail(`sigma term (${jf[i]}, ${jr[i]}) at atol ${atol}: ${got.values[i]} ${got.flags[i]}, the rule gives ${hex64(v)} ${b}`);
      }
      const both = jf[i] > atol && jr[i] > atol;
      if (Number.isNaN(v)) {
        sigmaKinds.missing++;
        // finite fluxes whose term overflowed
        if (Number.isFinite(jf[i]) && Number.isFinite(jr[i])) sigmaKinds.overflowed++;
      }
      else if (b === 1) {
        sigmaKinds.bound++;
        if (jf[i] < 0 || jr[i] < 0) sigmaKinds.negativeSide++;
      }
      else if (!both) sigmaKinds.zero++;
      else if (Math.abs((jf[i] - jr[i]) / (jf[i] + jr[i])) < 0.125) sigmaKinds.near++;
      else sigmaKinds.exact++;
    }
  }
}
// a comparison that says something: many terms of each kind, many bounds with a negative side, and overflows
const { negativeSide, overflowed, ...kinds } = sigmaKinds;
if (!Object.values(kinds).every((c) => c > 3000) || negativeSide < 500 || overflowed < 10) {
  fail(`sigma terms: ${JSON.stringify(sigmaKinds)}`);
}

// the totals: terms of many scales and both signs (the order shows in the bits), NaN and infinities among them, and
// terms near the largest float64, two of which overflow a sum
let sigmaLeftOut = 0, sigmaAllMissing = 0, sigmaTooLarge = 0;
const sigmaShapes = [];
for (let p = 0; p <= 13; p++) for (const t of [0, 1, 2, 3, 4, 5, 7, 8, 9, 37]) sigmaShapes.push([p, t]);
sigmaShapes.push([100, 241], [7, 250], [64, 65], [1, 1000]);
for (const [nPairs, nTimes] of sigmaShapes) {
  const cells = nPairs * nTimes;
  const terms = Array.from({ length: cells }, () => {
    const w = sigmaRng.below(12);
    if (w === 0) return NaN;
    if (w === 1) return sigmaRng.pick([Infinity, -Infinity, 0, -0, 1e300, -1e300, 1.7976931348623157e308, -1.7976931348623157e308, 1e308]);
    if (w === 2) return (unit53(sigmaRng) - 0.5) * 1e17;
    return logUniform(sigmaRng, 1e-12, 1e4) * (sigmaRng.below(5) === 0 ? -1 : 1);
  });
  const flags = Array.from({ length: cells }, () => sigmaRng.pick([0, 0, 0, 1, 255]));
  const got = same(`sigma totals ${nPairs} x ${nTimes}`, runs((x) => sigmaTotal(x, terms, flags, nPairs, nTimes)));
  if (got.rc !== 0) fail(`sigma totals ${nPairs} x ${nTimes}: rc ${got.rc}`);
  for (let t = 0; t < nTimes; t++) {
    const want = sigmaTotalReference(terms, flags, nPairs, nTimes, t);
    if (got.totals[t] !== want.total || got.any[t] !== want.any || got.missing[t] !== want.missing) {
      fail(`sigma totals ${nPairs} x ${nTimes}, time ${t}: ${got.totals[t]} ${got.any[t]} ${got.missing[t]}, the canonical order gives ${want.total} ${want.any} ${want.missing}`);
    }
    sigmaLeftOut += want.missing;
    if (nPairs > 0 && want.missing === nPairs) sigmaAllMissing++;
    else if (want.total === hex64(NaN)) sigmaTooLarge++;
  }
}
if (sigmaLeftOut < 1000 || sigmaAllMissing < 50 || sigmaTooLarge < 10) {
  fail(`sigma totals: ${sigmaLeftOut} terms left out, ${sigmaAllMissing} times all missing, ${sigmaTooLarge} too large`);
}

const sigmaErrs = same("sigma error codes", runs((x) => {
  const codes = [];
  // an atol that is not a finite number of at least 0
  for (const atol of [NaN, -1, Infinity]) codes.push(sigmaTerms(x, [1, 2], [2, 1], atol).rc);
  // 2^29 float64 do not fit in a buffer; null pointers for pairs that are not empty
  codes.push(x.atlas_sigma_terms(0, 0, 2 ** 29, 1e-8, 0, 0), x.atlas_sigma_terms(0, 0, 3, 1e-8, 0, 0));
  // 2^16 pairs at 2^16 times do not fit the address space; null pointers
  codes.push(x.atlas_sigma_total(0, 0, 65536, 65536, 0, 0, 0), x.atlas_sigma_total(0, 0, 1, 6, 0, 0, 0));
  // a refused call writes nothing
  const refused = sigmaTerms(x, [1, 2], [2, 1], NaN);
  // no pair: every time +0.0, nothing left out, no bound
  const empty = sigmaTotal(x, [], [], 0, 3);
  return [...codes, ...refused.values, ...refused.flags, empty.rc, ...empty.totals, ...empty.any, ...empty.missing];
}));
const untouched = hex64(UNTOUCHED_F64);
if (JSON.stringify(sigmaErrs) !== JSON.stringify([14, 14, 14, 8, 9, 8, 9, untouched, untouched, 0xa5, 0xa5, 0, "0",
  "0", "0", 0, 0, 0, 0, 0, 0])) fail(`sigma error codes ${sigmaErrs}`);

// ---------------------------------------------------------------- optional timing
if (bench) {
  const r = 64, s = 32, n = 20000;
  const set = { r, rows: [], t0: [], t1: [], noise: [] };
  const brng = new Rng(7);
  for (let i = 0; i < n; i++) {
    const t0 = f(brng.unit() * 10);
    const t1 = f(t0 + 60 + 60 * brng.unit());
    const values = [0, 1, 2].map(() => f(brng.unit() * 4 - 2));
    const out = resample(ref, [t0, f((t0 + t1) / 2), t1], values, r).out;
    set.rows.push(...new Float32Array(new Uint32Array(out).buffer));
    set.t0.push(t0);
    set.t1.push(t1);
    set.noise.push(f(0.1 + brng.unit() * 0.2));
  }
  // the rows stay in the module's memory, as on a page that loaded a pool once
  for (const [name, { x, code }] of Object.entries(modules)) {
    const ps = [put(x, set.rows), put(x, set.t0), put(x, set.t1), put(x, set.noise)];
    const po = x.atlas_alloc_f32(n);
    for (const [kernel, reps] of [["distances", 40], ["frechet", 4]]) {
      const once = (q) => {
        const common = [r, ps[0] + q * r * 4, set.t0[q], set.t1[q], set.noise[q], n, ...ps, s, 0.5, 1];
        const rc = kernel === "distances" ? x.atlas_distances(...common, po) : x.atlas_frechet(...common, 30, po);
        if (rc !== 0) fail(`bench ${name} ${kernel}: rc ${rc}`);
      };
      for (let q = 0; q < reps; q++) once(q); // warm up (the engine tiers up its compiled code)
      const start = performance.now();
      for (let q = 0; q < reps; q++) once(q);
      const sec = (performance.now() - start) / 1000;
      console.log(JSON.stringify({ module: name, isa: code, kernel, rows: n, queries: reps, resolution: r, grid: s,
        pairs_per_s: Math.round((n * reps) / sec), seconds: sec, node: process.version }));
    }
  }

  // the force layout of INVENTED Zen graphs: n nodes in 5 groups, in the parts 1 : 8 : 1 : 2.5 : 2.5 (for 1500, 100
  // kinase hubs, 800 site movers, 100 TF, 250 mRNA, 250 protein), each site linked to 1 or 2 kinases, each mRNA to 1
  // or 2 TFs and to its protein; seeded as the viewer seeds it; livegraph's 220 iterations (for up to 1500 nodes)
  for (const zn of [1500, 200]) {
    const zrng = new Rng(11);
    const sizes = [1, 8, 1, 2.5].map((p) => Math.round((zn * p) / 15));
    sizes.push(zn - sizes.reduce((a, b) => a + b, 0));
    const zanchors = forceAnchors(sizes.length, zn);
    const zgroup = sizes.flatMap((k, g) => new Array(k).fill(g));
    const start = sizes.map((_, g) => sizes.slice(0, g).reduce((a, b) => a + b, 0));
    const zrole = zgroup.map((g) => (g === 0 ? 2 : g === 1 ? 1 : 0));
    const zlinks = [];
    for (let s = 0; s < sizes[1]; s++) for (let k = 0; k < 1 + zrng.below(2); k++) zlinks.push(start[0] + zrng.below(sizes[0]), start[1] + s);
    for (let m = 0; m < sizes[3]; m++) {
      for (let k = 0; k < 1 + zrng.below(2); k++) zlinks.push(start[2] + zrng.below(sizes[2]), start[3] + m);
      zlinks.push(start[3] + m, start[4] + m);
    }
    const zen = {
      n: zn, r: zrole.map((ro) => (ro === 2 ? 7 : ro === 1 ? 2 : 4)), role: zrole, group: zgroup, anchors: zanchors,
      links: zlinks, spread: forceSpread(zn), alpha: 1,
      state: [0, 1, 2].map((k) => zgroup.map((g) => zanchors[3 * g + k] + (zrng.unit() - 0.5) * 180))
        .concat([0, 0, 0].map(() => new Array(zn).fill(0))),
    };
    const iters = Math.max(1, Math.round(220 * Math.min(1, 1500 / zn)));
    // one layout of 1500 nodes takes about a second; smaller ones are repeated for at least half a second
    const times = {};
    let zref = null;
    for (const [name, { x, code }] of Object.entries(modules)) {
      for (const isa of code === 0 ? [0] : [code, 0]) {
        x.atlas_set_isa(isa);
        forceLayout(x, zen, 5); // warm up
        let got, reps = 0;
        const t0 = performance.now();
        do {
          got = forceLayout(x, zen, iters);
          reps++;
        } while (performance.now() - t0 < 500);
        const sec = (performance.now() - t0) / 1000 / reps;
        x.atlas_set_isa(code);
        if (got.rc !== 0) fail(`bench force ${name}: rc ${got.rc}`);
        const bits = JSON.stringify(got.out);
        if (zref === null) zref = bits;
        else if (bits !== zref) fail(`bench force ${name} (isa ${isa}): not the bits of the scalar module`);
        times[`${name}/${isa}`] = sec;
        console.log(JSON.stringify({ module: name, isa, kernel: "force_layout", nodes: zn, links: zlinks.length / 2,
          groups: sizes.length, iterations: iters, repeats: reps, seconds_per_layout: sec,
          ms_per_iteration: (sec * 1000) / iters, node: process.version }));
      }
    }
    const ratio = (a, b) => Math.round((times[b] / times[a]) * 100) / 100;
    console.log(JSON.stringify({ kernel: "force_layout", nodes: zn, iterations: iters,
      simd128_vs_scalar_module: ratio("simd128/3", "scalar/0"), simd128_vs_forced_scalar: ratio("simd128/3", "simd128/0"),
      relaxed_vs_scalar_module: ratio("relaxed/4", "scalar/0") }));
  }

  // σ of INVENTED fluxes: 64 pairs at 1000 times (rates of 1e-4 to 1e2, a tenth of a side at or below atol; the
  // reverse within 25 % of the forward, near equilibrium, or anywhere from a thousandth to a thousand times it), the
  // terms of every pair and the totals of every time; the buffers stay in the module's memory, as on a page that
  // holds a simulation; repeated for at least half a second
  for (const spread of ["near", "far"]) {
    const [np, nt, atol] = [64, 1000, 1e-8];
    const cells = np * nt;
    const srng = new Rng(13);
    const jf = Array.from({ length: cells }, () => (srng.below(10) === 0 ? 0 : logUniform(srng, 1e-4, 1e2)));
    const jr = jf.map((v) => (srng.below(10) === 0 ? 0
      : v * (spread === "near" ? 1 + (unit53(srng) - 0.5) * 0.5 : logUniform(srng, 1e-3, 1e3))));
    const times = {};
    let sref = null;
    for (const [name, { x, code }] of Object.entries(modules)) {
      const [pf, pr, pv, pb] = [x.atlas_alloc_f64(cells), x.atlas_alloc_f64(cells), x.atlas_alloc_f64(cells), x.atlas_alloc_u8(cells)];
      const [po, pob, pm] = [x.atlas_alloc_f64(nt), x.atlas_alloc_u8(nt), x.atlas_alloc_u32(nt)];
      new Float64Array(x.memory.buffer, pf, cells).set(jf);
      new Float64Array(x.memory.buffer, pr, cells).set(jr);
      for (const isa of code === 0 ? [0] : [code, 0]) {
        x.atlas_set_isa(isa);
        const once = () => {
          const a = x.atlas_sigma_terms(pf, pr, cells, atol, pv, pb);
          const b = x.atlas_sigma_total(pv, pb, np, nt, po, pob, pm);
          if (a !== 0 || b !== 0) fail(`bench sigma ${name}: rc ${a} ${b}`);
        };
        for (let i = 0; i < 20; i++) once(); // warm up
        let reps = 0;
        const t0 = performance.now();
        do {
          once();
          reps++;
        } while (performance.now() - t0 < 500);
        const sec = (performance.now() - t0) / 1000 / reps;
        x.atlas_set_isa(code);
        const out = Array.from(new BigUint64Array(x.memory.buffer, po, nt), (b) => b.toString(16)).join();
        if (sref === null) sref = out;
        else if (out !== sref) fail(`bench sigma ${name} (isa ${isa}): not the bits of the scalar module`);
        times[`${name}/${isa}`] = sec;
        console.log(JSON.stringify({ module: name, isa, kernel: "sigma_terms+sigma_total", fluxes: spread, pairs: np,
          times: nt, repeats: reps, seconds_per_call: sec, terms_per_s: Math.round(cells / sec), node: process.version }));
      }
      x.atlas_free_f64(pf, cells);
      x.atlas_free_f64(pr, cells);
      x.atlas_free_f64(pv, cells);
      x.atlas_free_u8(pb, cells);
      x.atlas_free_f64(po, nt);
      x.atlas_free_u8(pob, nt);
      x.atlas_free_u32(pm, nt);
    }
    const ratio = (a, b) => Math.round((times[b] / times[a]) * 100) / 100;
    console.log(JSON.stringify({ kernel: "sigma_terms+sigma_total", fluxes: spread, pairs: np, times: nt,
      simd128_vs_scalar_module: ratio("simd128/3", "scalar/0"), simd128_vs_forced_scalar: ratio("simd128/3", "simd128/0"),
      relaxed_vs_scalar_module: ratio("relaxed/4", "scalar/0") }));
  }
}

if (failures > 0) {
  console.error(`check-atlas-wasm: ${failures} failure(s) in ${checks} checks`);
  process.exit(1);
}
console.log(`check-atlas-wasm: ${checks} checks, 3 modules (+ forced scalar), all outputs bit-identical`);
