# atlas-core WebAssembly ABI (version 1)

`scripts/build-atlas-wasm.sh [OUT_DIR]` (default `target/atlas-wasm/dist`) builds three modules from `crates/atlas-core`
(`src/wasm_abi.rs`):

| file | built with | `atlas_isa()` |
|---|---|---|
| `atlas-core-scalar.wasm` | no SIMD | 0 |
| `atlas-core-simd128.wasm` | `-C target-feature=+simd128` | 3 |
| `atlas-core-relaxed.wasm` | `-C target-feature=+simd128,+relaxed-simd` | 4 |

All three give the same bits for the same inputs (`scripts/check-atlas-wasm.mjs` checks it), so a page may load the
first one that `WebAssembly.validate` accepts, in the order relaxed, simd128, scalar, and show the same numbers on
every engine. A module has **no imports**: instantiate it with `new WebAssembly.Instance(module, {})`. It exports its
`memory` and the functions below; there is no generated JavaScript glue.

## Conventions

- Pointers and lengths are `usize`, a wasm `i32` (pass JavaScript numbers). Lengths count elements, not bytes.
- Every buffer is allocated by the module: `atlas_alloc_f32(n)` / `atlas_alloc_u32(n)` return a pointer to `n`
  zeroed 4-byte elements, freed with `atlas_free_f32(p, n)` / `atlas_free_u32(p, n)` and the same `n`. Fill and read
  them through `new Float32Array(memory.buffer, p, n)` (or `Uint32Array`, `Int32Array`). An allocation can grow the
  memory, which detaches earlier views: make views after the last allocation.
- A length of 0 needs no buffer (any pointer, 0 included). A null or misaligned pointer for a non-empty buffer
  returns code 9.
- Times are minutes, float32. A NaN noise means unknown. Every NaN an output holds is `0x7fc00000`.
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
| 8 | too many candidates (more than `u32` rows or `i32::MAX` row values) |
| 9 | a null or misaligned pointer for a non-empty buffer |

`atlas_top_k` returns the number of neighbours found (0..=k), or minus one of these codes.

## Functions

```text
atlas_abi_version() -> u32                       1
atlas_alloc_f32(n) -> *mut f32                   n zeroed float32
atlas_free_f32(p, n)
atlas_alloc_u32(n) -> *mut u32                   n zeroed u32 (also for i32 outputs)
atlas_free_u32(p, n)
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
