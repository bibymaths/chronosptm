# Explore the model, and a leaner atlas: design

Date: 2026-12-25. Status: amended by the user's steer (v3 and v4 mockups), for final review.
Plan: `docs/superpowers/plans/2026-12-25-explore-the-model.md`.
Mockups the user approved:
- v2 (`docs/superpowers/mockups/2026-12-25-explore-the-model-v2.html`): look, tonal buttons, curve cards, transport.
- v3 (`2026-12-25-explore-the-model-v3.html`, screens 01–13): three pages, the map of what moves and what goes.
- v4 (`2026-12-25-explore-the-model-v4.html`, screens 14–18): network band, Experiments, top k, Zen mode.
Where v2 and v3 disagree with this text or with v4, this text and v4 win.

## Why

The atlas shows what the PhosKinTime ecosystem computed, but a visitor cannot move the fitted model. The user wants
the fitted model of a run to become something to play with: every parameter and every PhosKinTime experiment as a
knob, the network reacting visibly, the time course played fast or slow. The atlas must also be lean: three pages,
and nothing that phoskintime-vis, kinopt-vis or tfopt-vis already show.

## What the user decided

- **Three pages: Home, Study and Model.** "Model" is what the code calls a run. Opening a model opens the Explorer.
  Everything else on today's site moves into the Explorer (or Home and Study), or goes. The v3 map (screen 01) is
  the plan, including its "confirm" and "proposed" rows.
- **KinOpt and TFOpt companion bundles go**, with every panel that shows them: the vis tools already do.
- Light mode **Slate**, dark mode **Midnight**, **tonal** buttons. Home (Slate) with search, and the Study page, as in
  v3.
- **No phone support.**
- **Network styles: Cascade (default) and SBGN.** Living is removed. Dark mode keeps both layouts and changes only
  their colours.
- **The network is a full-width band on top**, above the curves, **closed by default** to one thin bar.
- The Experiments tab uses **the same layout as the Parameters tab**.
- The connection from an entity to its edges (edge hover card with evidence) stays as in v3.
- **Zen mode**: a button left of Model card. It removes the time bar, the network band and the curves panel, keeps
  the right panel (Experiments, Parameters, Changes), and shows the user's orbital network viewer (livegraph). It must
  be easy to read what it shows.
- **Similar curves stay as a "top k" option in the Explorer** (k chosen by the visitor), never in Zen mode.
- **The SQL page and DuckDB-WASM go.** They are archived for the user in
  `~/Documents/chronosptm-archives/atlas-sql-duckdb-2026-12-25.zip` (done).
- **Change points**: when ticked, every curve on a plot gets marks: as fitted, your change and measured.
- The model engine is sbmlsim-core (wasm, SIMD) until phoskintime-core has these functions.
- The PEtab problem and the fitted SBML are not drawn by the atlas: buttons open them in sbml4humans.de and petab.de.

## Goals

1. Home, Study and Model (the Explorer) for each public PhosKinTime run, matching v3 and v4.
2. Zen mode: the orbital network, with σ in Flow.
3. Nothing the vis tools already show, no SQL, no phone layouts; every file no route reaches is deleted.
4. Each run's fitted SBML and PEtab problem are published as snapshot files, linked to sbml4humans and petab.de
   (done, part D).

## Non-goals

- No refitting, no new model, no parameter estimation in the browser.
- No change to any other repository. phoskintime-core is not used: it has no release and no wasm harness yet.
- No AVX2 in the browser. Browsers have 128-bit wasm SIMD only. AVX2 runs natively, in atlas-build.
- No phone or tablet layout.

## Anti-goals (failure even if it works)

- A simulated curve that can be read as a measured or stored model value. Every simulated value is named
  "simulated by the atlas" in words; colour and dash only repeat the words.
- A knob that silently does nothing. If the engine cannot reproduce the run's stored trajectories, the page says so and
  offers no knobs for that run.
- Clutter coming back: no caption under the network, no number on every node, no paragraph in a knob panel.
- A σ that looks like a measured heat or a true dissipation. It is always "σ, opposite reactions paired (computed by
  the atlas)".

## Constraints (the atlas's ground rules, unchanged)

- Everything happens in chronosptm. Copied code keeps its notice and is listed with origin, version and commit or
  hash (`atlas/web/COPIED.md`, written by `npm run copied`; Rust files in `THIRD_PARTY.md`).
- Measured, derived (ptmcurve), model and computed-by-the-atlas values are never mixed, and each is named in words.
  Null is missing, never zero. Nothing is imputed.
- Never invent an accession, citation, licence, unit, version or number. Every value traces to a snapshot file with a
  sha256. A run whose licence does not allow publication never reaches the site, nor do its model files.
- The existing API, frontend, docker-compose and the no-Docker setup keep working.
- No merge, tag, release or deploy without an explicit request. Every GitHub release triggers Zenodo: ask first.

## Approaches

### Engine

- **(a) The atlas drives sbmlsim-core directly** from its own Svelte page: models compiled at build time, simulated
  in sbmlsim-core's worker pool, the network and curves drawn by the atlas. **Picked (my call), built (F1).** Only
  this way can every parameter be a knob, and only this way does the engine give every reaction's rate, which σ needs.
- (b) Embed sbmlsim-web panels from a per-run export by PhosKinTime's Python. Rejected: only the knobs that export
  declares, its own look in a shadow DOM, and a Python step per run that the atlas does not run.
- (c) A hybrid. Rejected: two state models for one page, and the same knob limit as (b).

### Change points

- **Port `cpdust` into atlas-core** (BSD-3-Clause, PhosKinTime v0.8.0, `rust/cpdust/src/lib.rs`, commit
  `64c8f8664c6968a1486483a719035a92fdac0126`; the tag object is `f3d3b703…`). SIMD lanes in the scalar, AVX2, NEON,
  simd128 and relaxed builds, bit for bit. **Picked, built (part E).**

### Network layout

- **Layered layout in TypeScript**, SVG, attributes written in place, at most 30 frames a second. **Picked.**
  Cascade lanes run left to right, which suits the full-width band.

### Zen mode's orbital network

- **(a) Vendor the user's livegraph viewer** (1.0.0, MIT, © 2026 Aditya Mishra), patched for the three-layer node and
  σ. **Picked (the user's code, the user's choice).** It has no dependencies and draws on a 2D canvas.
- (b) Write an orbital view from scratch. Rejected: the user asked for their code.

### σ when a pair is one-way (user's choice among six)

- **(C) Exact σ where finite, a guaranteed lower bound where a side is zero. Picked by the user.**
- Rejected: leave the term out; a floor under every flux (an invented number); draw flux and force apart; cap the
  drawing only; a structural rule by experiment.

## The design

### Look

- **Tokens:** as built in part A (Slate and Midnight, see `atlas/web/src/atlas.css`): accent, change, up, down, net-bg,
  glyph, level-1, level-2, ring, halo-up, halo-down and grid, in both schemes.
- The tokens override the vendored `--pkv-*` tokens, so the vendored plot helpers follow. Text pairs meet WCAG AA,
  checked by a test.
- **Theme choice:** the first visit follows `prefers-color-scheme`; the toggle persists the choice.
- **Tonal buttons:** no border, accent-soft fill, accent text, radius 10 px; the primary button filled with the accent;
  segmented controls as a sunken track with a raised chip; tabs as a soft pill.
- **Desktop only.** The layout is built for 1024 px and wider. Narrower windows scroll sideways and show one line:
  "Made for screens 1024 px and wider." No `@media` rules for small screens, no bottom sheet.

### Pages and routes

| route | page |
|---|---|
| `#/` | Home |
| `#/study/<key>` | Study |
| `#/model/<run_id>` | Model, which is the Explorer |

- A top bar on every page: the atlas name, search, theme toggle. No sidebar of pages.
- **Old links keep working** (the Zenodo release and the docs carry them):
  - `#/run/<id>` → `#/model/<id>`;
  - `#/protein/<acc>`, `#/site/<id>`, `#/kinase/<id>`, `#/tf/<id>` → the Explorer of a model that fits that entity,
    with it chosen (the same rule as Home search); kinases are Explorer entities like transcription factors;
  - every other old route (`network`, `files`, `sql`, `source`, `similar`, `about`, unknown) → Home with one line:
    "That page moved into the Explorer." (or "…into Home's Data sources." for `about`).

### Home

- Search: studies, models and entities. Choosing an entity opens the Explorer of a model that fits it, at that entity.
  The model is the study's best by distance to measured; if several studies fit, the first in the study order.
- What the snapshot holds (counts), the studies, "Cite this snapshot" (from `citing.md`), and a footer with data
  sources and licences.
- **Data sources drawer:** sources, licences, and "left out, and why" (what About showed).

### Study

- Citation, licence and design; its models, each with "Explore the model"; the entities measured; the files.
- **Data sources drawer:** provenance and the ChronosForge record.

### Model (the Explorer, `#/model/<run_id>`)

- **Header:** breadcrumb (Home › study › model), title, **Model switcher** ("Model 1 of 3 ▾": the study's other
  models with their distance to measured), one provenance line. Buttons, right, in this order: **Zen mode**,
  **Model card**, sbml4humans, petab.de, Share, Export.
- **Network band**, top, full width of the area left of the knobs panel:
  - closed (default): one thin bar `▸ Network · Cascade | SBGN`, with the count of changes;
  - open: about 320 px tall. Cascade lanes Kinases | Sites | TF activity | mRNA | Protein, left to right, compact node
    tiles (sparkline of "as fitted" solid and "your change" dashed, with the playhead); a lane with many nodes scrolls
    inside the band. SBGN: Activity Flow glyphs.
  - a changed node gets a halo and a ▲ or ▼, never a number. Numbers appear only in the hover card (as fitted, your
    change, measured nearest in time) and in the curve cards.
  - an edge hover card: weight, and evidence with source, licence and reference.
- **Curves**, below the band: the entity strip (name, kind, accession, picker), chosen | changed | all, 2×2 cards
  (measured, as fitted, your change; the derived (ptmcurve) curve behind a chip), a distance chip per card, the
  "Show where the dynamics change" tickbox, and **Similar: off | top k**.
- **Scale: fold change by default, log2 fold change as an option** (the user, 2026-12-26: model output and data are
  positive in general, so a log2 line is not the default view). A control at the bottom of the knobs panel,
  `Scale: Fold change | log2 fold change`, sets one scale for the whole Explorer: the curve cards (measured, as fitted,
  your change, the dose lines and the Δ view), the network band (sparklines, the node hover card's numbers) and the
  CSV. An edge's weight is a model parameter, not a fold change: the edge card shows it the same on both scales and
  says so.
  - Fold change (default): model lines are the fold change over t = 0, positive; measured values stored as log2 fold
    change are drawn as 2^value and named so ("measured, as fold change from its log2 values (computed by the
    atlas)"); measured values stored as fold change are drawn as they are. A value at or below the solver's tolerance
    is drawn as it is (no gap on this scale), but its number is never shown as if it were a measurement: the hover
    and node cards say "at the solver's floor (≤ atol 1e-8)" in place of its digits, the card says once that such
    values are drawn as they are, and the CSV keeps the number and names the floor in the column. Whether a value is at
    the floor, and whether a line moves beyond the engine's tolerance, is judged on amounts (the tolerance is stated in
    amounts), whatever the view scale.
  - log2 fold change: today's view — log2 of each line, a value at or below the tolerance a gap with its note, a
    measured value ≤ 0 has no log2 and is left out, counted.
  - The distance to the measured data does not change with the scale: it stays on the comparison scale of
    `compute/residuals.ts` (SIMILARITY).
  - It is in the link (`scale=log2`; fold change is the default and is left out). Zen's node sizes stay on the positive
    scale (a size cannot be a log).
- **Knobs panel**, right, 330 px, hideable to a rail: Experiments | Parameters | Changes; the Scale control at its
  foot.
- **Transport**, bottom: play, loop, time readout, scrubber with measured-time ticks, speed, linear or log time, engine
  status, Data sources.
- **Three panels, each can be hidden and resized** (the user's request): the network band, the curves (plots) and the
  knobs panel.
  - Hide: the band folds to its thin bar, the curves fold to a thin bar `▸ Curves`, the knobs fold to a 48 px rail;
    the band and the curves cannot both be hidden (hiding one when the other is hidden opens the other). When the
    curves are hidden, the open band takes their height.
  - Resize: a splitter between the band and the curves (band height 160 px up to the room left after the curves'
    240 px minimum), and a splitter between the main column and the knobs panel (knobs width 280–560 px). Splitters are
    keyboard operable (`role="separator"`, arrow keys, Home/End) and a double click restores the default size.
  - Shown or hidden is view state, in the URL (`net`, `plots`, `knobs`); sizes are a personal preference, kept in
    local storage, not in share links.
  - Zen mode's knobs panel can be hidden and resized the same way.
- **Model card drawer** (what the Run page was): fit, provenance, files with downloads and sha256, and how the model
  was checked (parity).
- **Data sources drawer** for this model.
- **Unavailable:** a model the engine could not reproduce shows its stored curves, the reason in one sentence, and no
  knobs.
- **URL state:** `style`, `net=open|closed` (default closed), `plots=open|closed` (default open), `knobs=open|closed`, `t`, `cp=1`, `dd=1` (Δ change view of the dose response), `scale=log2`, `entity`,
  `sim=k[:pool]`, `zen=1`, and the changes as `x=<list>`. Copy link and Share reproduce the view exactly.

### Knobs

- **Experiments**, as PhosKinTime defines them (`docs/Documentation/experiments.md` at v0.8.0), in the Parameters
  layout:
  - a filter box on top; foldable groups with a count; groups with more than 8 rows start folded;
  - every target is its own row, with its own slider or toggle, ◆ marking "no change" (the model as fitted), and a
    status in words ("no change", "80 %", "removed", "kept");
  - groups: Inhibit a kinase (fraction 0–100 %), Knock out a kinase (toggle), Knock down a gene (fraction), Remove an
    interaction (toggle per TF → gene or kinase → site edge), Withdraw a stimulus (two sliders: at t_off, over τ),
    Preset D5 (one row with Apply: every kinase inhibited to 50 %, every gene's transcription halved);
  - a row's `⋯` opens its options: the time window t_on … t_off for an inhibition, and Dose response (that row at 0,
    25, 50, 75 and 100 %, drawn as a fan; the runs go one after another, because a newer simulation aborts an
    older one). At 0 % the model is the model as fitted, with the same baseline, so the 0 % curve is not drawn and
    not simulated: the fan is 25, 50, 75 and 100 %, and the legend says "dose 0 % is the model as fitted". Every dose
    line's fold change is over that baseline, so a note about it ("no fold change") is said once for as fitted and all
    the dose lines. Every dose label and curve must be readable and clean:
    - labels sit at the line ends and never overlap each other, the playhead or the axis; when they would, they are
      spread apart with at least one line of text between centres, joined to their line ends by thin leaders;
    - lines that end within a pixel of each other share one label ("25–100 %", or "25, 50 %");
    - the dose lines are graded from light (25 %) to full (100 %) in the change colour and dotted, so their order reads
      without colour; the words in the labels name them;
    - the y-axis covers measured, as fitted and your change, and each dose line unless that line would make the span
      more than 3× wider; such a line runs to the chart's edge and its label says where it goes, in words
      ("100 % ↓ to −20.3 by 240 min");
    - one tickbox "Δ" beside the Dose response switch (its accessible name and hover in words: "Δ: each dose as its
      change from the model as fitted") turns the card into the change view, for the dose response only: as fitted is
      the zero line, and each dose line (25–100 %) is drawn as its change from as fitted at each time — on fold change
      FC_dose(t) − FC_fitted(t), on log2 fold change the difference of the log2 values — so the curves read as troughs
      and bumps stacked from top to bottom as the dose grows. Your change, measured values and change points are not
      drawn in this view, and a line says so (the user: Δ is for the dose response; no residuals). The axis reads "Δ <scale> from as fitted (computed by
      the atlas)"; a time where either value is missing is a gap, never zero; the same
      label rules hold, except that in Δ there is no fixed reference line: each dose line is weighed against the span
      of the lines drawn before it (25 % first), so a line runs to the edge only when it alone would widen that span
      more than 3×; the CSV names each Δ column so. It is in the link (`dd=1`) and is off by default;
  - no "Add an experiment" menu.
- **How an experiment becomes a model change:** each maps to values of the lifted parameters (built in F2).
- **Parameters:** every row of the run's `tables/parameters.parquet`, grouped by layer. Each slider shows the bounds,
  the fitted value ◆, the profile band, and the status in words (at bound, not resolved, fixed). Values are clamped to
  the bounds.
- **Changes:** the list of what was changed, with reset one, reset all, and copy link. "Distance to the measured data"
  is the RSS at the measured times, as fitted and with your change, per entity and in total, computed by the atlas
  with the `compute/residuals.ts` rules.

### Change points

- **The tickbox:** "Show where the dynamics change", in the curves header and on the network bar.
- **The detector:** PhosKinTime's own (Gaussian mean changes, MBIC, DUST pruning, noise floor 0.10 of the range, ramps
  merged).
- **Every curve on a plot gets marks:**
  - as fitted and your change: `detectBatch` in the browser on the simulated grid;
  - measured: `detectBatch` on the stored measured values at the measured times, each finite run on its own; a run of
    fewer than 3 points gets no marks; nothing is imputed;
  - each mark takes its curve's line style; the hover names the curve ("measured: changes between t = 30 and 60");
    the legend reads "<curve> — change point (computed by the atlas, cpdust)".
- Ticks on each Cascade sparkline and marks on the scrubber.
- **Fallback:** when the engine is Unavailable, the precomputed `engine/changepoints.json` (stored trajectories) is
  used for the model marks.
- Not in Zen mode.

### Similar: top k

- In the curves header: `Similar: off | top k`, `k ◀ 5 ▶` (1 to 20, default 5), `pool: model | measured | both`
  (default model).
- **The pool picks the query, and so the kind of the matches** (the rules never compare a model curve with a measured
  one, so a model query can only find model curves):
  - *model*: the card's model curve — "your change" when there is one, searched live with atlas-core's kernels;
    otherwise as fitted, answered from `similarity/` (the precomputed index holds 20 per curve). The k nearest model
    curves.
  - *measured*: the card's measured curves (one per replicate, in the run's study), answered from the index; their
    lists are merged, each curve once at its smaller distance. The k nearest measured curves. Your change does not
    change them, and the card says so. A card with no measured curve says why.
  - *both*: the k nearest of each, up to 2k lines, never ranked against each other (their value types differ); each
    match's hover names its kind and units, and the two kinds are drawn with different dashes as well as named.
- Fewer than k comparable curves: the card draws what there is and says "n of k: only n curves can be compared
  with it" (the rules leave out the same entity in the same study). Derived (ptmcurve) curves are not a pool here.
- **The rules** are the existing ones (`docs/atlas/index.md` "Similar curves", `atlas/FORMAT.md`): same value type,
  minutes, the range both cover, distance in noise units where both noises are known and "unscaled" otherwise; flat
  curves left out and counted; "similar" means this readout cannot tell them apart.
- **In the cards:** the k matches as thin grey lines; a hover names entity, study, distance and range compared;
  clicking a match opens that model's Explorer at that entity.
- **In the network band:** the cards' own nodes and the nodes of this model whose entity is a match's entity stay
  bright (a match belongs to this model when it is a model curve of this run or a measured curve of this run's study);
  the rest dim.
- Never in Zen mode.

### Zen mode

- **Entering:** the Zen mode button (left of Model card), or `zen=1` in the URL. **Exit Zen** returns to the view as it
  was.
- **What stays:** a slim header (title, Exit Zen) and the knobs panel (Experiments | Parameters | Changes), **styled as
  livegraph's own UI** in both site themes, so Zen mode stands alone (the user's choice): livegraph's midnight palette
  (`--card`, `--card2`, `--line`, `--line2`, `--t1`…`--t3`, `--accent` from its `viewer.css`), its glass panels
  (translucent card, 10 px blur, 1 px line border, 12 px radius), its font stack and sizes, and its segmented controls
  and buttons. The atlas's knob components are reused; inside Zen the atlas tokens are mapped to livegraph's, so the
  same rows, sliders, tabs and buttons take livegraph's look.
- **What goes:** the transport, the network band and the curves panel, completely.
- **The orbital network** fills the rest, **always dark** (also in Slate). It is livegraph's viewer, vendored in
  `atlas/web/src/vendor/livegraph/` and loaded as its own chunk only when Zen opens.
- **Groups:** Kinases, Sites, TF activity, mRNA, Protein (species kinds kinase, site, tf, mrna, protein from
  `engine/knobs.json`). **Links:** the model's edges (`kinase-site`, `tf-gene`, and mRNA → protein), signed by the
  edge value's sign (1 activates, −1 inhibits).
- **A node has three layers:**
  - thin solid ring: **as fitted**;
  - fill: **your change** (simulated by the atlas); equal to the ring when nothing is changed;
  - dashed ring: **measured**, a straight line between samples, only between the first and last measurement.
  - Scale: each node against its own as-fitted peak; ring and fill on the same scale; a fill above the fit grows past
    its ring, capped at 1.5×. A null value draws no fill and the card says "no value".
- **Legend, short:** `ring: as fitted · fill: your change · dashed: measured`, the groups, and the link signs.
- **Time:** livegraph's own slim time bar inside the canvas; it plays by itself, Space pauses.
- **Orbit | Flow**, livegraph's own switch. Orbit as livegraph draws it. Flow is below.
- Similar, change points and the curve cards are not part of Zen mode.

### Flow: the entropy production rate σ

- **Definition** (the form Rao and Esposito 2016 give for reversible elementary mass-action reactions, applied here
  to opposite pairs; every citation is checked against the paper before it reaches the site, docs/atlas/index.md):
  σ = Σ over pairs of (J⁺ − J⁻) · ln(J⁺ / J⁻).
- **Pairs.** The atlas reads every reaction as one-way (PhosKinTime writes `reversible="false"`; a site's
  phosphorylation may be marked reversible where its fitted drive is negative, a flag the atlas does not read and a
  negative rate that the bound counts as zero, see GAPS), so opposite reactions are paired as each other's reverse:
  - mRNA: transcription (J⁺) ⇌ mRNA decay (J⁻);
  - protein: translation (J⁺) ⇌ protein decay (J⁻);
  - site: phosphorylation (J⁺) ⇌ dephosphorylation (J⁻);
  - phospho-decay has no opposite: left out, and the legend says "phospho-decay left out".
- **Fluxes:** the engine's reaction rates (the `rx_*` selections of `model.json`), from the "your change" simulation
  (equal to as fitted when nothing is changed), on the simulated grid.
- **Per pair, at each time:**
  - both sides above the run's solver atol: the exact term;
  - exactly one side at or below atol: the lower bound 2 (J⁺ − J⁻)² / (J⁺ + J⁻), which follows from
    ln x ≥ 2(x − 1)/(x + 1), with each side at its own value (a negative value counts as zero) — counting the small
    side as zero could exceed the exact term; the term is marked "≥";
  - both sides at or below atol: 0.
- **Total:** the sum of the terms; shown as "σ ≥ … k_B/min" when any term is a bound, "σ = … k_B/min" otherwise.
  A missing term is never counted as zero: every term is ≥ 0, so the sum of the terms present is a lower bound, shown
  "σ ≥ … (n terms missing)"; when every term of a time is missing, σ at that time is missing (null), never 0.
- **Unit:** k_B times the reactions' rate unit (`fluxes.json`): `k_B/min` when every paired reaction's rate is in
  1/min (the reference models: dimensionless amounts, time in min). When the rate units disagree or are not stated, the
  unit is not given and the readout says "in the model's units".
- **Label:** "σ, opposite reactions paired (computed by the atlas)". It is a model-based estimate, not the true heat
  output (that would need ATP hydrolysis free energies the models do not have; listed in `docs/atlas/GAPS.md`).
- **Drawing:** the dots around each node follow that node's σ term; the heartbeat tempo follows total σ; a small σ(t)
  line with the readout sits in a corner. A node's card shows as fitted, your change, measured and its σ term ("σ ≥ …
  (one-way, lower bound)" where it is a bound).

### Engine and model files (built, parts D and F1)

- **Published per run:** `runs/<run_id>/model.xml` and the `petab/v1`, `petab/v2` folders, under the run's licence
  gate.
- **The engine model:** `runs/<run_id>/engine/`: `lifted.xml`, `model.wasm`, `model.json`, `knobs.json`,
  `parity.json`, `changepoints.json`.
- **Parity rule:** a run reproduces when every compared point has `|sim − stored| ≤ 100 · (atol + rtol · |stored|)`,
  with atol and rtol from the run's `config_resolved.yaml`.
- **In the browser:** sbmlsim-core 0.106.0 in Web Workers; each knob change is one `simulatePrepared` call over 0 …
  t_end; the output grid is 241 points plus every measured time. Playback reads frames from the stored result.

### What goes

| goes | because | what replaces it |
|---|---|---|
| Run page | it becomes the Explorer | Model card drawer, Explorer |
| Protein, Site, Regulator pages | the Explorer shows an entity | curve cards with the entity picker; regulators in the band; edge hover card |
| Network page | — | the band |
| Source, Files, About pages | — | Data sources drawers, Model card files, Study files, Home footer |
| Similar page | — | Similar: top k in the Explorer |
| SQL page, DuckDB-WASM | the user's choice | archived (done) |
| KinOpt and TFOpt: `KinoptSection`, `TfoptSection`, `KinoptPlot`, `RemovalPlot`, `compute/additivity.ts`, `data/companion.ts`, gather's `runs/kinopt_contributions.parquet`, `runs/tfopt_weights.parquet`, `runs/tfopt_contributions.parquet`, the `companions` field of `runs.json` | the vis tools show them | nothing |
| Rivals (`RivalsSection`, `compute/params.ts`) | — | Model switcher |
| Misses (`MissesSection`, `ResidualPlot`) | — | distance to measured in Changes and on each card |
| Run page's phoskintime-vis panels (`run/RunPanels.svelte`) | — | curve cards |
| "Joins that did not hold" list | — | nothing |
| Living style, phone layouts | the user's choice | nothing |

- **Rule:** every file no route reaches after the change is deleted; a test fails on an unreachable source file. The
  vendored phoskintime-vis files the remaining code still imports stay (plot helpers, tokens, text metrics).
- **Stays:** atlas-core (change points and the similarity kernels), atlas-build precompute (similarity index and change
  points), `compute/residuals.ts`, `run/viewers.ts`.

### Speed (what remains of the audit)

- **SIMD wherever a loop is hot (the user's rule):** every real hot loop is an atlas-core kernel with scalar,
  simd128 and relaxed variants in the browser and AVX2 and NEON natively, every variant equal to the scalar reference
  bit for bit (fixed summation order, no FMA): change points, similarity, distance to measured (`rss_batch`; the
  switcher's distances precomputed natively in `runs/distances.json`), Zen's force layout (`force_layout`, over a spatial grid of cells no smaller than the repulsion cut-off, so only near
  pairs are visited; the grid order is the summation order), and σ
  (`sigma_terms` with a portable ln; as-fitted σ precomputed natively in `engine/sigma.json`). Loops under a
  millisecond in TypeScript (band layout, frame interpolation, resampling for drawing) stay TypeScript.

- Each file is hashed once, on the page; the service worker caches bytes without re-hashing; OPFS is content-addressed
  by sha256; Cache Storage is not a second copy.
- The main chunk does not pull the AJV validators or `tables.ts`; the Explorer chunk loads them. livegraph loads only
  with Zen mode.
- Precache only the atlas-core variants the page validated.
- Parquet decodes in a worker.
- One SIMD detection (`platform/caps.ts`); search tokens built once; one search UI; one Data sources drawer per page;
  menus close on an outside click.

### External viewers

- sbml4humans: `https://sbml4humans.de/#/report?url=<encodeURIComponent(absolute model.xml URL)>`.
- petab.de: `https://petab.de/?url=<encodeURIComponent(absolute problem.yaml URL)>`, v2 when the run has it, else v1.
- Enabled only over https from a host that sends `access-control-allow-origin: *` (GitHub Pages does). Locally they
  are disabled, with the reason in the tooltip.

## Left to the builder

- Component splits inside each new file.
- Exact pixel spacing beyond mockups v3 and v4.
- The order of tasks inside a part, where the interfaces allow it.
- Wording of empty states, within the rules above.
