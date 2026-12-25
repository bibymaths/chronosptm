#!/usr/bin/env node
// Loads the three atlas-core modules built by scripts/build-atlas-wasm.sh and checks, with no dependencies:
//
// - each module validates (the relaxed one too) and has no imports, and the exports of WASM_ABI.md;
// - atlas_isa() is 0 / 3 / 4, and atlas_set_isa refuses instruction sets the module does not have;
// - the same seeded random inputs (SplitMix64) give bit-identical outputs in every module, and in the SIMD
//   modules also with atlas_set_isa(0) (forced scalar): resample, distances, Frechet, top-k, on valid curves and
//   on invalid values (NaN, infinities, huge values, reversed ranges);
// - the error codes of invalid arguments.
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
  if (x.atlas_abi_version() !== 1) fail(`${name}: abi ${x.atlas_abi_version()}`);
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
}

if (failures > 0) {
  console.error(`check-atlas-wasm: ${failures} failure(s) in ${checks} checks`);
  process.exit(1);
}
console.log(`check-atlas-wasm: ${checks} checks, 3 modules (+ forced scalar), all outputs bit-identical`);
