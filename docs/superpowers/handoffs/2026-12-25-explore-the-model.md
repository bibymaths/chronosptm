# Handoff: Explore the model, and a leaner atlas

Written 2026-12-25 at the end of the design session. **Implementation starts in the next session.**

## Status

- The user approved the design and the plan ("Yes, plan is good"). Nothing is implemented yet.
- Points 1–5 that were flagged for confirmation were accepted as written:
  1. "All Svelte, Vite stuff" means the atlas's own duplicate components go; Svelte and Vite stay.
  2. Rivals becomes phoskintime-vis Compare, two runs at a time; the atlas's own all-runs fit-score table goes.
  3. The atlas drives sbmlsim-core directly; sbmlsim-web is not used.
  4. Edge weights and time windows are lifted into parameters at build time, with a parity check.
  5. AVX2 runs only natively (atlas-build); the browser uses wasm SIMD.
- **Execution method: not chosen yet.** Ask the user first. The recommendation given was subagent-driven
  (superpowers:subagent-driven-development); the other choice is native (superpowers:executing-plans).

## Read first

1. Design: `docs/superpowers/specs/2026-12-25-explore-the-model-design.md`.
2. Plan: `docs/superpowers/plans/2026-12-25-explore-the-model.md`. Six parts, one branch and PR each, from `main`:
   - A Look;
   - B Remove what the vis packages already do;
   - C Speed and repeats;
   - D Model files in the snapshot;
   - E Change points in atlas-core;
   - F Explore the model.

   Order: A → B → C, then D and E, then F.
3. The approved mockup: `docs/superpowers/mockups/2026-12-25-explore-the-model-v2.html`. Open it in a browser with
   the user's choices: `?layout=drawer&style=cascade&scheme=slate&fam=tonal` (light) and
   `?layout=drawer&style=cascade&scheme=midnight&fam=tonal` (dark).
   - Other layouts: `closed`, `stage`, `frames`, `phone`, `buttons`. Tabs: `tab=experiments|params|changes`.
   - Its `layout=schemes` sheet needs screenshots that were not committed.
   - Every name and value in it is invented.

## Facts checked this session

Use these; don't re-derive them.

- **sbmlsim-core 0.106.0** (npm, MIT, by Matthias König), probed in Node 26 on the reference fixture
  `atlas/tests/fixtures/study_reference.pkt.zip` (root folder `by_reference.pkt/`):
  - **Compile:** `createCompiler({compiler})` then `.compile(sbml)` returns `{wasm, description}`, `model/2`
    contract. Compiling the fixture's `provenance/model/model.xml` took 66 ms and gave a 21 KB module.
    - The model is SBML L3V1 with 18 assignment rules and 5 `piecewise`. It compiled even though the compiler's
      doc comment says L3V2.
  - **Run:** `createRuntime({engine, mathlib})`, then `instantiate(wasm, description)`, then `simulate(request)`.
    The request has the fields `contract: "simulation/1"`, `start`, `end`, `output.uniform.steps`, `preinit`,
    `changes`, `steady_state`, `selections`, `settings`; see the README example. For many calls use
    `prepare(request, {varying})` and `simulatePrepared(plan, values)`. In a page, use the pool:
    `createPool`, `addModel`, `simulate`.
  - **Selections** are the SBML species ids (`X_P10001_S_5`, `R_P10001`, `P_P10001`, …), not the `meta_…` metaids.
  - **Timing:** the first simulation (0–240, 241 rows) took 21 ms, then about 1.6 ms each (100 in 164 ms).
  - **Check:** `preinit [["ck_K10001", 0]]` zeroes `X_P10001_S_5` (the knockout works as expected).
  - **Size:** `runtime/compiler.wasm` is 10.4 MB, so compile at build time, never in the browser.
- **The fixture's SBML parameters** (36): `ck_K10001`, `A/B/C/D/E_<protein>`, `Dp_<protein>_<site>`, `Ptotal_*`,
  `TFinput_*`, `q_*`, `synth_*`, `tf_scale`, `S_<protein>_<site>`, `Kt_K10001`. `K_K10001` (the kinase drive),
  `TFD_T10001`, `S_*` and `TFinput_*` are assignment rules: the edge weights are literals inside them, which is why
  plan task D2 lifts them.
- **cpdust:** `~/Documents/phoskintime/rust/cpdust/src/lib.rs`, 441 lines, BSD-3-Clause, no dependencies, edition
  2024 (`#[unsafe(no_mangle)]`). Tag `v0.8.0` is commit `f3d3b703861f46f7957bc25707e2e04d6d12c621`; the file is
  unchanged since `2e702d3`.
  - PhosKinTime's Explorer calls `cp_detect(y, n, 0 /*MBIC*/, CP_FLOOR = 0.1, out)` (`explorer.js:761,789`).
  - `detect` = centre, scale by max(MAD noise, 0.1 · range), `dust`, `merge_ramps`.
- **atlas-core:**
  - ISA API: `Isa::available()`, `Isa::detect_best()`, `is_available()`, `code()`; lanes in `src/lanes/`
    (`avx2.rs`, `neon.rs`, `wasm.rs`);
  - wasm exports are named `atlas_*` (`atlas_alloc_f32`, `atlas_abi_version`, …);
  - three wasm builds via `scripts/build-atlas-wasm.sh`; parity via `scripts/check-atlas-wasm.mjs`;
  - workspace edition 2021, rust-version 1.86.
- **Vis tags:**
  - kinopt-vis v0.12.0 = `3d99228b6a05a2cafe4905691efc8b2ab55c4e83`;
  - tfopt-vis v0.3.0 = `ad20baaa6a244b830512a1838f59b5a20520c6af`;
  - phoskintime-vis v0.6.0 = `e6263a3b8163899a9e857c7a75c7bf3b79773404` (already vendored at `atlas/web/src/vendor/pkv`).
- **What the vis packages already have:**
  - kinopt-vis and tfopt-vis each have `src/lib/resim/` (KinOpt's or TFOpt's model recomputed in the browser,
    parity-tested) and `src/lib/ui/WhatIf.svelte`. This is why the atlas's `compute/additivity.ts` goes.
  - phoskintime-vis `ui/Compare.svelte` is vendored but imported nowhere today. So are `model/provenance.ts`,
    `ui/CommandPalette.svelte` and `ui/RunHeader.svelte`.
- **Docs build:** `uv run --only-group docs zensical build --strict`. Pages outside the nav are fine
  (`docs/proposals/` works the same way).

## Rules that still hold

- **Auto mode:**
  - never run `pixi run phoskintime run …` in bibymaths/phoskintime;
  - never force-push or rewrite history there.
- **Other repositories:**
  - work only in chronosptm; read others, never change them;
  - phoskintime-core belongs to another session: read only, no cargo, no writes; its `/tmp/claude-1009` folders are
    not ours;
  - real TGF-β data (`phoskintime-subnets`, `phoskintime-baselines`, any `data/real`) is never copied, committed or
    published.
- **Merging and releases:**
  - never merge, tag, release or deploy without the user asking in so many words;
  - every GitHub release triggers Zenodo, so ask first;
  - `v*` tags are immutable (ruleset).
- **Commits:**
  - commit about every 10 minutes, Conventional Commits, in small steps;
  - commits end with the session's Co-Authored-By and Claude-Session lines;
  - PR bodies end with the Claude Code line and the session link.
- **At the end of a part:**
  - zip the screenshots and send them with the summary;
  - the user wants to see the site before a PR merges.

## Environment

- Node v26.2.0. Playwright Chromium `chromium-1255` in `~/.cache/ms-playwright` (the atlas's own
  `atlas/web/node_modules/playwright`). pixi 0.87.0.
- `target/` (2.7 GB of Rust builds) was kept on purpose.
- The scratchpad of the design session (mockup screenshots, the sbmlsim-core and sbmlsim-web `npm pack` copies, the
  probe script) may be gone. To repeat the probe, `npm pack sbmlsim-core@0.106.0` into an empty folder and follow
  the facts above.

## First steps next session

1. Ask the user to choose the execution method.
2. These documents are on branch `docs/explore-the-model-plan`, PR #35. If it is merged, `git switch main && git pull`.
   If not, ask whether to merge it first. Until then, read the files with
   `git show origin/docs/explore-the-model-plan:<path>`. Part A still branches from `main`.
3. Branch `feat/atlas-look` and start plan task A1.
