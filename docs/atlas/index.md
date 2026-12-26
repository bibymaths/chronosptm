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
  Each card draws **measured** values (points, every replicate), the model **as fitted** and **your change**, with a
  playhead at the time shown. A **derived (ptmcurve)** curve is added by its tickbox. A card also states the distance
  to the measured data, as fitted and with your change, computed by the atlas.
- **Scale.** Fold change by default; **log2 fold change** is an option at the foot of the knobs panel. It applies to
  the curves, the network band and the CSV export, not to the distance to measured, and an edge's weight is the same
  on both. Measured values stored as log2 fold change are drawn as 2^value in the fold-change view, and the card says
  so. A value at or below the solver's tolerance is never shown as a number: the card says "at the solver's floor".
  A missing value is a gap, never zero.
- **Network.** A band above the curves, closed to one bar until you open it, drawn as **Cascade** (lanes: Kinases,
  Sites, TF activity, mRNA, Protein) or **SBGN**. A changed node is marked ▲ or ▼. A node's hover card gives its
  values as fitted, with your change and measured; an edge's gives its weight and the evidence rows of the snapshot's
  networks, with source, licence and reference.
- **Dose response.** On an inhibition or a knockdown, the ⋯ menu draws the model at 25, 50, 75 and 100 % of that row
  alone (0 % is the model as fitted). Its **Δ** tickbox draws each dose as its change from as fitted.
- **Time.** Play, loop, scrubber with a tick at each measured time, speed, and linear or log time, at the foot.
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

The link holds the view: the entity, the panels, the time, the scale and your changes. **Share** copies it.
**Export** writes the curves of the cards as CSV, headed by the snapshot, the studies with their DOI and licence, and
the sha256 of each file the values came from.

### Model card, external viewers and Data sources

- **Model card**: the fit as the run card states it, provenance, how the model was checked, the run's bundle and
  files with their sha256, and its texts.
- **sbml4humans** and **petab.de** open the run's fitted SBML and its PEtab problem in those sites. The buttons work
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

(described when Zen mode lands)
