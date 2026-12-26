# Explore the model, and a leaner atlas: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to work through this plan task by task. Steps use checkbox (`- [ ]`) syntax for
> tracking.

**Goal:** the atlas becomes three pages (Home, Study, and Model, which is the Explorer of a run's fitted model),
with change points, top-k similar curves and a Zen mode with livegraph's orbital network and the entropy production
rate. It loses everything phoskintime-vis, kinopt-vis and tfopt-vis already show, the SQL page and phone layouts.

**Architecture:**
- Each run's fitted SBML is published, lifted (experiment parameters added, defaults equal to the fit), compiled once
  in Node with sbmlsim-core, and parity-checked against the run's stored trajectories (done, part D).
- In the browser, sbmlsim-core's worker pool simulates each knob change (done, F1). The Explorer draws the network
  band (Cascade or SBGN) and the curve cards from that one result per scenario. Zen mode feeds the same result, and
  the engine's reaction rates, to the vendored livegraph viewer.
- PhosKinTime's `cpdust` runs in atlas-core with SIMD lanes (done, part E). The similarity index and kernels stay and
  serve "Similar: top k".

**Tech stack:**
- Svelte 5, Vite, TypeScript, vitest, Playwright;
- sbmlsim-core 0.106.0 (npm, MIT);
- livegraph 1.0.0 viewer (vendored, MIT, © 2026 Aditya Mishra);
- Rust atlas-core and atlas-build (scalar, AVX2, NEON, wasm simd128 and relaxed SIMD);
- Python gather (uv, pytest);
- vendored phoskintime-vis v0.6.0 (plot helpers, tokens, text metrics only).

**Spec:** `docs/superpowers/specs/2026-12-25-explore-the-model-design.md` (amended for the user's steer, v3 and v4).

**Shape:** stacked branches, each one PR:
- A Look (done, PR #36);
- B and C: superseded by the steer (below);
- D Model files in the snapshot (done, PR #37);
- E Change points in atlas-core (done, PR #38);
- F The Explorer (`feat/atlas-explore`; F1 and F2 done; K1 runs before F6);
- G Three pages and the removals (`feat/atlas-pages`, from F);
- H Zen mode (`feat/atlas-zen`, from G; K2 and K3 run between H1 and H2);
- I Docs, screenshots, PRs (on H).

## Global constraints

- Work only in chronosptm. Never change, push to or open an issue in another repository. phoskintime-core is read
  only.
- Every copied file keeps its notice and carries the one-line origin header. Regenerate `atlas/web/COPIED.md` with
  `npm run copied`. Rust copies go in `THIRD_PARTY.md` (file, origin repo:path, tag, commit, licence). livegraph's
  origin: `livegraph 1.0.0, zip supplied by the user on 2026-12-25, sha256
  c619132138e3a9ade9527c8f3a037753169977d37338a3fe0e2a4ff1897cdd51, MIT, Copyright (c) 2026 Aditya Mishra`.
- Measured, derived (ptmcurve), model, and computed by the atlas are named in words on every plot and table. Exact
  labels:
  - simulated values: "simulated by the atlas (sbmlsim-core 0.106.0)";
  - change points: "change point (computed by the atlas, cpdust)", as "<curve> — change point (computed by the atlas,
    cpdust)" in a legend;
  - σ: "σ, opposite reactions paired (computed by the atlas)";
  - Zen legend: "ring: as fitted · fill: your change · dashed: measured".
- Null is missing, never zero. Nothing is imputed. Never invent an accession, citation, licence, unit, version or
  number. Every value traces to a snapshot file with a sha256. Every citation that reaches the site is checked
  against its DOI first.
- A run whose licence does not allow publication never reaches the site. Neither do its `model.xml`, `petab/` and
  `engine/` files.
- Real TGF-β data (`~/Documents/phoskintime-subnets`, `~/Documents/phoskintime-baselines`, any `data/real`) is never
  copied, committed or published. Fixtures use invented names only.
- Never run `pixi run phoskintime run …` (no PhosKinTime workflows).
- The existing API, frontend, docker-compose and the no-Docker setup keep working. Their CI jobs stay green.
- Desktop only: built for 1024 px and wider; no `@media` rules for small screens.
- Every real hot loop is an atlas-core kernel: scalar, simd128 and relaxed in the browser, AVX2 and NEON natively,
  every variant equal to the scalar reference bit for bit (fixed summation order, no FMA), checked by cargo tests and
  `scripts/check-atlas-wasm.mjs`: change points (E), similarity (existing), distance to measured (K1), Zen's force
  layout (K2), σ (K3). Loops that take under a millisecond in TypeScript stay TypeScript.
- Conventional Commits, in small steps, about every 10 minutes. Commit messages end with the session's
  Co-Authored-By and Claude-Session lines.
- Push the branch and open a PR. Never merge, tag, release or deploy unless the user asks for it in so many words.
  Every GitHub release triggers Zenodo: ask first.
- Engine floors:
  - sbmlsim-core needs wasm fixed-width SIMD (Chrome 91, Firefox 89, Safari 16.4). Without it, the Explorer shows the
    stored trajectories and says the browser cannot run the model.
  - atlas-core keeps its scalar fallback.
- Test commands:
  - `cd atlas && uv run --locked pytest`;
  - `cargo test --locked --workspace` and `cargo test --locked --release -p atlas-core`;
  - `bash scripts/build-atlas-wasm.sh && node scripts/check-atlas-wasm.mjs target/atlas-wasm/dist`;
  - `cd atlas/web && npm run check && npm run lint && npm test && npm run test:e2e` (projects chromium-isolated,
    chromium-plain, firefox-isolated, firefox-plain locally; WebKit runs in CI).

## Review focus

1. **A model the engine cannot run** (no SIMD, parity failure, compile failure, a solver stop): the Explorer shows
   the stored trajectories, every knob is disabled, one sentence gives the reason; a solver stop keeps the last good
   result and says "the solver stopped at t = … for this change". Zen mode in the same states shows the stored
   as-fitted values and no σ. Tests: F5, H2, H3.
2. **A tampered or old link** (an unknown id or value in `x=`, a `#/protein/…` link from the archived release, `zen=1`
   on an unavailable model, `sim=99`): bad items are dropped with a notice naming them, old routes redirect, k is
   clamped to 1–20. Tests: F2 (done), G1, F10, H2.
3. **Nulls everywhere:** a null measured or stored value leaves a gap; the RSS counts what it left out; change points
   run on each finite run, none for fewer than 3 points; a null in Zen draws no fill ("no value"); a missing flux
   makes its σ term missing, not 0, and the total says how many terms it has. Tests: F6, F8, H2, H3.
4. **σ at the edges:** one side of a pair at or below atol (the lower bound, marked ≥), both at or below atol (0),
   fluxes a hair above atol (exact, finite), a knocked-out kinase (its sites' pairs become bounds), a model whose
   amounts are not dimensionless (the unit is derived, never assumed). Test: H3.
5. **A larger network** (about 200 species): the band layout under 50 ms and playback at 30 fps with only attributes
   written per frame; Zen mode lays out and animates without freezing the knobs panel. Tests: F3, H2.

---

## Part A — Look (branch `feat/atlas-look`)

**Done:** PR #36 (`feat/atlas-look`), commits dbf6e0c and 4cc353f.


### Task A1: Slate and Midnight tokens, tonal buttons, a contrast test

**Files:**
- Modify: `atlas/web/src/atlas.css`. Add `--pkv-*` overrides for `:root` (Slate) and `[data-theme='dark']`
  (Midnight), the new `--atlas-*` tokens, and the tonal styles for `button`, `.seg`, `.tabs`, `.chip`.
- Modify: `atlas/web/src/App.svelte` (first visit follows `prefers-color-scheme`).
- Create: `atlas/web/src/lib/ui/tokens.ts`. Export `SLATE` and `MIDNIGHT` as `Record<TokenName, string>`; it is the
  single source the CSS is checked against.
- Test: `atlas/web/tests/unit/theme.test.ts`.

**Interfaces:**
- Produces:
  - `type TokenName = 'bg'|'surface'|'surface-2'|'border'|'border-strong'|'ink'|'ink-2'|'ink-3'|'accent'|'accent-ink'|'accent-soft'|'change'|'change-soft'|'up'|'down'|'net-bg'|'glyph'|'level-1'|'level-2'|'ring'|'halo-up'|'halo-down'|'grid'`;
  - CSS custom properties `--atlas-<TokenName>`, used by Parts F and B.

- [ ] **Step 1: Write the failing test.** `theme.test.ts`:
  - `tokens match the spec`: `SLATE.accent === '#0f766e'`, `MIDNIGHT.bg === '#0b0f1a'`, and all 23 values from the
    spec's Look section;
  - `atlas.css carries every token`: parse `atlas.css`; for each scheme and each `TokenName`, `--atlas-<name>` equals
    the `tokens.ts` value;
  - `text pairs meet WCAG AA`: `contrast(ink, bg)`, `contrast(ink-2, surface)`, `contrast(ink-3, surface)`,
    `contrast(accent, accent-soft)`, `contrast(accent-ink, accent)`, `contrast(change, surface)`,
    `contrast(up, surface)` and `contrast(down, surface)` are each ≥ 4.5 in both schemes. `contrast` is the WCAG 2.1
    relative-luminance ratio, written in the test.
- [ ] **Step 2:** `npm test -- theme` → FAIL (no `tokens.ts`).
- [ ] **Step 3:** Write `tokens.ts` and the CSS.
  - Tonal rules, from mockup v2 `.fam-tonal`: buttons have no border, `background: var(--atlas-accent-soft)`,
    `color: var(--atlas-accent)`, weight 700, radius 10 px; `.primary` is filled with the accent.
  - `.seg` is a track of `--atlas-surface-2` with a 3 px pad; the selected chip is `--atlas-surface` with a shadow of
    `0 1px 3px rgba(0,0,0,.12)`.
  - Tabs are a pill of `--atlas-accent-soft`.
  - If a pair fails the contrast test, darken (Slate) or lighten (Midnight) only that token, the smallest step that
    passes, and update both `tokens.ts` and the spec table in the same commit.
- [ ] **Step 4:** `npm test -- theme` → PASS. In `npm run test:e2e`, the existing axe check passes on Home, Run and
  Site in both themes. Add the dark run: `page.emulateMedia({ colorScheme: 'dark' })`.
- [ ] **Step 5:** Commit `feat(atlas): Slate and Midnight themes with tonal buttons`.

---

## Parts B and C — superseded by the user's steer (2026-12-25)

- **Part B** (vendor kinopt-vis and tfopt-vis, vis panels on entity pages) is dropped: the KinOpt and TFOpt bundles
  and every panel showing them leave the atlas (G4), and the entity pages become the Explorer's curve cards.
- **Part C** survives only where its target survives:
  - C1 (hash once), C3 (precache the validated variants only), C4 (Parquet in a worker) and C5's repeats that still
    exist (one SIMD detection, search tokens once) → G5;
  - C2 (lean main chunk) → G5;
  - C3's DuckDB part, C5's SimilarSection and Network BFS, and C6 (tables, Run tabs, SQL examples, mobile rules)
    disappear with their pages.
## Part D — Model files in the snapshot (branch `feat/atlas-model-files`)

**Done:** PR #37 (`feat/atlas-model-files`), commits b32c891..eb2bd7a.


### Task D1: Publish each run's model.xml and PEtab files

**Files:**
- Modify: `atlas/build/gather.py` (`gather_runs`). For each accepted PhosKinTime run, extract from its `.pkt.zip`:
  - `provenance/model/model.xml` → `runs/<run_id>/model.xml`;
  - `petab/v1/*` → `runs/<run_id>/petab/v1/*`;
  - `petab/v2/*` → `runs/<run_id>/petab/v2/*`.

  Use the bundle's own relative names; refuse `..` and absolute paths. Add `model`, `petab_v1` and `petab_v2` (path
  or null) to the run's entry in `runs/runs.json`.
- Modify: `atlas/FORMAT.md` (layout and `runs/runs.json` fields).
- Test: `atlas/tests/test_gather.py`.

- [ ] **Step 1:** pytest:
  - `test_run_model_files`: the reference fixture run gets `runs/<id>/model.xml`, identical bytes to the bundle's
    (sha256 `026f73c8a0a2…`), and `petab/v1/problem.yaml` plus every file that problem names; `runs.json` points to
    them.
  - `test_run_model_files_licence`: a run whose licence blocks publication gets no `runs/<id>/` folder.
  - `test_run_model_files_zip_slip`: a bundle with `petab/v1/../../x` is refused with a recorded reason.
- [ ] **Step 2:** `uv run --locked pytest -k model_files` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** → PASS. `seal` and `verify` cover the new files (sha256 in `atlas.json`).
- [ ] **Step 5:** Commit `feat(atlas): publish each run's fitted SBML and PEtab problem`.

### Task D2: Lift, compile and parity-check each run's model

**Files:**
- Create: `atlas/build/engine.py`:
  - `lift(sbml: str, w: WMatrix, tf: TfMatrix) -> tuple[str, Lifted]` adds the experiment parameters (below);
  - `knobs(bundle: Path, lifted: Lifted) -> dict` builds `knobs.json`;
  - `parity(sim: dict, stored: pa.Table, atol: float, rtol: float) -> dict` builds `parity.json`.
- Create: `atlas/web/scripts/compile-model.mjs <lifted.xml> <outdir>`: sbmlsim-core `createCompiler`, then
  `compile(sbml)`; write `model.wasm` and `model.json`. Then simulate the fitted scenario at the stored trajectory
  times and print JSON `{columns, rows}`.
- Modify:
  - `atlas/web/package.json` (dependency `"sbmlsim-core": "0.106.0"`, exact);
  - `atlas/build/gather.py` (call `engine.py` and `node atlas/web/scripts/compile-model.mjs` per run; write
    `runs/<run_id>/engine/{lifted.xml, model.wasm, model.json, knobs.json, parity.json}`);
  - `atlas/FORMAT.md`;
  - `THIRD_PARTY.md` and `scripts/licenses.ts` (sbmlsim-core MIT plus its `runtime/THIRD_PARTY.md`: SUNDIALS
    BSD-3-Clause, AMD BSD-3-Clause, the rest as listed there).
- Test: `atlas/tests/test_engine.py`.

**Lifted parameters.** Every default reproduces the fit.
- Per kinase K:
  - `atlas_inh_K` = 0, `atlas_ton_K` = 0, `atlas_toff_K` = 1e300;
  - every `ck_K` reference becomes `ck_K * (1 - atlas_inh_K * piecewise(1, time >= atlas_ton_K && time < atlas_toff_K, 0))`.
- Per kinase K, stimulus withdrawal:
  - `atlas_pulse_toff_K` = 1e300, `atlas_pulse_tau_K` = 0;
  - the drive `K_K` becomes `K_K(t)` for `t < toff`, else `K_K(toff) * exp(-(t - toff)/tau)` (`tau = 0`: drops to 0).
  - Take the exact definition from PhosKinTime v0.8.0 `docs/Documentation/experiments.md` ("pulse") and its
    `export webapp` variant code. If the two differ, the experiments doc wins; record the case in `docs/atlas/GAPS.md`.
- Per kinase → site edge: `atlas_w_K__S` = the W entry, substituted for the literal in the `S_<site>` assignment rule.
- Per TF → gene edge: `atlas_w_TF__G` = the TF matrix entry, substituted for the literal in `TFinput_<G>`.
- Knockdown uses the existing `A_<gene>`; knockout uses the existing `ck_K`.

**`knobs.json`:**

```
{
  "parameters": [{id, sbml_id, layer, label, value, lower, upper, status, profile_lower, profile_upper}],
  "kinases": [{id, label, ck, inh, ton, toff, pulse_toff, pulse_tau}],
  "genes": [{id, label, A}],
  "sites": [{id, gene, label}],
  "edges": [{kind: "kinase-site"|"tf-gene", from, to, param, value}],
  "species": [{sbml_id, kind: "kinase"|"site"|"tf"|"mrna"|"protein", entity_id}],
  "t_end", "measured_times", "solver": {atol, rtol}
}
```

Ids come from the bundle tables only. A field the bundle lacks is null.

- [ ] **Step 1:** pytest:
  - `test_lift_defaults_reproduce`: parity of the reference fixture run, lifted with defaults, is
    `reproduces: true`, and `max_abs_diff` is recorded.
  - `test_lift_knockout`: compiling with `ck_K10001 = 0` gives every `X_*` of a site that only K10001 phosphorylates
    as 0 (within atol) at every t > 0.
  - `test_knobs_json`: 36 parameters for the fixture, each with bounds and status from `tables/parameters.parquet`.
  - `test_parity_failure_is_recorded`: a perturbed stored table gives `reproduces: false` with `n_failed` > 0, and
    `knobs.json` still exists.
- [ ] **Step 2:** `uv run --locked pytest -k engine` → FAIL.
- [ ] **Step 3:** Implement. Use the XML DOM (`xml.etree` or lxml). Never edit SBML with regex.
- [ ] **Step 4:** → PASS. `seal` covers `engine/`.
- [ ] **Step 5:** Commit `feat(atlas): lift, compile and parity-check each run's model for the browser`.

### Task D3: Buttons to sbml4humans and petab.de

**Files:**
- Create: `atlas/web/src/lib/run/viewers.ts`:
  - `sbml4humansUrl(modelUrl: string): string | null`;
  - `petabUrl(problemUrl: string): string | null`.

  Each returns null unless the URL is absolute `https:`.
- Modify: `atlas/web/src/pages/Run.svelte` (two tonal buttons; disabled with the tooltip "Opens on the published
  site; sbml4humans and petab.de fetch the file from there" when null).
- Test: `atlas/web/tests/unit/viewers.test.ts`.

- [ ] **Step 1:** Tests:
  - `sbml4humansUrl('https://bibymaths.github.io/chronosptm/atlas/runs/r1/model.xml')` equals
    `'https://sbml4humans.de/#/report?url=https%3A%2F%2Fbibymaths.github.io%2Fchronosptm%2Fatlas%2Fruns%2Fr1%2Fmodel.xml'`;
  - `petabUrl` uses `https://petab.de/?url=` and the v2 `problem.yaml` when `runs.json` has `petab_v2`;
  - both return null for `http://localhost:4173/...`.
- [ ] **Step 2:** → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** → PASS. e2e: both buttons render and are disabled on localhost.
- [ ] **Step 5:** Commit `feat(atlas): open a run's SBML in sbml4humans and its PEtab problem in petab.de`.

---

## Part E — Change points in atlas-core (branch `feat/atlas-changepoints`)

**Done:** PR #38 (`feat/atlas-changepoints`), commits 2c419bd..c46facc.


### Task E1: Port cpdust (scalar) into atlas-core

**Files:**
- Create: `crates/atlas-core/src/changepoint/mod.rs`. Copy PhosKinTime v0.8.0 `rust/cpdust/src/lib.rs`
  (`f3d3b703861f46f7957bc25707e2e04d6d12c621`, BSD-3-Clause) with the header
  `// chronosptm atlas: adapted from phoskintime v0.8.0 (f3d3b703…), rust/cpdust/src/lib.rs; BSD-3-Clause, © PhosKinTime authors. See THIRD_PARTY.md.`
  Use the copyright line from PhosKinTime's LICENSE.
  - Keep `Penalty`, `Prefix`, `Result`, `op`, `pelt`, `dust`, `noise_sd`, `merge_ramps`, `Change` and `detect`.
  - Drop the `cp_*` C ABI (E3 replaces it).
  - Edition-2021 syntax: `#[no_mangle]`, not `#[unsafe(no_mangle)]`.
- Modify: `crates/atlas-core/src/lib.rs` (`pub mod changepoint;`), `THIRD_PARTY.md`, and
  `crates/atlas-core/LICENSES/BSD-3-Clause-phoskintime.txt` (the licence text).
- Test: `crates/atlas-core/tests/changepoint.rs`.

**Interfaces:**
- Produces:
  - `atlas_core::changepoint::{detect, op, pelt, dust, Penalty, Change}`;
  - `pub const FLOOR: f64 = 0.1;` (the Explorer's `CP_FLOOR`);
  - `pub fn detect_batch(ys: &[f64], n: usize, pen: Penalty, floor: f64, out: &mut Vec<Change>, counts: &mut Vec<u32>)`:
    `ys` is `n_series × n` row-major; `counts[i]` is the number of changes of series i, appended to `out` in order.

- [ ] **Step 1:** Tests:
  - PhosKinTime's own `ramps_merge_plateaus_do_not` and `solvers_agree`, copied verbatim apart from paths;
  - `detect_batch_equals_detect`: 50 LCG series of n = 241;
  - `short_or_constant_series_have_no_changes`: n ∈ {0, 1, 2}, a constant series, and a series with a NaN all give
    empty results.
- [ ] **Step 2:** `cargo test --locked -p atlas-core changepoint` → FAIL.
- [ ] **Step 3:** Copy and adapt. `detect_batch` loops over `detect`.
- [ ] **Step 4:** → PASS.
- [ ] **Step 5:** Commit `feat(atlas-core): port PhosKinTime's cpdust change-point detector`.

### Task E2: SIMD lanes for the candidate loops

**Files:**
- Create: `crates/atlas-core/src/changepoint/lanes.rs`. Two kernels per ISA, each with scalar, avx2, neon, simd128 and
  relaxed variants, dispatched through `crate::isa::Isa` like the existing kernels:
  - `fn best(cand: &Cands, t: usize, pre: &Prefix, beta: f64, seg: &[f64]) -> (f64, u32)`: the minimum over the
    candidates of `F[s] + cost(s, t) + beta + seg[t - s]`, ties to the lowest s;
  - `fn keep(cand: &mut Cands, t: usize, pre: &Prefix, bound: f64)`: PELT pruning, plus the DUST interval test as a
    second kernel `keep_dust`.
- Modify: `changepoint/mod.rs`:
  - `op`, `pelt` and `dust` keep a `Cands { s: Vec<u32>, f: Vec<f64>, s1: Vec<f64>, s2: Vec<f64> }`, a
    structure-of-arrays buffer, and call the kernels;
  - `seg[k] = ln(k)` (MBIC) or 0 (BIC) is precomputed once per series;
  - divisions stay divisions: no reciprocal multiply and no FMA, so every lane does the scalar's operations in the
    scalar's order.
- Modify: `crates/atlas-build/src/bench.rs` (a `changepoints` bench: n ∈ {241, 1000, 10000}, 64 series, per ISA).
- Test: `crates/atlas-core/tests/changepoint.rs`.

- [ ] **Step 1:** Test `every isa equals scalar bit for bit`. For each `Isa` the machine has (`Isa::available()`),
  `detect_batch` on 1 000 LCG series (n ∈ {3, 7, 60, 241, 1000}, both penalties, including runs of equal values for
  ties) gives the same `Vec<Change>`, and `op`, `pelt` and `dust` give `cost.to_bits()` equal to the scalar path.
- [ ] **Step 2:** → FAIL (no lanes yet; the test asserts that `Isa::Avx2` is exercised on x86_64 CI).
- [ ] **Step 3:** Implement the lanes.
- [ ] **Step 4:** Run `cargo test --locked --workspace` and `cargo test --locked --release -p atlas-core` → PASS.
  `cargo run --release -p atlas-build -- bench changepoints`: record the speed-up per ISA in the PR. Expected: AVX2
  and simd128 at least 1.5× scalar at n = 1000. If not, the PR says so; correctness stands either way.
- [ ] **Step 5:** Commit `perf(atlas-core): SIMD lanes for change points (AVX2, NEON, simd128, relaxed)`.

### Task E3: The wasm ABI and the page's loader

**Files:**
- Modify: `crates/atlas-core/src/wasm_abi.rs`. Add:
  - `atlas_alloc_f64(n) -> *mut f64` and `atlas_free_f64(p, n)`;
  - `atlas_cp_detect_batch(ys: *const f64, n_series: usize, n: usize, pen: u32, floor: f64, out: *mut u32, counts: *mut u32) -> usize`.
    `out` gets `(at, from, to)` triples as u32, with room for `3 · n_series · n`. The return value is the total
    count.
  - Raise `atlas_abi_version` by 1.
- Modify: `crates/atlas-core/WASM_ABI.md` and `scripts/check-atlas-wasm.mjs` (the three variants give identical
  `out` and `counts` for a fixed set of 200 series).
- Create: `atlas/web/src/lib/wasm/changepoints.ts`:
  - `interface Change { at: number; from: number; to: number }`;
  - `detectBatch(series: Float64Array[], pen?: 'mbic'|'bic', floor?: number): Promise<Change[][]>`, with defaults
    `'mbic'` and `0.1`. It uses the atlas-core module already loaded by `wasm/atlas-core.ts`; no second module.
- Test: `atlas/web/tests/unit/changepoints.test.ts`.

- [ ] **Step 1:** Tests:
  - `detectBatch matches the Rust fixtures`: a JSON fixture written by a Rust test (`tests/fixtures/changepoints.json`:
    20 series and their changes) gives equal results;
  - `abi version is checked`: an old module is refused with `WasmRefused`.
- [ ] **Step 2:** → FAIL.
- [ ] **Step 3:** Implement. `bash scripts/build-atlas-wasm.sh`.
- [ ] **Step 4:** `node scripts/check-atlas-wasm.mjs && npm test -- changepoints` → PASS.
- [ ] **Step 5:** Commit `feat(atlas): change points in the browser through atlas-core`.

### Task E4: Change points of the stored trajectories, precomputed natively

**Files:**
- Modify: `crates/atlas-build/src/precompute.rs`. A `changepoints` step reads each run's
  `runs/<run_id>/engine/knobs.json` species and the run's stored trajectories. It runs `detect_batch` with the
  fastest ISA (`Isa::detect_best()`: AVX2 on x86_64) and writes `runs/<run_id>/engine/changepoints.json`:
  `{isa, floor, penalty, series: [{sbml_id, scenario, changes: [[at_time, from_time, to_time]]}]}`, times in the
  run's unit.
- Modify: `atlas/FORMAT.md` and `atlas/build/gather.py` (call the step when `atlas-build` is present, as for
  similarity).
- Test: `crates/atlas-build/tests/` (a new `changepoints.rs`).

- [ ] **Step 1:** Test `precompute writes change points that equal detect`, and the `isa` field names the ISA used.
- [ ] **Step 2:** → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** → PASS.
- [ ] **Step 5:** Commit `feat(atlas-build): precompute change points of stored trajectories (AVX2 when present)`.

---

## Part F — Explore the model (branch `feat/atlas-explore`)

F1 and F2 are done (commits 39020f8..2e1c9b8, reviews clean). F3–F10 replace the earlier F3–F9 for the steer.


### Task F1: The engine in a worker

**Files:**
- Create: `atlas/web/src/lib/engine/engine.ts`:
  - `openModel(runId: string): Promise<ModelHandle | Unavailable>`;
  - `simulate(h: ModelHandle, s: Scenario, signal?: AbortSignal): Promise<SimResult | SimFailure>`;
  - `ENGINE_LABEL = 'simulated by the atlas (sbmlsim-core 0.106.0)'`.

  It uses `createPool` from `sbmlsim-core/pool`, with the engine and mathlib modules served from `public/wasm/sbmlsim/`
  (copied by `scripts/copy-assets.mjs`, sha256 listed in the wasm manifest). It calls `prepare(request, { varying })`
  once per model, with every lifted and knob parameter as varying, then `simulatePrepared(plan, values)`. Results are
  cached by `scenarioKey(s)`; a newer request aborts the older one.
- Create: `atlas/web/src/lib/engine/types.ts`:
  - `Knobs` and `Parity`: the TypeScript shapes of D2's `knobs.json` and `parity.json`, field for field;
  - `ModelHandle { runId; knobs: Knobs; parity: Parity }`;
  - `Unavailable { reason: 'no-simd'|'no-model'|'parity'|'compile'; detail: string }`;
  - `SimResult { times: Float64Array; series: Map<string, Float64Array>; label: string }`;
  - `SimFailure { stoppedAt: number | null; message: string }`.
- Test: `atlas/web/tests/unit/engine.test.ts` (Node, with the compiled reference fixture from D2).

- [ ] **Step 1:** Tests:
  - `fitted scenario reproduces the stored trajectories` (the parity rule);
  - `knockout of K10001 zeroes its sites`;
  - `a parity failure yields Unavailable{reason:'parity'}`;
  - `a solver failure yields SimFailure and keeps the cache` (set `maximum_num_steps` to 5 through a test hook);
  - `a second identical scenario is served from cache` (pool spy: one call).
- [ ] **Step 2:** `npm test -- engine` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** → PASS.
- [ ] **Step 5:** Commit `feat(atlas): simulate a run's fitted model in a worker with sbmlsim-core`.

### Task F2: Scenarios: experiments, parameter changes, share links

**Files:**
- Create: `atlas/web/src/lib/explore/scenario.ts`:
  - `type Experiment = {kind:'inhibit', kinase, fraction, ton?, toff?} | {kind:'knockout', kinase} | {kind:'knockdown', gene, fraction} | {kind:'remove', edge} | {kind:'withdraw', kinase, toff, tau} | {kind:'dose', of: Experiment} | {kind:'d5'}`;
  - `type Scenario = { experiments: Experiment[]; params: Record<string, number> }`;
  - `toValues(s: Scenario, k: Knobs): Map<string, number>`, mapping each experiment to lifted-parameter values:

    | experiment | parameter values |
    |---|---|
    | inhibit | `atlas_inh_K = fraction`, `atlas_ton_K`, `atlas_toff_K` |
    | knockout | `ck_K = 0` |
    | knockdown | `A_G = A_fitted × (1 − fraction)` |
    | remove | `atlas_w_… = 0` |
    | withdraw | `atlas_pulse_toff_K`, `atlas_pulse_tau_K` |
    | d5 | every `atlas_inh_K = 0.5` and every `A_G × 0.5` |

  - `doseScenarios(e, k): Scenario[]` (fractions 0, 0.25, 0.5, 0.75, 1);
  - `encode(s): string`;
  - `decode(text: string, k: Knobs): { scenario: Scenario; dropped: string[] }`.
- Test: `atlas/web/tests/unit/scenario.test.ts`.

- [ ] **Step 1:** Tests:
  - one per row of the mapping table above;
  - `parameters clamp to bounds`;
  - `encode/decode round-trips`;
  - `decode drops unknown ids, out-of-range and non-finite values, and names each in dropped` (Review focus 3).
- [ ] **Step 2:** → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** → PASS.
- [ ] **Step 5:** Commit `feat(atlas): experiments and parameter changes as scenarios, in share links`.

### Task F3: The network graph and its two layouts

**Files:**
- Create: `atlas/web/src/lib/explore/graph.ts`:
  - `buildGraph(k: Knobs): Graph`: nodes are the species of `k.species` (kinds kinase, site, tf, mrna, protein), keyed
    `kinase:<id>`, `site:<id>`, `tf:<gene>`, `mrna:<gene>`, `protein:<gene>`; edges from `k.edges` (`kinase-site`,
    `tf-gene`) with `sign = Math.sign(value)` (0 when value is 0 or null), plus `mrna → protein` per gene;
  - `cascadeLayout(g: Graph, box: {width: number; height: number}): Layout`: five lanes left to right (Kinases, Sites,
    TF activity, mRNA, Protein), equal lane widths; in-lane order by 4 barycentric sweeps; tile 104 × 56 px with 8 px
    gaps; a lane taller than `box.height` keeps its order and reports `overflow` (the renderer scrolls it);
  - `sbgnLayout(g: Graph, box): Layout`: kinases in one row, protein glyphs with their site ellipses, mRNA under each
    protein, TFs at the side;
  - `Layout { nodes: Map<string, Box>; edges: Path[]; width: number; height: number; overflow: Map<lane, number> }`.
- Test: `atlas/web/tests/unit/graph.test.ts`.

**Interfaces:**
- Consumes: `Knobs` (`lib/engine/types.ts`).
- Produces: `Graph`, `Layout`, `buildGraph`, `cascadeLayout`, `sbgnLayout` for F4, F10 and H2 (H2 uses `buildGraph`
  only).

- [ ] **Step 1:** Tests, for the reference fixture (`run-open-1`) and an invented 200-species graph:
  - `layouts are deterministic`;
  - `no two node boxes overlap` (per lane, scrolled lanes included);
  - `every label fits its tile` (`textWidth` from the vendored PKV Sans table, truncated with "…" otherwise);
  - `a lane longer than the band reports overflow`;
  - `layout of 200 species takes under 50 ms` (median of 5; Review focus 5);
  - `an edge with value 0 or null has sign 0` and `a negative tf-gene edge has sign -1`.
- [ ] **Step 2:** → FAIL. **Step 3:** Implement. **Step 4:** → PASS.
- [ ] **Step 5:** Commit `feat(atlas): network graph with Cascade and SBGN layouts for the band`.

### Task F4: The network renderers

**Files:**
- Create: `atlas/web/src/lib/explore/NetCascade.svelte`, `NetSbgn.svelte`, `NetEdgeCard.svelte`, `netFrame.ts`.
  - Props: `layout`, `fitted: SimResult`, `changed: SimResult | null`, `t: number`, `dim?: Set<string>`,
    `changepoints?: Map<string, Change[]>`, `onhover`, `onpick(nodeKey)`.
  - Static SVG rendered once; `netFrame.ts: applyFrame(svg, frame)` writes attributes only (level bars, sparkline
    playhead, halos, ▲ or ▼ visibility, dimming).
  - Colours from tokens only (`--net-bg`, `--glyph`, `--level-1`, `--level-2`, `--ring`, `--halo-up`, `--halo-down`),
    so Slate and Midnight share one layout.
  - Node hover card: "as fitted", "your change", "measured, <t>" (nearest measured time). No captions; deltas as ▲ or
    ▼ only.
  - `NetEdgeCard`: on edge hover, the model weight, and the evidence rows from the snapshot's `network/edges.parquet`
    that join the edge's two entities (through `knobs.species[].entity_id`): evidence class, source database and
    version, reference, licence. No row → "no evidence row in this snapshot".
- Test: `tests/unit/netFrame.test.ts`, e2e.

- [ ] **Step 1:** Tests:
  - unit `applyFrame writes attributes only` (a MutationObserver sees no childList change over 100 frames);
  - e2e `cascade is the default and SBGN switches; the URL keeps style`;
  - e2e `a changed node shows a halo and a triangle, and its number only on hover`;
  - e2e `edge hover shows weight and evidence, or says there is none`;
  - e2e `midnight keeps the same node positions as slate` (compare node boxes).
- [ ] **Step 2:** → FAIL. **Step 3:** Implement. **Step 4:** → PASS.
- [ ] **Step 5:** Commit `feat(atlas): Cascade and SBGN renderers with edge evidence`.

### Task F5: The Model page shell

**Files:**
- Create: `atlas/web/src/pages/Model.svelte`, `lib/explore/ExploreHeader.svelte`, `lib/explore/NetBand.svelte`,
  `lib/explore/Curves.svelte`, `lib/explore/Transport.svelte` (shell; F7 fills it), `lib/explore/url.ts`.
- Modify: `App.svelte` (lazy route `model`), `lib/route.svelte.ts` (`model/<run_id>`).
- `url.ts`: `readState(params): ExploreState` and `writeState(s): string` for `style`, `net` (default `closed`),
  `plots` (default `open`), `knobs`, `t`, `cp`, `entity`, `sim`, `zen`, `x`.
- Create: `lib/explore/Splitter.svelte` and `lib/explore/panels.ts` (`PanelSizes {bandHeight; knobsWidth}`,
  `clampSizes(sizes, viewport): PanelSizes`, `loadSizes()`, `saveSizes()` in local storage).
- Layout (v4 screens 14–15):
  - rows: header, band, curves, transport; columns: main `1fr`, knobs 330 px (rail 48 px when `knobs=closed`);
  - **band**: closed → one bar `▸ Network · Cascade | SBGN` with the change count (about 36 px); open → 320 px by
    default with the F4 renderer, lanes scrolling inside;
  - **three panels hide and resize** (spec "Three panels"): band ↔ curves splitter (band 160 px … room left after the
    curves' 240 px minimum), main ↔ knobs splitter (knobs 280–560 px); curves fold to a `▸ Curves` bar; the band and
    the curves are never both hidden; hidden curves give their height to the open band; splitters keyboard operable
    (`role="separator"`, arrows, Home/End), double click restores the default; shown/hidden in the URL, sizes in local
    storage;
  - header: breadcrumb (Home › study › model), title, a slot for the Model switcher (F9), provenance line; buttons
    Model card (F9), sbml4humans and petab.de (`run/viewers.ts`), Share (copy link), Export (the cards' curves as CSV,
    one column per curve named in words: measured, as fitted, simulated by the atlas …); Zen mode is added in H2;
  - curves: entity strip (name, kind, accession, picker searching this model's entities), chosen | changed | all,
    2×2 cards: measured, as fitted, your change, each named in words in the card's legend, the derived (ptmcurve)
    curve behind a chip, a distance chip per card (from F6).
- Unavailable: `Unavailable.detail` as one sentence above the curves; knobs disabled; stored curves shown.
- A held handle evicted by the engine is re-opened once (F1 minor: `simulate` on an evicted handle throws).
- Test: e2e.

**Interfaces:**
- Consumes: `openModel`, `simulate`, `ENGINE_LABEL` (F1); `Scenario`, `encode`, `decode` (F2); F3, F4.
- Produces: `ExploreState`, the `Model.svelte` slots used by F6–F10 and H2.

- [ ] **Step 1:** e2e tests:
  - `model opens with the band closed, cascade, and the knobs shown`;
  - `the band opens and closes, and the knobs fold to a rail; the URL keeps both`;
  - `a run that fails parity shows stored trajectories and no knobs` (perturbed `parity.json` fixture; Review focus 1);
  - `a browser without wasm SIMD shows the reason` (stub `WebAssembly.validate`);
  - `the entity picker changes the cards and writes entity to the URL`;
  - `a solver stop keeps the last good curve and names the time` (Review focus 1);
  - `each panel hides and the URL keeps it; band and curves are never both hidden`;
  - `the splitters resize the band and the knobs within their limits, by mouse and by keyboard; sizes survive a
    reload; a double click restores the default`;
  - unit `clampSizes keeps the curves' minimum and the knobs' limits on small and large viewports`.
- [ ] **Step 2:** → FAIL. **Step 3:** Implement. **Step 4:** → PASS.
- [ ] **Step 5:** Commit `feat(atlas): the Model page, the Explorer of a run's fitted model`.

### Task K1: Distance kernel (atlas-core `rss_batch`), and the switcher's distances precomputed natively

**Files:**
- Create: `crates/atlas-core/src/rss.rs`: `rss_batch(measured: &[f64], simulated: &[f64], n_series: usize,
  n_points: usize, isa: Isa, out_rss: &mut [f64], out_n: &mut [u32]) -> Result<()>`. NaN in either input is missing:
  left out and not counted. **Canonical order** (the scalar reference is the definition): four accumulators by point
  index mod 4, combined as `(a0 + a1) + (a2 + a3)`, then the tail in index order; no FMA.
- Modify: `crates/atlas-core/src/lanes/{avx2,neon,wasm}.rs` (f64x4 on AVX2, f64x2 × 2 on NEON and simd128, relaxed
  where it applies), `lib.rs`, `wasm_abi.rs` (`atlas_rss_batch`, ABI 3; `WASM_ABI.md`), `scripts/check-atlas-wasm.mjs`
  (rss checks: every variant equals scalar bit for bit).
- Modify: `crates/atlas-build/src/precompute.rs` (+ a module): writes `runs/distances.json`: for each run and entity,
  `{rss, n, left_out}` of the stored trajectories against the measured values at the measured times, and the run's
  total, computed natively (AVX2 when present, NEON, else scalar); `atlas/FORMAT.md`, `seal.py` kinds.
- Create: `atlas/web/src/lib/wasm/rss.ts`: `rssBatch(measured: Float64Array, simulated: Float64Array, nSeries,
  nPoints): Promise<{rss: Float64Array; n: Uint32Array}>` through the cached atlas-core loader (self-check extended).
- Test: `crates/atlas-core/tests/rss.rs`, `atlas/web/tests/unit/rss.test.ts`, pytest for the seal kind.

**Interfaces:**
- Produces: `rssBatch` for F6 (`distance.ts` calls it) and F9 (switcher reads `runs/distances.json`).

- [ ] **Step 1:** Tests:
  - cargo `every_isa_equals_scalar_bit_for_bit` (random series with NaNs, lengths 0–1000);
  - cargo `nan_is_left_out_and_not_counted`; `empty_series_gives_zero_and_zero_count`;
  - unit `rssBatch equals the residuals.ts rules within 1e-12 relative` and `wasm variants agree bit for bit`;
  - pytest `distances.json is sealed and listed`.
- [ ] **Step 2:** → FAIL. **Step 3:** Implement. **Step 4:** → PASS; `node scripts/check-atlas-wasm.mjs
  target/atlas-wasm/dist` → all bit-identical.
- [ ] **Step 5:** Commit `feat(atlas-core): rss kernel with SIMD lanes, distances precomputed natively`.

### Task F6: Knobs: Experiments, Parameters, Changes

**Files:**
- Create: `atlas/web/src/lib/explore/KnobRows.svelte` (the shared layout), `KnobsExperiments.svelte`,
  `KnobsParameters.svelte`, `KnobsChanges.svelte`, `distance.ts`.
- `KnobRows.svelte`: filter box; foldable groups with a count (more than 8 rows → folded at first); a row = label,
  slider or toggle, ◆ at the reference value, status in words, optional `⋯` menu. Parameters and Experiments both use
  it (v4 screen 14).
- Experiments groups and rows: Inhibit a kinase (row per kinase, 0–100 %, ◆ at 0 %, `⋯`: window t_on … t_off, Dose
  response); Knock out a kinase (toggle per kinase); Knock down a gene (row per gene, 0–100 %); Remove an interaction
  (toggle per `k.edges` row, "kept" or "removed"); Withdraw a stimulus (row per kinase with a pulse: at t_off, over τ);
  Preset D5 (one row, Apply). Status words: "no change", "80 %", "removed", "kept", "applied".
- Dose response: `doseScenarios` (F2) run one after another (a newer simulation aborts the older); the fan of 5 dashed
  lines labelled at the right end "0 %" … "100 %".
- Parameters: every row of `tables/parameters.parquet`, grouped by layer; bounds, fitted ◆, profile band, status in
  words (at bound, not resolved, fixed); values clamped.
- Changes: list with reset one, reset all, copy link; distance to measured per entity and in total.
- `distance.ts`: `distance(measured, sim, times): { rss: number; n: number; left_out: number }`, with the
  `compute/residuals.ts` rules (measured minus simulated at the measured times; nulls left out and counted), summed by
  K1's `rssBatch` for every entity in one call.
- Test: unit `distance.test.ts`, `knobrows.test.ts`; e2e.

- [ ] **Step 1:** Tests:
  - unit `distance leaves nulls out and counts them` (Review focus 3);
  - unit `distance of the fitted scenario equals the atlas's residual RSS of the stored run`;
  - unit `groups with more than 8 rows start folded; the filter searches every group`;
  - unit `D5 applies to every kinase and gene, and a repeated parameter set keeps the last value with a notice`
    (F2 minors);
  - e2e `inhibit KINB 80 % changes the curves and the band; Changes lists it` (reference fixture kinase id);
  - e2e `a parameter drag re-simulates after the last input`;
  - e2e `an in-flight simulation is aborted by a newer one` (let the older reach the pool first; F1 minor);
  - e2e `reset all restores the fitted curves`;
  - e2e `dose response draws five labelled lines`.
- [ ] **Step 2:** → FAIL. **Step 3:** Implement. **Step 4:** → PASS.
- [ ] **Step 5:** Commit `feat(atlas): experiments, parameters and changes in one knob layout`.

### Task F6b: Scale — fold change by default, log2 fold change as an option

The user's request (2026-12-26): model output and data are positive in general; fold change is the default view, log2
fold change an option at the bottom of the right panel, followed by the curves and the network alike. Spec: the
"Scale" bullet.

**Files:**
- Create: `atlas/web/src/lib/explore/scale.ts`: `type ViewScale = 'fc' | 'log2'`;
  `toView(value: number | null, from: 'fc' | 'log2fc', to: ViewScale, atol: number): {v: number | null, why?: string}`
  (measured and model alike; null stays null; ≤ 0 has no log2 → null with its reason; at or below atol on log2 → null
  with the tolerance note; on fc drawn as it is) and the scale's words for legends, axes and CSV columns.
- Modify: `cards.ts` (every line through `toView`; `lineScale` words per scale; the dose lines, the 3× span rule and
  `deltaLines` on the view scale), `CurveCard.svelte` (axis words), `KnobsPanel` foot (`Scale: Fold change | log2 fold
  change`, a segmented control from the theme tokens), `url.ts` (`scale=log2`, default left out), the network band's
  sparklines and hover cards (`netView.svelte.ts`, `NetNodeCard`, edge card numbers), the CSV export.
- Not changed: `distance.ts` and `compute/residuals.ts` (the distance stays on the comparison scale); Zen sizes.
- Test: unit `scale.test.ts`, `cards.test.ts`, `url.test.ts`; e2e.

- [ ] **Step 1:** Tests:
  - unit `fold change is the default and every line is positive`;
  - unit `measured log2 values are drawn as 2^value on fold change and named so`;
  - unit `on log2 a value at or below atol is a gap with its note, on fold change it is drawn`;
  - unit `a measured value ≤ 0 has no log2 and is counted`;
  - unit `scale=log2 round-trips and fold change is left out of the link`;
  - unit `the distance does not change with the scale`;
  - e2e `the scale control at the foot of the knobs panel switches the cards, the band's hover card and the CSV`.
- [ ] **Step 2:** → FAIL. **Step 3:** Implement. **Step 4:** → PASS.
- [ ] **Step 5:** Commit `feat(atlas): fold change by default, log2 fold change as an option`.

### Task F7: Transport

**Files:**
- Modify: `atlas/web/src/lib/explore/Transport.svelte`.
  - Play and pause, loop, speeds `[0.5, 1, 2, 4]`, 8 s per time course at 1×, at most 30 fps.
  - Measured-time ticks on the scrubber, no tick labels; linear or log time; engine status (last simulation in ms);
    the Data sources button (F9).
  - `t` written to the URL on pause.
- Test: unit and e2e.

- [ ] **Step 1:** Tests: unit `frame times at 1x span the course in 8 s`; unit `frame rate is capped at 30`; e2e
  `space toggles play; arrow keys step to the next measured time`.
- [ ] **Step 2:** → FAIL. **Step 3:** Implement. **Step 4:** → PASS.
- [ ] **Step 5:** Commit `feat(atlas): play the time course fast or slow`.

### Task F8: Change points on every curve

**Files:**
- Create: `atlas/web/src/lib/explore/changes.ts`:
  `changePoints(cards: CardCurves[], unavailable: boolean): Promise<Map<string, Change[]>>`, keyed
  `<entity>:<curve>` with curve `fitted | changed | measured`.
  - as fitted and your change: `detectBatch` (E3) on the simulated grid;
  - measured: `detectBatch` on the stored measured values at the measured times, each finite run on its own (index
    mapped back), a run of fewer than 3 points gets none; nothing is imputed;
  - engine Unavailable: the model marks come from `engine/changepoints.json` (E4).
- Modify: `Curves.svelte`, `NetCascade.svelte`, `Transport.svelte`: tickbox "Show where the dynamics change" (`cp=1`)
  in the curves header and on the band bar; each mark in its curve's line style; hover "<curve>: changes between t =
  <from> and <to>"; legend "<curve> — change point (computed by the atlas, cpdust)"; ticks on Cascade sparklines;
  marks on the scrubber.
- Test: unit `changes.test.ts`, e2e.

- [ ] **Step 1:** Tests:
  - unit `measured runs are split at nulls and short runs get no marks` (Review focus 3);
  - unit `unavailable falls back to the snapshot's change points`;
  - e2e `the tickbox marks all three curves and the legend names each`;
  - e2e `the hover names the curve`.
- [ ] **Step 2:** → FAIL. **Step 3:** Implement. **Step 4:** → PASS.
- [ ] **Step 5:** Commit `feat(atlas): change points on every curve of a card`.

### Task F9: Model switcher, Model card, Data sources

**Files:**
- Create: `atlas/web/src/lib/explore/ModelSwitcher.svelte`, `ModelCard.svelte`, `lib/ui/DataSources.svelte`.
  - Switcher: "Model <i> of <n> ▾", the study's models with their distance to measured (from K1's
    `runs/distances.json`); choosing one keeps `entity` and drops `x` with a notice.
  - Model card drawer (what the Run page showed): fit (status, objective as stored), provenance, files with downloads
    and sha256 (bundle, `model.xml`, PEtab, engine files), how the model was checked (parity: compared points,
    tolerance, result).
  - `DataSources.svelte`: one drawer per page, from the snapshot's source and licence records; used here, in G2 and
    G3.
- Test: e2e.

- [ ] **Step 1:** Tests: e2e `the switcher lists the study's models with distances`; e2e `the model card lists every
  file with its sha256`; e2e `data sources open once per page`.
- [ ] **Step 2:** → FAIL. **Step 3:** Implement. **Step 4:** → PASS.
- [ ] **Step 5:** Commit `feat(atlas): model switcher, model card and data sources`.

### Task F10: Similar: top k

**Files:**
- Create: `atlas/web/src/lib/explore/topk.ts`:
  `topK(query: QueryCurve, k: number, pool: 'measured'|'model'|'both'): Promise<Match[]>`.
  - stored query → the precomputed `similarity/` index (20 per curve; `topk.i32`, `topk.f32`), filtered by pool;
  - "your change" query → resampled by the index's rules (`similarity/index.json` `method`, `resolution`,
    `min_overlap`) and searched with atlas-core's kernels (the existing similarity worker), live;
  - `Match { entity; study; run_id | null; kind; distance: number; scaled: boolean; range: [number, number] }`;
  - k clamped to 1–20 (Review focus 2).
- Modify: `Curves.svelte` (`Similar: off | top k`, `k ◀ 5 ▶`, `pool: measured | model | both`, `sim=k[:pool]` in the
  URL; grey match lines; hover "similar: <entity> · <study> · distance <d> (noise units | unscaled) · compared <a>–<b>
  min"; click opens that model's Explorer at that entity, or the study for a measured match), `NetBand.svelte` (matches of this model bright, the rest
  dimmed via `dim`).
- Never rendered in Zen mode.
- Test: unit `topk.test.ts`, e2e.

- [ ] **Step 1:** Tests:
  - unit `index answers equal the precomputed rows`;
  - unit `a live query equals the index answer for a stored curve` (same rules, same result);
  - unit `k is clamped and the pool filters`;
  - e2e `top 5 draws five grey lines per card and dims the rest of the band`;
  - e2e `sim=99 in the URL shows top 20 and says it was clamped`.
- [ ] **Step 2:** → FAIL. **Step 3:** Implement. **Step 4:** → PASS.
- [ ] **Step 5:** Commit `feat(atlas): top-k similar curves in the Explorer`.
- [ ] **Step 6:** Push `feat/atlas-explore` and open its PR (base `feat/atlas-changepoints`). Do not merge.

---

## Part G — Three pages and the removals (branch `feat/atlas-pages`, from F)

### Task G1: Routes and old links

**Files:**
- Modify: `atlas/web/src/lib/route.svelte.ts`, `App.svelte`, `lib/ui/TopBar.svelte`; delete `lib/ui/Nav.svelte`.
- Routes: `#/`, `#/study/<key>`, `#/model/<run_id>`. Old routes: `run/<id>` → `model/<id>`; `protein/<acc>`,
  `site/<id>`, `tf/<id>` → `model/<best>?entity=<id>` (`bestModelFor(entity)` in `lib/search.ts`: the study's best by
  distance to measured, the first study in study order); every other old route → Home with "That page moved into the
  Explorer." (`about` → "…into Home's Data sources.").
- Top bar: atlas name, search, theme toggle; no sidebar. Below 1024 px: horizontal scroll and the line "Made for
  screens 1024 px and wider."
- Test: unit `route.test.ts`, e2e.

- [ ] **Step 1:** Tests: unit `every old route maps as specified`; e2e `an archived #/protein link opens the Explorer at
  that entity` (Review focus 2); e2e `a narrow window scrolls and says so`.
- [ ] **Step 2:** → FAIL. **Step 3:** Implement. **Step 4:** → PASS.
- [ ] **Step 5:** Commit `feat(atlas): three routes, and old links that still land`.

### Task G2: Home

**Files:**
- Modify: `atlas/web/src/pages/Home.svelte`, `lib/search.ts`.
- Search over studies, models and entities (tokens built once); an entity result opens `bestModelFor(entity)`;
  counts of what the snapshot holds; the studies; "Cite this snapshot" (from `docs/atlas/citing.md` facts in the
  snapshot); footer with data sources and licences; Data sources drawer with sources, licences and "left out, and why"
  (what About showed). v3 screens 02–03.
- Test: e2e.

- [ ] **Step 1:** Tests: e2e `search finds a study, a model and an entity; the entity opens the Explorer`; e2e `left
  out, and why is in Data sources`.
- [ ] **Step 2:** → FAIL. **Step 3:** Implement. **Step 4:** → PASS.
- [ ] **Step 5:** Commit `feat(atlas): Home with search, studies, citation and data sources`.

### Task G3: Study

**Files:**
- Modify: `atlas/web/src/pages/Study.svelte`.
- Citation, licence and design; its models, each with "Explore the model" (primary tonal button, only when
  `runs.json` has `engine`, otherwise "stored curves only"); entities measured; files; Data sources drawer with
  provenance and the ChronosForge record. v3 screen 04.
- Test: e2e.

- [ ] **Step 1:** Tests: e2e `each model has Explore the model and opens #/model/<id>`; e2e `provenance and the
  ChronosForge record are in Data sources`.
- [ ] **Step 2:** → FAIL. **Step 3:** Implement. **Step 4:** → PASS.
- [ ] **Step 5:** Commit `feat(atlas): Study page with its models`.

### Task G4: Remove what goes

**Files:**
- Delete pages: `About`, `Files`, `Network`, `Protein`, `Regulator`, `Run`, `Similar`, `Site`, `Source`, `Sql`.
- Delete: `lib/sql/`, `lib/run/RunPanels.svelte`, `lib/data/companion.ts`, `lib/compute/additivity.ts`,
  `lib/compute/params.ts`, the KinOpt, TFOpt, Rivals, Misses, Model and Similar sections and plots, and any other
  file no route reaches.
- DuckDB: remove `@duckdb/duckdb-wasm` from `package.json`, its group in `scripts/copy-assets.mjs`, the `wasm/duckdb`
  rules in `vite.config.ts` and `public/sw.js`, `licenses/duckdb*.LICENSE`, its entries in `scripts/licenses.ts` and
  `COPIED.md` (already archived for the user).
- KinOpt and TFOpt in the build: `atlas/build/gather.py` stops writing `runs/kinopt_contributions.parquet`,
  `runs/tfopt_weights.parquet`, `runs/tfopt_contributions.parquet` and the `companions` field; `atlas/FORMAT.md`,
  `seal.py`, the schemas and the invented snapshot follow.
- Phone rules (`@media` for small screens, bottom sheets) and the Living style go.
- Create: `atlas/web/tests/unit/reachable.test.ts`: every `.ts`/`.svelte` under `src/` (vendor excluded) is reachable
  from `main.ts` through static or dynamic imports.
- Test: pytest, unit, e2e.

- [ ] **Step 1:** Tests: unit `every source file is reachable`; pytest `gather writes no companion tables`; e2e `the
  licence page lists no DuckDB`.
- [ ] **Step 2:** → FAIL. **Step 3:** Delete and rewire. **Step 4:** → PASS (the whole web suite, pytest, the snapshot
  rebuild and verify).
- [ ] **Step 5:** Commit in small steps, e.g. `refactor(atlas)!: remove the pages the Explorer replaces`,
  `refactor(atlas-build)!: stop gathering KinOpt and TFOpt companions`, `build(atlas)!: drop DuckDB-WASM and the SQL
  page`.

### Task G5: Speed

**Files:** `lib/data/snapshot.ts`, `lib/data/opfs.ts`, `public/sw.js`, `lib/platform/caps.ts`,
`lib/data/parquet.ts` (+ a worker), `vite.config.ts`, `main.ts`.
- Hash each file once, on the page; the service worker caches bytes without re-hashing; OPFS content-addressed by
  sha256, not re-hashed on read; Cache Storage not a second copy.
- The main chunk does not import AJV validators or `tables.ts` (the Explorer chunk does).
- Precache only the atlas-core and ptmcurve variants the page validated.
- Parquet decodes in a worker.
- One SIMD detection.
- Test: unit and e2e.

- [ ] **Step 1:** Tests: unit `a verified file is hashed once across page, worker and OPFS` (spy); unit `the main chunk
  imports no validator` (build manifest); e2e `the explorer's parquet decodes off the main thread`.
- [ ] **Step 2:** → FAIL. **Step 3:** Implement. **Step 4:** → PASS.
- [ ] **Step 5:** Commit `perf(atlas): hash once, a lean main chunk, parquet in a worker`.
- [ ] **Step 6:** Push `feat/atlas-pages` and open its PR (base `feat/atlas-explore`). Do not merge.

---

## Part H — Zen mode (branch `feat/atlas-zen`, from G)

### Task H1: Vendor livegraph

**Files:**
- Create: `atlas/web/src/vendor/livegraph/viewer.js`, `viewer.css` (copied unchanged from the zip's
  `livegraph/viewer/`), `LICENSE` (MIT, "Copyright (c) 2026 Aditya Mishra"), `CHANGES.md` (every later patch, one
  line each), `livegraph.d.ts` (types for `mount` and its returned API as `docs/SCHEMA.md` states).
- Create: `atlas/web/src/lib/zen/load.ts`: `loadLiveGraph(): Promise<LiveGraphApi>`, a dynamic import, so the viewer
  is its own chunk.
- Modify: `scripts/copied.mjs` (origin line, Global constraints), `COPIED.md`, `scripts/licenses.ts`.
- The zip is at `/home/abhinav/.claude/uploads/51298092-b040-4845-a306-ecc9223f0ad4/9bed3d80-livegraph.zip`
  (sha256 in Global constraints); unzip it into an empty scratch folder; copy only the two viewer files.
- Test: unit, build check.

- [ ] **Step 1:** Tests: unit `the vendored files equal the zip's bytes` (first commit only; later patches are listed
  in CHANGES.md and the test checks the list); build `livegraph is not in the main chunk`.
- [ ] **Step 2:** → FAIL. **Step 3:** Vendor. **Step 4:** → PASS.
- [ ] **Step 5:** Commit `build(atlas): vendor livegraph's viewer (MIT, Aditya Mishra)`.

### Task K2: Force-layout kernel for Zen mode (atlas-core `force_layout`)

**Files:**
- Create: `crates/atlas-core/src/force.rs`: `force_layout(state: &mut ForceState, links: &[ForceLink], params:
  &ForceParams, iters: u32, isa: Isa) -> Result<()>`, the semantics of livegraph's `relayout` loop (read
  `atlas/web/src/vendor/livegraph/viewer.js` after H1): pairwise repulsion with the `d2 > 90000` cut-off, mover/mover
  strength, link springs (cross-group and hub rules), the pull toward the group anchor, damping 0.6, alpha falling
  over the iterations. Positions and velocities are f64 structure-of-arrays.
  - **Canonical order, with a spatial grid** (the user's request, 2026-12-26; the scalar reference is the definition):
    each iteration puts every node in a cubic cell of side h ≥ the cut-off radius (300, from `d2 > 90000`), its cell
    computed in shared scalar code; for each node i the candidates are the nodes of the 27 cells around its cell,
    cells visited z, then y, then x, each −1, 0, +1, nodes within a cell in index order, i itself left out; the nodes
    sorted by (cell z, y, x, index) give each node its place; repulsion summed over the candidates with four
    accumulators by the candidate's place mod 4 (each pair computed once, its term added to both rows), combined
    `(a0 + a1) + (a2 + a3)`, no separate tail, padding masked (ruled 2026-12-26 after K2's grid round); the cut-off as a lane mask; springs and anchor pulls after, in link and node order;
    positions updated at the end of each iteration; no FMA. It need not equal livegraph's original JS loop or the
    earlier n² order bit for bit; it must equal itself on every ISA, and give the n² forces within rounding.
- Modify: `lanes/{avx2,neon,wasm}.rs`, `lib.rs`, `wasm_abi.rs` (`atlas_force_layout`), `WASM_ABI.md`,
  `scripts/check-atlas-wasm.mjs`, `crates/atlas-build/src/bench.rs` (`bench force`).
- Create: `atlas/web/src/lib/zen/force.ts`: `forceLayout(input): Promise<Positions>` through the atlas-core loader.
- Patch the vendored viewer (listed in `CHANGES.md`): `relayout` takes an optional `opts.layoutKernel`; when given, it
  replaces the iteration loop; the seeded initial positions stay in the viewer.
- Test: `crates/atlas-core/tests/force.rs`, `atlas/web/tests/unit/force.test.ts`.

**Interfaces:**
- Produces: `forceLayout` for H2 (Zen passes it as `layoutKernel`).

- [ ] **Step 1:** Tests:
  - cargo `every_isa_equals_scalar_bit_for_bit` (random graphs of 1–1500 nodes, with and without movers);
  - cargo `groups_end_near_their_anchors` (the semantics hold: mean distance to own anchor below mean distance to
    others);
  - unit `wasm variants agree bit for bit`; `deterministic for the same seed`;
  - bench: 1500 nodes, simd128 against scalar, reported in the commit message (expected 3–4×; report what it is).
- [ ] **Step 2:** → FAIL. **Step 3:** Implement. **Step 4:** → PASS; the wasm check → all bit-identical.
- [ ] **Step 5:** Commit `feat(atlas-core): force-layout kernel with SIMD lanes for Zen mode`.

### Task K3: σ kernel (atlas-core `sigma_terms`, a portable ln), and as-fitted σ precomputed natively

**Files:**
- Create: `crates/atlas-core/src/ln.rs`: a portable natural log, a port of fdlibm's `__ieee754_log` (range reduction
  to [√½, √2), `s = f/(2+f)`, its polynomial constants), evaluated in a fixed order without FMA, identical in scalar
  and every lane width. Keep the Sun Microsystems notice; list the file in `THIRD_PARTY.md` (origin, licence notice).
- Create: `crates/atlas-core/src/sigma.rs`: `sigma_terms(jf: &[f64], jr: &[f64], atol: f64, isa: Isa, out_value:
  &mut [f64], out_bound: &mut [u8]) -> Result<()>` with H3's rule per element (non-finite → NaN = missing; both > atol
  → exact; one ≤ atol → `2(jf − jr)²/(jf + jr)`, bound 1; both ≤ atol → 0), and `sigma_total` summing terms per time
  in the canonical four-accumulator order, NaN left out and counted.
- Modify: `lanes/{avx2,neon,wasm}.rs`, `lib.rs`, `wasm_abi.rs` (`atlas_sigma_terms`, `atlas_sigma_total`),
  `WASM_ABI.md`, `scripts/check-atlas-wasm.mjs`.
- Modify: the D2 compile step (`atlas/build`, `compile-model.mjs`): the parity simulation also selects every `rx_*`
  id and writes `engine/fitted-fluxes.f64` (+ its column list in `engine/model.json`'s neighbour `fluxes.json`);
  `crates/atlas-build` `precompute` writes `engine/sigma.json` (t, total, per node, bound flags, missing counts, unit)
  natively (AVX2 when present); `atlas/FORMAT.md`, seal kinds.
- Test: `crates/atlas-core/tests/{ln,sigma}.rs`, pytest.

**Interfaces:**
- Produces: `atlas_sigma_terms`, `atlas_sigma_total` for H3 (`sigma.ts` calls them); `engine/sigma.json` for Zen when
  the browser cannot run the engine (`no-simd`) and while the engine warms up.

- [ ] **Step 1:** Tests:
  - cargo `ln_within_1_ulp_of_std` (10⁶ values over the f64 range, subnormals, 1, powers of 2) and `ln_bits_equal_on_every_isa`;
  - cargo `sigma_every_isa_equals_scalar_bit_for_bit`; `bound_never_exceeds_exact` (random pairs);
    `one_side_at_atol_is_a_bound`; `both_at_atol_is_zero`; `non_finite_is_missing`;
  - pytest `sigma.json is sealed and listed; fitted fluxes come from the parity simulation`.
- [ ] **Step 2:** → FAIL. **Step 3:** Implement. **Step 4:** → PASS; the wasm check → all bit-identical.
- [ ] **Step 5:** Commit `feat(atlas-core): sigma kernel with a portable ln, as-fitted sigma precomputed natively`.

### Task H2: Zen mode and the three-layer node

**Files:**
- Create: `atlas/web/src/lib/zen/graph.ts`: `zenGraph(g: Graph, fitted: SimResult, changed: SimResult | null,
  measured: MeasuredSeries): LiveGraphDoc` (`livegraph/1`): groups Kinases, Sites, TF activity, mRNA, Protein; links
  from `buildGraph` (F3) with their sign; `series` = your change (fitted when nothing is changed); a new `fitted`
  series per node; `data` = measured (t, y, sd); `meta.value.norm = "fitted"` (below).
- Patch the vendored viewer (each patch listed in `CHANGES.md`):
  - node drawing: thin solid ring at the as-fitted value, fill at your change, dashed ring at the measured value
    (livegraph's existing `dataAt`: a straight line between samples, only inside the measured range);
  - scale `fitted`: every value of a node divided by that node's as-fitted peak; fill capped at 1.5× the ring scale;
    a null draws no fill and the card says "no value";
  - legend: the exact Zen legend line (Global constraints), the groups, the link signs;
  - the theme fixed to `midnight`.
- Zen passes K2's `forceLayout` to the viewer as `layoutKernel`.
- Create: `atlas/web/src/lib/zen/Zen.svelte`: slim header (title, Exit Zen), the livegraph canvas (its own slim time
  bar, Orbit | Flow switch), and the knobs panel (F6). The header and the knobs panel take **livegraph's UI** in both
  site themes: `lib/zen/zen.css` maps the atlas tokens (surface, surface-2, border, ink, ink-2, ink-3, accent,
  accent-soft …) to livegraph's midnight variables (`--card`, `--card2`, `--line`, `--line2`, `--t1`…`--t3`,
  `--accent`) under the Zen root, and styles both as livegraph glass panels (translucent card, 10 px blur, 1 px line
  border, 12 px radius, livegraph's font stack and sizes, its segmented controls and buttons). The knob components
  are reused unchanged. The transport, the band and the curves are not rendered.
- Modify: `ExploreHeader.svelte` (button "Zen mode" immediately left of "Model card"), `Model.svelte` (`zen=1` in the
  URL; Exit Zen restores the view as it was). Space pauses.
- Test: unit `zen.test.ts`, e2e.

- [ ] **Step 1:** Tests:
  - unit `ring and fill share the node's as-fitted peak; the fill is capped at 1.5x`;
  - unit `a null value draws no fill`;
  - unit `groups and link signs follow the model`;
  - e2e `zen hides the band, the curves and the transport, keeps the knobs, and is dark in slate`;
  - e2e `zen's header and knobs take livegraph's palette, glass panels and font in both themes` (computed styles
    equal livegraph's variables);
  - e2e `zen's knobs panel hides and resizes like the Explorer's` (F5's splitter and sizes);
  - e2e `inhibiting the fixture's kinase (K10001) shrinks its sites' fill inside their ring`;
  - e2e `zen=1 on an unavailable model shows stored as-fitted values and no knobs` (Review focus 1, 2);
  - e2e `a 200-species model animates while a slider moves` (frame time p95 under 50 ms; Review focus 5);
  - e2e `similar and change points are absent in zen`.
- [ ] **Step 2:** → FAIL. **Step 3:** Implement. **Step 4:** → PASS.
- [ ] **Step 5:** Commit `feat(atlas): Zen mode with livegraph's orbital network`.

### Task H3: Flow shows σ

**Files:**
- Modify: `atlas/build/` (the D2 step that writes `engine/knobs.json`): add `reaction_pairs: [{node, forward,
  reverse}]` and `unpaired: [reaction_id]`, found from the SBML's reactions: two reactions pair when one's net
  stoichiometry (products minus reactants, modifiers ignored) is the exact negative of the other's; `node` is the
  species the forward reaction produces; with the reference models this pairs transcription ⇌ mRNA decay, translation
  ⇌ protein decay, phosphorylation ⇌ dephosphorylation, and leaves phospho-decay unpaired. `types.ts` `Knobs`
  follows; the invented snapshot is rebuilt.
- Modify: `lib/engine/engine.ts`: the request's selections add every `rx_*` id in `model.json`; `SimResult` gains
  `fluxes: Map<string, Float64Array>`.
- Create: `atlas/web/src/lib/zen/sigma.ts` (the terms and totals come from K3's kernels; `sigmaTerm` states the rule
  and is the test oracle; with the engine unavailable for `no-simd`, Zen reads `engine/sigma.json`):
  - `sigmaTerm(jf: number, jr: number, atol: number): { value: number | null; bound: boolean }`:
    - either flux non-finite → `{value: null}`;
    - both > atol → `(jf − jr)·ln(jf/jr)`, `bound: false`;
    - exactly one ≤ atol (that side counted as 0) → `2·(jf − jr)²/(jf + jr)`, `bound: true`;
    - both ≤ atol → `0`;
  - `sigma(result: SimResult, k: Knobs, atol: number): { t: Float64Array; total: Float64Array; perNode:
    Map<string, Float64Array>; bound: Uint8Array; missing: Uint16Array; unit: string }`;
  - `unit`: "k_B/<time unit>" when every species amount is dimensionless in `model.json` units; otherwise
    "k_B · <amount unit>/<time unit>" from the declared units; none declared → "in the model's units".
- Patch the viewer (Flow mode only, listed in `CHANGES.md`): dots around each node follow its σ term; the heartbeat
  tempo follows total σ; a σ(t) line with the readout ("σ = … k_B/min", "σ ≥ … k_B/min" when any term is a bound,
  "over <n> of <m> pairs" when terms are missing) in a corner; the legend adds "σ, opposite reactions paired (computed
  by the atlas)" and "phospho-decay left out"; a node card shows its σ term ("σ ≥ … (one-way, lower bound)" for a
  bound).
- Modify: `docs/atlas/GAPS.md` (true dissipation needs ATP hydrolysis free energies the models do not have);
  `docs/atlas/index.md` gets the σ definition and the references, each checked against its DOI.
- Test: pytest, unit `sigma.test.ts`, e2e.

- [ ] **Step 1:** Tests:
  - pytest `pairs found by opposite net stoichiometry; phospho-decay unpaired`;
  - unit `exact term`, `one side at atol gives the bound and flags it`, `both at atol give 0`, `a hair above atol is
    exact and finite`, `a non-finite flux makes the term missing, not 0` (Review focus 3, 4);
  - unit `the bound never exceeds the exact term` (random pairs; ln x ≥ 2(x−1)/(x+1));
  - unit `unit is k_B/min for dimensionless amounts and derived otherwise`;
  - e2e `flow shows the sigma readout with ≥ after a kinase knockout`;
  - e2e `a node card shows its sigma term`.
- [ ] **Step 2:** → FAIL. **Step 3:** Implement. **Step 4:** → PASS.
- [ ] **Step 5:** Commit `feat(atlas): Flow shows the entropy production rate, opposite reactions paired`.
- [ ] **Step 6:** Push `feat/atlas-zen` and open its PR (base `feat/atlas-pages`). Do not merge.

---

## Part I — Docs, screenshots, PRs (on `feat/atlas-zen`)

### Task I1: Docs and screenshots

**Files:**
- Modify: `docs/atlas/index.md` (three pages; the Explorer: what is simulated, by what, how to read it; change points;
  top k; Zen mode and σ), `docs/atlas/GAPS.md` (no refit; experiments limited to PhosKinTime's; σ's limits),
  `docs/running_without_docker.md` (no SQL), `README.md` atlas lines.
- Modify: `atlas/web/tests/e2e/atlas.spec.ts`: screenshots of Home, Study and the Explorer in Slate and Midnight,
  Cascade and SBGN, the band closed and open, top k, Zen Orbit and Zen Flow.
- Copy the v4 mockup to `docs/superpowers/mockups/2026-12-25-explore-the-model-v4.html`.

- [ ] **Step 1:** `npm run test:e2e` → all green; `uv run --only-group docs zensical build --strict` → no warnings.
- [ ] **Step 2:** Zip the screenshots and send them to the user with the summary.
- [ ] **Step 3:** Push and update the PRs. Do not merge.
