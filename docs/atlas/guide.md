# The atlas

The ChronosPTM atlas is a static, read-only website over the public studies of the PhosKinTime ecosystem and the
models fitted to them: their measured values, ptmcurve curves, networks and files. A fitted model can be opened and
changed, and it is simulated again in your browser. There is no server, no database and no request to any site but its
own; the buttons that open sbml4humans and petab.de are ordinary links you click. It sets no cookies and has no
tracking.

The atlas is published as dated snapshots (`atlas-YYYY-MM-DD`). Each snapshot is a GitHub release whose files are
listed, with their sha256, in its `atlas.json`. The site shows the snapshot it was built from. To cite one, see
[Citing a snapshot](citing.md). To build one, see [Building the atlas](building.md).

The site is built for windows 1024 px and wider. A narrower window keeps that layout, scrolls sideways and says so.
There is no phone layout.

## Three pages

| page | what is on it |
|---|---|
| Home | one search box over studies, models and entities; what the snapshot holds; its studies; how to cite it; Data sources |
| Study | citation, licence and design; the study's models, each with its distance to measured and **Explore the model**; the entities measured; the files with their sha256; Data sources with the provenance |
| Model (the Explorer) | the fitted model of one run: curves, network and knobs |

Choosing an entity on Home (or in the search of Ctrl K) opens the Explorer of a model that fits it, at that entity:
the first study, in the study order, with such a model, and of that study's models the one closest to the measured
data. Links of the earlier pages still work: a run's link opens its model, a site's, protein's, kinase's or TF's link
opens the Explorer of a model that fits it, and every other old link lands on Home with one line saying where the page
went.

## The Explorer

### What is simulated, and by what

Each run that the atlas can simulate has its fitted SBML compiled when the snapshot is gathered, with constant
parameters added for the experiments, at defaults that leave the model as fitted. It is checked against the run's own
stored trajectories before it is published. In the browser,
[sbmlsim-core](https://github.com/matthiaskoenig/sbmlsim-core) 0.106.0 (WebAssembly, in Web Workers) simulates it
again each time you change something. Every such value is labelled "simulated by the atlas (sbmlsim-core 0.106.0)".
Nothing is fitted again.

The engine needs WebAssembly fixed-width SIMD (Chrome 91, Firefox 89, Safari 16.4 or newer). Where it cannot run, or
a model did not reproduce its stored trajectories, the page says why in words, draws the stored trajectories and
offers no knobs.

### How to read it

- **Curves.** The cards show the chosen entity (Chosen), the nodes your change moves (Changed) or every node (All).
  **Entity ▾** finds an entity by name, id or accession; Enter opens the one marked and Escape closes the list,
  both returning you to the button.
  Each card draws **measured** values (points, every replicate), the model **as fitted** and **your change**, with a
  playhead at the time shown. A **derived (ptmcurve)** curve is added by its tickbox. A card also states the distance
  to the measured data, as fitted and with your change, computed by the atlas. Its legend is one short row and its
  y axis names the scale; the card's **ⓘ** holds the legend in full (what simulated each line), the scale in words
  and the card's notes (values not drawn and why), and is marked when it holds notes.
- **Scale.** Fold change by default; **log2 fold change** is an option at the foot of the knobs panel. It applies to
  the curves, the network band and the CSV export, not to the distance to measured, and an edge's weight is the same
  on both. Measured values stored as log2 fold change are drawn as 2^value in the fold-change view, and the card says
  so. A value at or below the solver's tolerance is never shown as a number: the card says "at the solver's floor".
  A missing value is a gap, never zero.
- **Log axes.** Under Scale, **log x** puts time on a log axis, log(1 + t / t₁) with t₁ the first measured time, for
  the curves and the scrubber; **log y** puts the values on a log10 axis (fold change only: log2 fold change is a log
  already, and not in the Δ view). On log y a value ≤ 0 has no place and is not drawn, nor is a value at the solver's
  floor (below its tolerance the solver returns noise, down to 1e-47 or a little below 0); each card counts both. The
  simulation's output grid has points evenly spaced on log time as well, so log x has early times.
- **Network.** A band above the curves, closed to one bar until you open it, drawn as **Cascade** (lanes: Kinases,
  Sites, TF activity, mRNA, Protein) or **SBGN**. A changed node is marked ▲ or ▼. A node's hover card gives its
  values as fitted and with your change, and the measured values nearest in time on the cards' scale, each with its
  replicate (and condition) and its time ("not drawn" with the card's reason where the card draws none); an edge's
  gives its weight and the evidence rows of the snapshot's networks, with source, licence and reference. A hover card
  opens beside what it is of and may reach past the band; where the window has no room for all its rows, it says how
  many more.
- **Dose response.** On an inhibition or a knockdown, the ⋯ menu draws the model at 25, 50, 75 and 100 % of that row
  alone (0 % is the model as fitted). Its **Δ** tickbox draws each dose as its change from as fitted.
- **Time.** Play, loop, scrubber with a tick at each measured time, and speed, at the foot (log time is Scale's log x).
- The network band, the curves and the knobs panel can each be hidden, and resized with their splitters.

### The knobs

| tab | what it changes |
|---|---|
| Experiments | PhosKinTime's experiments: inhibit a kinase (a fraction, with an optional time window), knock out a kinase, knock down a gene, remove an interaction, withdraw a stimulus (at a time, over a time constant) and Preset D5 (every kinase to 50 %, every gene's transcription halved) |
| Parameters | every row of the run's parameters table, within its bounds, with the fitted value, the profile band where the run has one, and its status in words |
| Changes | the list of what you changed, each with a reset, reset all, copy the link, and the distance to the measured data per entity and in total |

A knob that the model cannot take is disabled and says why.

### Change points

Tick **Show where the dynamics change** to mark, on every curve of a card and on the Cascade sparklines, where its
level changes: as fitted, your change and measured, each in its own line style. The detector is PhosKinTime's cpdust,
and the legend says "<curve> — change point (computed by the atlas, cpdust)". The Cascade sparklines mark only as
fitted and your change. Where the model cannot run here, the model's marks come from the snapshot. The Δ view of a
dose response draws no change points and no similar curves.

### Share and export

The link holds the view: the entity, the cards shown (Chosen, Changed or All), the derived (ptmcurve) tickbox, the
panels, the time, the scale and your changes. **Share** copies it at the time shown, also while it plays.
**Export** writes the curves of the cards as CSV, headed by the snapshot, the studies with their DOI and licence, and
the sha256 of each file the values came from.

### Model card, external viewers and Data sources

- **The header** is one row; who fitted the run, when it was registered and its data are under its **ⓘ**.
- **Model card**: the fit as the run card states it, provenance, how the model was checked, the run's bundle and
  files with their sha256, and its texts.
- **sbml4humans** and **petab.de**, in the header's **⋯**, open the run's fitted SBML and its PEtab problem in those sites. The buttons work
  on the published site; elsewhere they are disabled and say why. The atlas does not draw either itself.
- **Model 1 of n** switches to the study's other models, each with its distance to the measured data.
- **Data sources**: the licences of what the page shows, where the snapshot comes from, how to cite it, and every
  file this visit read, with its sha256 and whether it was downloaded or came from this browser's store.

## Three kinds of values

The atlas keeps three kinds of values apart and names them in words on every plot and table. It never tells them
apart by colour alone:

- **measured**: the values ChronosPTM stores for a study, every replicate, in the study's own units and value type;
- **derived (ptmcurve)**: ptmcurve's posterior curves;
- **model**: the predictions of a fitted model, from its run bundle (PhosKinTime).

Beside them stand the values the atlas makes itself, each labelled so: **simulated by the atlas** and
**computed by the atlas** (for example the distance to measured). A missing value is missing: it is drawn as a gap,
never as zero. Nothing is imputed.

## What reaches the atlas

A study is in the atlas only if ChronosPTM's public mode would serve it. That means its licence flag allows it;
not stated counts as no. A model run is in it only if phoskintime-models' own licence check allows publishing its
bundle, `pktmodels.register.verify` finds nothing wrong with it, and its study is a public ChronosPTM study. A network
is in it only if ptmweave's licence summary allows redistribution.

Whatever a licence keeps out is counted in Home's Data sources, under "Left out, and why", with the reason, but never
named. Whatever is public but could not be joined is listed by name, with the reason, in the snapshot's `atlas.json`
(`joins`). Nothing is dropped silently.

## Similar curves

In the Explorer, **Similar: top k** draws, on each card, the k curves most alike (1 to 20, 5 by default), and keeps
their nodes of this model bright in the network band. The **pool** picks what is searched: *model* (your change, else
as fitted), *measured*, or *both*, which draws k of each kind, so up to 2k. Curves are compared on what they share:

- curves of the same value type only, with times in minutes, so a model curve is never compared with a measured one;
- over the time range both cover, interpolated only inside it;
- as a distance in noise units where both noises are known, and marked *unscaled* otherwise.

Flat curves are left out and counted. A match says its entity, study, distance and range compared. A model match
links to that model's Explorer, a measured match to its study page. The exact definitions are in `atlas/FORMAT.md`.

*Similar* means that this readout cannot tell the two curves apart. It does not mean that the biology is the same.

## Speed and limited mode

The site is fastest when the browser is cross-origin isolated. Then it can use threads that share memory,
WebAssembly SIMD and the private file system, which keeps the downloaded files. Each file of the snapshot is checked
against its sha256 once, when it is downloaded. Where one of these is missing, a banner says what is missing and what
is slower; without SIMD the Explorer cannot simulate and shows the stored trajectories. Plots are drawn on the CPU;
the site uses no WebGL or WebGPU.

## Known gaps

What the atlas would need but does not have, and what it does not compute because that would be new science, is
listed in [Gaps](GAPS.md).

## Zen mode

Zen mode shows a model's network alone, in livegraph's orbital viewer, with the Explorer's knobs beside it. Its first
view is **Orbit**: the groups drift, and sparks run along the links.

- **Entering and leaving.** The **Zen mode** button, left of **Model card** in the Explorer's header, opens it, and so
  does `zen=1` in the link (`zen=flow` opens it in Flow). Switching between Orbit and Flow, on the viewer's own
  switch, writes `zen=1` or `zen=flow` into the link. **Exit Zen** returns to the Explorer as it was, with the focus on the Zen mode button.
  Escape leaves Zen too, except where something else takes it first: the network's canvas (Escape brings its camera
  home), an open dialog (Escape closes it), an open node card (close it with its ×) or a text field.
- **What goes.** The site's top bar, the Explorer's header, the network band, the curves and the transport are not
  shown, and neither is the Scale switch: Zen is on fold change.
- **What stays.** A slim header (the run's id and Exit Zen) with the Explorer's notes under it, and the knobs panel
  (Experiments, Parameters, Changes). The panel simulates your change as it does in the Explorer, and it can be
  hidden and resized the same way. Where the model cannot run in this browser, the network draws the run's stored
  trajectories as fitted and there are no knobs.
- **Dark, like the site.** The atlas has one theme, Muted Pastels on dark grey; Zen keeps livegraph's layout in it, its
  lanes in the same pastels. Its header and knobs panel take livegraph's glass panels and type.
- **The network.** The groups are Kinases, Sites, TF activity, mRNA and Protein, each drawn in its own shape. The
  links are the model's edges (a kinase on a site, a TF on a gene) and each mRNA to its protein, signed
  "+ activates" or "− inhibits". The network is shown once its layout has been computed, by atlas-core's force
  layout in a worker. The viewer's toolbar finds a node, switches Orbit and Flow, zooms, rotates, resets the view,
  shows the legend and goes full screen.
- **Three layers per node**, as the legend says: "ring: as fitted · fill: your change · dashed: measured".
    - thin solid ring: **as fitted**, simulated by the atlas, or the run's stored trajectories where the model cannot
      run here;
    - fill: **your change**, simulated by the atlas; it is the same as the ring when nothing is changed;
    - dashed ring: **measured**, the mean of the replicates at each measured time (computed by the atlas), joined by
      a straight line between samples and drawn only between the first and the last measurement.
- **Scale.** Each node is drawn against its own as-fitted peak (its largest value as fitted): all three layers are
  divided by it, so the ring never goes past the peak. A fill above the fit grows past its ring, up to 1.5× the
  peak, and no further. The radius follows that ratio in a straight line, on livegraph's own node scale. It does not
  start at zero, so compare a fill with its ring rather than reading it as an area. A missing value draws nothing,
  never 0, and a node with no value at all is a faint dotted outline.
- **Time.** livegraph's slim time bar sits inside the viewer: play and pause, a time slider, the time shown and the
  speed (0.25× to 4×). It plays by itself, unless the browser asks for reduced motion. Space plays and pauses, except
  when the focus is in a field, on a button or on a slider.
- **Labels, hover and the node card.** At first (**On tap**), a node's label shows when you hover or tap it, beside
  the groups' names; the legend's **Node labels** row also offers All and Off. Hovering a node names its values as
  fitted and with your change. Clicking it opens its card,
  which gives the three layers at the time shown, what the measured values are and where as fitted and your change
  come from. It also has a small plot of as fitted (solid), your change (dashed) and the measured means, with their
  SD where a time has two or more replicates. A value at or below the solver's tolerance is never shown as a number:
  the card and the hover say "at the solver's floor (≤ atol …)" in its place, and a layer with no value says
  "no value".
- **Flow**, the viewer's other view, shows σ: dots around each node by its σ term, a heartbeat by total σ and σ(t)
  with its readout in a corner. See [σ, the entropy production rate](#the-entropy-production-rate).
- **The view.** The whole network is fitted, in any turn of the camera, inside the area the legend, the toolbar and
  the time bar leave free, and refitted when the knobs panel folds or the window is resized.
- **Not in Zen.** Similar curves, change points and the curve cards are not part of Zen mode.

The viewer is livegraph 1.0.0, MIT, Copyright (c) 2026 Aditya Mishra. It is copied into
`atlas/web/src/vendor/livegraph/` with its licence, the atlas's patches to it are listed in its `CHANGES.md`, and it
is loaded only when Zen opens.

## σ, the entropy production rate

Zen mode's Flow view shows the entropy production rate σ of a model, labelled "σ, opposite reactions paired
(computed by the atlas)". It is a model-based estimate from the reaction rates, not the true heat output of the cell
(see [Gaps](GAPS.md)).

**Definition.**

  σ = Σ over pairs of (J⁺ − J⁻) · ln(J⁺ / J⁻),

where J⁺ is the rate of a pair's forward reaction and J⁻ the rate of its reverse. Each term is at least 0, because
J⁺ − J⁻ and ln(J⁺ / J⁻) have the same sign. Where the form comes from:

- Rao and Esposito (2016) treat open chemical reaction networks of elementary reactions with mass-action kinetics,
  in which every reaction is reversible: each forward reaction has a backward one. They give the entropy production
  rate in this form, summed over the forward and backward pairs: T Ṡᵢ = RT Σ (J⁺ − J⁻) ln(J⁺ / J⁻) ≥ 0 (their
  eq. 55 in arXiv:1602.07257v3, per mole and per unit volume, R the gas constant). σ is that sum without the
  constant.
- Qian, Beard and Liang (2003) split the steady-state flux of each reaction into its forward and backward one-way
  fluxes, J = J⁺ − J⁻, with the chemical potential difference Δμ = RT ln(J⁻ / J⁺). The product −J Δμ is then the
  reaction's isothermal heat dissipation rate, which the second law keeps at or above 0. That product is
  RT (J⁺ − J⁻) ln(J⁺ / J⁻): RT times one term of σ.
- Qian and Beard (2005) introduce the heat dissipation rate and the entropy production rate of open, nonlinear
  metabolic reaction networks, in time-dependent and time-independent nonequilibrium states. They write them in
  terms of the stoichiometric matrix, the reaction fluxes and the species' chemical potentials.

The models' pairs are not such forward and backward reactions (below), so σ applies this form to pairs that it was
not derived for. The unit is k_B times the reactions' rate unit, read from the run's `fluxes.json`: `k_B/min` when
every paired reaction's rate is in 1/min. When the rate units disagree or are not stated, no unit is given and the
readout says "in the model's units".

**Pairs.** The atlas reads every reaction of a model as one-way, so opposite reactions are paired as each other's
reverse. (PhosKinTime 0.8.0 writes its reactions `reversible="false"`, except that a mechanism may mark a site's
phosphorylation reversible where its fitted drive is negative somewhere. The atlas does not read that flag.) Two
reactions pair when the net stoichiometry of one (products minus reactants) is exactly the negative of the other's.
In the order of the model's reactions, each reaction not yet paired takes the first later reaction, not yet paired,
that is its negative. Of a pair, the forward reaction is the one that produces a species. When both do, the earlier
one is forward. The pair's node is the first species its forward reaction produces. A reaction whose net
stoichiometry is empty, or not known (a stoichiometry not stated as a number), pairs with nothing. In the models
this gives:

- mRNA: transcription (J⁺) and mRNA decay (J⁻);
- protein: translation (J⁺) and protein decay (J⁻);
- site: phosphorylation (J⁺) and dephosphorylation (J⁻), where the phosphorylation is listed first. Both produce a
  species, so the one listed first is forward and the pair's node follows it. The term is the same either way:
  swapping J⁺ and J⁻ leaves it unchanged.

The decay of a phosphorylated form has no opposite. It is left out of σ, and the legend says "phospho-decay left out".
`knobs.json` lists the pairs (`reaction_pairs`) and the reactions left out (`unpaired`).

Paired this way, each pair is read as one reversible reaction. In the cell, a phosphorylation and its
dephosphorylation are not each other's reverse. Qian (2007) reviews open-system, nonequilibrium steady-state models
of phosphorylation–dephosphorylation switches, and the chemical energy of ATP and GTP hydrolysis that establishes a
cell's nonequilibrium steady state. The models have no free energy of ATP hydrolysis. That is why σ here is an
estimate from the model's rates and not the true heat output.

**Fluxes.** σ uses the engine's reaction rates from the "your change" simulation (equal to the model as fitted when
nothing is changed), on the simulated grid. It is computed once per simulation, not per frame. Where the browser
cannot run the engine, Zen shows the stored σ of the model as fitted (`engine/sigma.json`, at the times of the parity
simulation), and the legend says so: "σ as fitted, from engine/sigma.json: the model does not run here". The two are
never mixed on one grid. Where neither can be had (no `engine/sigma.json`, or a model with no pair), Flow says why
in words and draws no σ.

**Each pair, at each time**, with the absolute tolerance atol of the run's solver (the parity simulation's, in
`fluxes.json`):

- both rates above atol: the exact term;
- exactly one rate at or below atol, where its logarithm is not resolved: the lower bound
  2 (J⁺ − J⁻)² / (J⁺ + J⁻), which follows from ln x ≥ 2(x − 1)/(x + 1) for x ≥ 1. The term is marked "≥", and a
  node's card says "σ ≥ … (one-way, lower bound)". The rate at or below atol enters the bound as it is, and a
  negative rate counts as zero;
- both rates at or below atol: 0;
- a rate that is not a finite number: the term is missing, never 0;
- a term too large for a float64 (rates near 10³⁰⁸, or 10³⁰⁸ apart): missing too, and counted with the missing terms.

**Total.** σ is the sum of the terms. It reads "σ = … k_B/min", or "σ ≥ … k_B/min" when any term is a bound. A missing
term is never counted as zero. Every term is at least 0, so the sum of the terms present is a lower bound, shown
"σ ≥ … (n terms missing)", with how many pairs it sums ("over n of m pairs"). When every term at a time is missing, σ
at that time is missing, never 0, and a model with no pair has no σ. Where the terms present add up to more than a
float64 holds, σ at that time is missing too: "σ missing (too large to add up)".

**How Flow draws it.** At the time shown, on σ's own grid (the nearest time it has):

- **Dots.** Each node with a pair has a swarm of dots around it, as many as its term over the largest term of the
  run (all of them at that term, none at 0). A node whose term is missing has no dots, never "0 dots" in its place,
  and a node with no pair (a kinase, a TF activity) has none. The legend says "dots: each node's σ term, on the
  largest of the run".
- **Heartbeat.** livegraph's heartbeat beats faster with total σ: from 14 beats a minute at 0 (or where σ is
  missing) to 74 at its largest.
- **σ(t).** The box at the top right draws total σ over the whole run, with a point at the time shown (a line only
  between two values, so a missing σ is a gap), the readout under it ("σ = … k_B/min", "σ ≥ …", "missing") and how
  many pairs it sums ("over n of m pairs").
- **Legend.** It adds the label "σ, opposite reactions paired (computed by the atlas)", "phospho-decay left out" and
  where σ came from (your change simulated here, or engine/sigma.json as fitted).
- **Node card.** A node with a pair has a row "σ term": "σ = … k_B/min", "σ ≥ … (one-way, lower bound)" or
  "missing".

Orbit draws none of these.

The terms and their sums are computed by atlas-core's kernels (`sigma_terms`, `sigma_total`; `atlas/FORMAT.md`). The
browser and the precompute that writes `engine/sigma.json` give the same bits for the same rates.

**References.** Each one was checked against its DOI record (Crossref and doi.org, and PubMed where it is indexed) on
2026-12-26, and each sentence above against the paper itself. Rao and Esposito 2016 is open access and was read in
full (arXiv:1602.07257v3, which names the published paper on its first page). The other three were read in their
PubMed abstracts, and the sentences above say only what those abstracts state.

- Qian H, Beard DA (2005). Thermodynamics of stoichiometric biochemical networks in living systems far from
  equilibrium. *Biophysical Chemistry* 114(2–3):213–220.
  [doi:10.1016/j.bpc.2004.12.001](https://doi.org/10.1016/j.bpc.2004.12.001)
- Qian H, Beard DA, Liang SD (2003). Stoichiometric network theory for nonequilibrium biochemical systems. *European
  Journal of Biochemistry* 270(3):415–421.
  [doi:10.1046/j.1432-1033.2003.03357.x](https://doi.org/10.1046/j.1432-1033.2003.03357.x)
- Qian H (2007). Phosphorylation energy hypothesis: open chemical systems and their biological functions. *Annual
  Review of Physical Chemistry* 58:113–142.
  [doi:10.1146/annurev.physchem.58.032806.104550](https://doi.org/10.1146/annurev.physchem.58.032806.104550)
- Rao R, Esposito M (2016). Nonequilibrium thermodynamics of chemical reaction networks: wisdom from stochastic
  thermodynamics. *Physical Review X* 6:041064.
  [doi:10.1103/PhysRevX.6.041064](https://doi.org/10.1103/PhysRevX.6.041064)
