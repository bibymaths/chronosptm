# atlas-core WebAssembly ABI (version 5)

`scripts/build-atlas-wasm.sh [OUT_DIR]` (default `target/atlas-wasm/dist`) builds three modules from `crates/atlas-core`
(`src/wasm_abi.rs`):

| file | built with | `atlas_isa()` |
|---|---|---|
| `atlas-core-scalar.wasm` | no SIMD | 0 |
| `atlas-core-simd128.wasm` | `-C target-feature=+simd128` | 3 |
| `atlas-core-relaxed.wasm` | `-C target-feature=+simd128,+relaxed-simd` | 4 |

All three give the same bits for the same inputs, the same change points, the same residual sums of squares, the
same force layouts and the same σ terms and totals (`scripts/check-atlas-wasm.mjs` checks all of them), so a page may load the first one that
`WebAssembly.validate` accepts, in the order relaxed, simd128, scalar, and show the same numbers on every engine. A module has **no imports**: instantiate it with `new WebAssembly.Instance(module, {})`. It exports its
`memory` and the functions below; there is no generated JavaScript glue.

## Conventions

- Pointers and lengths are `usize`, a wasm `i32` (pass JavaScript numbers). Lengths count elements, not bytes.
- Every buffer is allocated by the module: `atlas_alloc_f32(n)` / `atlas_alloc_u32(n)` return a pointer to `n`
  zeroed 4-byte elements, `atlas_alloc_f64(n)` to `n` zeroed 8-byte elements, `atlas_alloc_u8(n)` to `n` zeroed
  bytes, freed with `atlas_free_f32(p, n)` / `atlas_free_u32(p, n)` / `atlas_free_f64(p, n)` / `atlas_free_u8(p, n)`
  and the same `n`. Fill and read them through `new Float32Array(memory.buffer, p, n)` (or `Float64Array`,
  `Uint32Array`, `Int32Array`, `Uint8Array`). An allocation can grow the
  memory, which detaches earlier views: make views after the last allocation.
- A length of 0 needs no buffer (any pointer, 0 included). A null or misaligned pointer for a non-empty buffer
  returns code 9.
- For the similarity kernels times are minutes, float32. A NaN noise means unknown. Every NaN an output holds is
  `0x7fc00000`; in a float64 output (`atlas_rss_batch`, `atlas_force_layout`, `atlas_sigma_terms`,
  `atlas_sigma_total`), `0x7ff8000000000000`.
- The kernels and their exact arithmetic are `atlas/FORMAT.md`, "The kernels (atlas-core), exactly", and the
  module documentation of `src/lib.rs` (the definition of min, max and clamp).

## Return codes

| code | meaning |
|---|---|
| 0 | success |
| 1 | R (`r`) is not a multiple of 16 of at least 16 |
| 2 | S (`s`) is not a multiple of 16 of at least 16 |
| 3 | lengths do not agree |
| 4 | a curve to resample has fewer than 2 knots |
| 5 | the knot times are not finite and strictly increasing |
| 6 | `time_scale` is not a finite number above 0 |
| 7 | the instruction set is unknown or not in this module |
| 8 | too large: more than `u32` candidate rows or `i32::MAX` row values; for change points, a series of more than `i32::MAX` points, a batch whose buffers would not fit in the address space, or more changes than an `i32` counts; for `atlas_rss_batch`, `atlas_force_layout`, `atlas_sigma_terms` and `atlas_sigma_total`, buffers that would not fit in the address space |
| 9 | a null or misaligned pointer for a non-empty buffer |
| 10 | unknown penalty (`pen` is neither 0 nor 1) |
| 11 | `floor` is not a finite number of at least 0 |
| 12 | an index out of range: a node's group without an anchor, or a link to a node that is not there |
| 13 | unknown role (a `role` that is not 0, 1 or 2) |
| 14 | `atol` of `atlas_sigma_terms` is not a finite number of at least 0 |

`atlas_top_k` returns the number of neighbours found (0..=k), and `atlas_cp_detect_batch` the number of changes, or
minus one of these codes. `atlas_rss_batch`, `atlas_force_layout`, `atlas_sigma_terms` and `atlas_sigma_total` return 0
or the code.

## Functions

```text
atlas_abi_version() -> u32                       5 (4 had no σ kernels and no byte buffers, 3 no
                                                 atlas_force_layout, 2 no atlas_rss_batch)
atlas_alloc_f32(n) -> *mut f32                   n zeroed float32
atlas_free_f32(p, n)
atlas_alloc_u32(n) -> *mut u32                   n zeroed u32 (also for i32 outputs)
atlas_free_u32(p, n)
atlas_alloc_f64(n) -> *mut f64                   n zeroed float64
atlas_free_f64(p, n)
atlas_alloc_u8(n) -> *mut u8                     n zeroed bytes (the σ kernels' bound flags)
atlas_free_u8(p, n)
atlas_isa() -> u32                               the instruction set in use: 0 scalar, 3 simd128, 4 relaxed
atlas_set_isa(code: u32) -> i32                  0, or 7 if `code` is not in this module
```

`atlas_set_isa(0)` makes a SIMD module run its scalar kernels (for tests and comparisons); `atlas_set_isa(3)` in
the relaxed module runs simd128. The setting holds for the instance until changed. Codes 1 (AVX2) and 2 (NEON)
exist only natively.

```text
atlas_resample(n, times: *const f32, values: *const f32, r, out: *mut f32) -> i32
```

Resamples one curve of `n` knots onto `r` points over its own range; `out` receives `r` float32. The times must be
finite and strictly increasing, `n >= 2`.

```text
atlas_distances(r, q_row: *const f32, q_t0: f32, q_t1: f32, q_noise: f32,
                n, rows: *const f32, t0: *const f32, t1: *const f32, noise: *const f32,
                s, min_overlap: f32, scaled: u32, out: *mut f32) -> i32
```

Distances of the query row (`r` values over `q_t0..=q_t1`, noise `q_noise`) to `n` candidate rows (`rows`, `n × r`
row-major, with `t0`, `t1`, `noise` of `n` each) on the shared grid of `s` points; `out` receives `n` float32, NaN
where the pair is not comparable. `scaled` is 1 for a scaled pool (divide by `sqrt(q_noise² + noise²)`), 0
otherwise. `q_row` may point into `rows` (the query is then one of the candidates, with its own distance to itself;
leave it out in `atlas_top_k`). `out` must not overlap an input.

```text
atlas_frechet(r, q_row, q_t0, q_t1, q_noise, n, rows, t0, t1, noise, s, min_overlap, scaled,
              time_scale: f32, out: *mut f32) -> i32
```

Discrete Fréchet distance with time, same arguments as `atlas_distances` and `time_scale` (minutes, chosen by the
user, > 0) before `out`.

```text
atlas_top_k(n, distances: *const f32, k, excluded: *const u32, n_excluded,
            out_rows: *mut i32, out_dist: *mut f32) -> i32
```

The `k` smallest of `n` distances, ties broken by the lower row; NaN distances and the `n_excluded` rows listed in
`excluded` (any order, duplicates allowed) are left out. `out_rows` (allocate with `atlas_alloc_u32`, read as
`Int32Array`) and `out_dist` receive `k` values each in ascending order, padded with -1 and NaN; the return value is
how many were found.

```text
atlas_cp_detect_batch(ys: *const f64, n_series, n, pen: u32, floor: f64,
                      out: *mut u32, counts: *mut u32) -> i32
```

Change points in the mean of `n_series` series of `n` values each (`ys`, `n_series × n` row-major), by the cpdust
detector (`src/changepoint/mod.rs`). `pen` is 0 for MBIC, 1 for BIC; `floor` (at least 0; the page uses 0.1) is the
least noise SD assumed, as a fraction of each series' range. `counts` (`n_series` u32) receives the number of changes
of each series; `out` (room for `3 × n_series × n` u32) the changes as `(at, from, to)` triples, in series order:
`at` is the first index after the change, `from..to` the indices it spans. The return value is the total number of
changes; only that many triples are written. On an error nothing is written. A series of fewer than 3 values or with
a value that is not finite has no change; nor has a series whose noise estimate is not finite (two consecutive values
near ±`f64::MAX` whose difference overflows), whose scale is not finite (a range that overflows) or whose centred and
scaled values are not all finite (a sum that overflows): such finite values give no change, never a trap. With
`n_series` = 0 or `n` = 0 there is no series: nothing is written and 0 is returned.

The three modules give the same `out` and `counts`, and so does a native build (scalar, AVX2 or NEON): every logarithm
of the costs (β, the MBIC length terms, the pruning bounds) is atlas-core's port of libm's `log` (`src/ln.rs`), not the
platform's, so the costs have the same bits in every build (`tests/changepoint.rs` pins them, natively and on
wasm32).

```text
atlas_rss_batch(measured: *const f64, simulated: *const f64, n_series, n_points,
                out_rss: *mut f64, out_n: *mut u32) -> i32
```

The residual sum of squares of `n_series` series of `n_points` values each (`measured` and `simulated`, both
`n_series × n_points` float64 row-major, from `atlas_alloc_f64`): the distance to the measured data
(`src/rss.rs`, `atlas/FORMAT.md` "Distance to measured"). A series shorter than `n_points` is padded with NaN. A NaN
on either side is missing: that point is left out and not counted (the page counts why it is missing). `out_rss`
(`n_series` float64) receives `Σ (measured − simulated)²` over the other points, `out_n` (`n_series` u32, from
`atlas_alloc_u32`) how many they are. A series of no point, or of nothing but missing points, gives +0.0 and 0. On an
error nothing is written.

The order is fixed, and it is the definition (the scalar kernel): the points `j < 4 · ⌊n_points / 4⌋` go to four
accumulators by `j mod 4` (each from +0.0, in increasing j), which are combined as `(a0 + a1) + (a2 + a3)`; the
remaining points are then added in index order. IEEE float64, no fused multiply-add. simd128 and relaxed SIMD hold
the four accumulators in two `f64x2` (relaxed SIMD differs only in a lane select on comparison masks), and give the
same bits as the scalar module; so do AVX2 and NEON natively. A sum that is NaN (`∞ − ∞` at a point) is
`0x7ff8000000000000`.

```text
atlas_force_layout(n, x: *mut f64, y: *mut f64, z: *mut f64, vx: *mut f64, vy: *mut f64, vz: *mut f64,
                   r: *const f64, role: *const u32, group: *const u32,
                   n_groups, anchors: *const f64, n_links, links: *const u32,
                   spread: f64, alpha: f64, iters: u32) -> i32
```

The force layout of Zen mode (`src/force.rs`): `iters` iterations of the livegraph viewer's `relayout` on `n` nodes,
in 3D. `x`, `y`, `z`, `vx`, `vy`, `vz` (`n` float64 each, from `atlas_alloc_f64`) hold the positions the viewer
seeded and the velocities (the viewer passes 0), and receive the result. `r` (`n` float64) is each node's radius,
`role` (`n` u32) its role: 0 node, 1 mover, 2 hub; `group` (`n` u32) its group, an index into `anchors`
(`n_groups × 3` float64: each group's x, y, z, the point its nodes are pulled toward). `links` (`n_links × 2` u32)
are the springs, the source and target node of each. `spread` is livegraph's `clamp(√(400 / n), 1, 2.4)`; `alpha` is
where alpha starts (1, or 0.6 for a warm layout), falling as `(1 − it / iters) · alpha` over the iterations.
`iters` = 0 writes the start back. On an error nothing is written.

Each iteration: every two nodes with `d² + 0.01` not above 90000 repel (strength 30 between two movers, `90 · spread`
otherwise, times their radii, over `d²`); then the springs, in link order (rest length 200 and stiffness
`0.008 / max(1, links between groups at either end)` between groups; within a group, `26 + 2.4 · max r` between a hub
and a node that is not one, else `34 · spread`, and stiffness `0.06 / max(1, spread)`; a mover follows fully, any
other node by 0.4); then, in node order, the pull toward the group's anchor (0.03 for a hub, 0.018 otherwise), the
damping 0.6 and the positions. The exact expressions are the module documentation of `src/force.rs`.

The order is fixed, and it is the definition (the scalar kernel), over a spatial grid. Each iteration puts every node
in a cubic cell of side 320 by its position at the start of the iteration, `⌊v / 320⌋` on each axis, computed
exactly as `⌊⌊v / 64⌋ / 5⌋` (an i64, saturating beyond ±2⁶³; NaN is 0). The nodes are numbered in cell order (cell z,
then y, then x, then index: a node's place). The candidates of node i are the nodes of the 27 cells around its own (z,
y and x each −1, 0, +1), i left out, in increasing place: the cells visited z, then y, then x, each −1, 0, +1, and the
nodes within a cell in index order. Their repulsion terms go to four accumulators per axis by the candidate's
`place mod 4` (each from +0.0, in increasing place), combined as `(a0 + a1) + (a2 + a3)`; a candidate beyond the
cut-off adds nothing. Unlike `atlas_rss_batch`, there is no separate tail: every candidate goes to accumulator
`place mod 4`, the padding is masked. Every pair inside the cut-off is in neighbouring cells (two nodes within it are
less than 320 apart on every axis), so the grid leaves none out; a node with a NaN coordinate repels only the nodes of
the cells around cell 0 on that axis. Cells are looked up in a sorted list of the cells that hold a node, so far
outliers allocate nothing. IEEE float64, `sqrt` (no `hypot`), no fused multiply-add. simd128 and relaxed SIMD hold
the four accumulators of an axis in two `f64x2`, lane q for the places ≡ q (mod 4), and add +0.0 for the candidates
left out; they give the same bits as the scalar module, and so do AVX2 and NEON natively. This need not equal
livegraph's own JavaScript loop, nor the plain sum over every pair, bit for bit: it gives their forces within
rounding. Every NaN the outputs hold is `0x7ff8000000000000`.

```text
atlas_sigma_terms(jf: *const f64, jr: *const f64, n, atol: f64, out_value: *mut f64, out_bound: *mut u8) -> i32
atlas_sigma_total(terms: *const f64, bound: *const u8, n_pairs, n_times,
                  out_total: *mut f64, out_bound: *mut u8, out_missing: *mut u32) -> i32
```

The entropy production rate σ of Zen mode's Flow view (`src/sigma.rs`, `atlas/FORMAT.md` "Entropy production rate
σ"): every reaction of the models is one-way, opposite reactions are paired (`knobs.json` `reaction_pairs`), and σ is
the sum over the pairs of `(J⁺ − J⁻) · ln(J⁺ / J⁻)`, in k_B times the reactions' rate unit (`fluxes.json`).

`atlas_sigma_terms` computes one term per element of the fluxes `jf` (J⁺) and `jr` (J⁻), `n` float64 each, with the
solver's absolute tolerance `atol`; `out_value` (`n` float64) receives the terms, `out_bound` (`n` bytes, from
`atlas_alloc_u8`) 1 where the term is a lower bound, else 0. A finite flux below 0 (or −0.0) counts as +0.0: it is at
or below `atol`, and a one-way reaction's rate is never negative. With `d = jf − jr` and `u = d / (jf + jr)` of those:

- either flux not finite: missing, `0x7ff8000000000000` (never 0), flag 0;
- both above `atol`: `d · ln(jf / jr)`; for `|u| < 1/8` with `jf + jr` finite, the log is `2u + u · R(u²)`
  (fdlibm's series, the R of the log below), else the portable log of `jf / jr`;
- exactly one at or below `atol`: the lower bound `d · (2u)`, `2 (jf − jr)² / (jf + jr)`, flag 1;
- both at or below `atol`: +0.0, flag 0;
- a term that comes out not finite (+∞: the ratio, its log or the product overflowed, for fluxes near 10³⁰⁸ or
  10³⁰⁸ apart, J⁺ = 1e300 against J⁻ = 1e-10, say): missing, `0x7ff8000000000000`, flag 0. No term is ±∞.

The log is `src/ln.rs`, a port of fdlibm's `__ieee754_log` (libm 0.2.16's `log`: range reduction to [√½, √2) on the
words of x, `s = f / (2 + f)`, its polynomial, the final sum in the order written), so it gives the same bits in every
module and natively; a platform log (`Math.log`) need not. The computed bound is never above the computed exact term of
the same two fluxes where both are present, and no term is below 0.

`atlas_sigma_total` sums the terms of each of `n_times` times over `n_pairs` pairs: `terms` (float64) and `bound`
(bytes) are `n_pairs × n_times`, pair-major (`terms[p · n_times + t]`, one series per pair, as `atlas_sigma_terms`
writes them for pair-major fluxes). `out_total` (`n_times` float64) receives each time's sum, `out_missing`
(`n_times` u32) the number of missing terms left out of it (a term that is not finite: NaN, or ±∞ from terms
`atlas_sigma_terms` does not write), `out_bound` (`n_times` bytes) 1 when the sum is a lower bound of σ: a term is
missing (a missing term is never counted as zero; every term is at least 0, so the sum of the others is a lower
bound), or any of its terms is a bound. A time whose every term is missing has no total: `0x7ff8000000000000`, flag 0.
A sum that is not finite (finite terms whose sum overflows, near 10³⁰⁸, or `∞ − ∞` between the accumulators) is
missing too, though its terms are not: `0x7ff8000000000000`, flag 0, the missing terms still counted (fewer than
`n_pairs`: too large to add up). With no pair (`n_pairs` 0) every total is +0.0, flag 0, nothing missing. On an error
neither writes anything.

The order of a time's sum is fixed, and it is the definition (the scalar kernel): the terms of the pairs
`p < 4 · ⌊n_pairs / 4⌋` go to four accumulators by `p mod 4` (each from +0.0, in increasing p), combined as
`(a0 + a1) + (a2 + a3)`; the remaining pairs are then added in increasing p. IEEE float64, no fused multiply-add.
simd128 and relaxed SIMD compute 4 terms, or 4 times, at once in two `f64x2` (a missing term adds +0.0, which changes
no sum: an accumulator is never −0.0), and give the same bits as the scalar module; so do AVX2 and NEON natively.
What a missing term makes of a total (the flag, and NaN when every term is missing or the sum is too large) is one
pass shared by every instruction set.

## Example

```js
const module = new WebAssembly.Module(bytes);          // bytes of atlas-core-relaxed.wasm, say
const x = new WebAssembly.Instance(module, {}).exports;
const r = 64, s = 32, n = rows.length / r;             // rows: Float32Array of one pool from rows-NNNN.f32
const put = (a) => { const p = x.atlas_alloc_f32(a.length); new Float32Array(x.memory.buffer, p, a.length).set(a); return p; };
const [pr, p0, p1, pn] = [put(rows), put(t0), put(t1), put(noise)];
const out = x.atlas_alloc_f32(n);
const q = 17;                                          // the query's row in the pool
const rc = x.atlas_distances(r, pr + q * r * 4, t0[q], t1[q], noise[q], n, pr, p0, p1, pn, s, 0.5, 1, out);
const d = new Float32Array(x.memory.buffer, out, n).slice();
x.atlas_free_f32(out, n);
```
