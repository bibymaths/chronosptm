# The atlas

The ChronosPTM atlas is a static, read-only website that joins every public study of the PhosKinTime ecosystem with
its measured values, ptmcurve curves, networks, KinOpt weights, model runs, files and plots, and links each to the
others. It runs entirely in your browser: there is no server, no database and no request to any site but its own.
It sets no cookies and has no tracking.

The atlas is published as dated snapshots (`atlas-YYYY-MM-DD`). Each snapshot is a GitHub release whose files are
listed, with their sha256, in its `atlas.json`. The site shows the snapshot it was built from on every page and in
every exported figure. To cite one, see [Citing a snapshot](citing.md). To build one, see
[Building the atlas](building.md).

## What it shows

| page | what is on it |
|---|---|
| Home | one search box: gene, UniProt accession, canonical site, study, DOI, kinase, TF or run |
| Site | every study's measured time course (each replicate), the ptmcurve curve, its regulators in the network with their evidence, its KinOpt contributions, the model runs that fit it, similar sites |
| Protein, kinase, TF | the same, for a protein's sites, a kinase's targets, a TF's targets |
| Study | metadata, design, DOI and source, licence, layers, files with checksums, where the data came from, the runs fitted to it |
| Run | run card, mechanism, parameters, fit, rival mechanisms, in-silico experiments, residuals; the bundle to download |
| Network | the neighbourhood of any node, with each edge's source, evidence class and licence |
| Files | every file of the snapshot with its size, sha256 and licence; a read-only SQL page over all tables |

## Three kinds of values

The atlas keeps three kinds of values apart and names them in words on every plot and table. It never tells them
apart by colour alone:

- **measured**: the values ChronosPTM stores for a study, every replicate, in the study's own units and value type;
- **derived (ptmcurve)**: ptmcurve's posterior curves, with their uncertainty;
- **model**: the predictions of a fitted model, read from its run bundle (PhosKinTime, KinOpt).

A missing value is missing: it is drawn as a gap, never as zero. Nothing is imputed. The atlas recomputes nothing
except to draw (it interpolates between the points it draws) and to compare curves by the rules below.

## What reaches the atlas

A study is in the atlas only if ChronosPTM's public mode would serve it. That means its licence flag allows it;
not stated counts as no. A model run is in it only if phoskintime-models' own licence check allows publishing its
bundle, `pktmodels.register.verify` finds nothing wrong with it, and its study is a public ChronosPTM study. A network
is in it only if ptmweave's licence summary allows redistribution.

Whatever a licence keeps out is counted on the "About this snapshot" page, with the reason, but never named. Whatever
is public but could not be joined is listed there by name, with the reason. Nothing is dropped silently.

## Similar curves

"Similar sites" compares curves on what they share:

- curves of the same value type only, with times in minutes;
- over the time range both cover, interpolated only inside it;
- as a distance in noise units where both noises are known, and marked *unscaled* otherwise.

Flat curves are left out and counted. Measured and model curves are searched separately unless you ask for both.
Every result shows the method and the range compared. The exact definitions are in `atlas/FORMAT.md`.

*Similar* means that this readout cannot tell the two curves apart. It does not mean that the biology is the same.

## Speed and limited mode

The site is fastest when the browser is cross-origin isolated. Then it can use threads that share memory,
WebAssembly SIMD and the private file system, which caches the data, checked by sha256. Without one of these, the
site still works and says on a banner what is missing and what is slower because of it. Plots are drawn on the CPU
(canvas and SVG); the site uses no WebGL or WebGPU.

## Known gaps

What the atlas would need but does not have, and what it does not compute because that would be new science, is
listed in [Gaps](GAPS.md).
