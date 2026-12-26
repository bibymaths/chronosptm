# Handoff: session close, 2026-12-26 — Explore the model is shipped

Nothing is in progress. Start the next session from here; the older handoffs
(`2026-12-25-explore-the-model.md`, `2026-12-26-explore-the-model-resume.md`) are history.

## State

| what | where |
|---|---|
| main | `9f9767e` — PR #39 squash-merged ("feat(atlas): explore the model — Explorer, Zen with σ, kernels; deploy atlas-2026-12-26") |
| develop | `1169390` — main merged back in (no rewrite), plus this file; same tree as main otherwise |
| live site | <https://bibymaths.github.io/chronosptm/atlas/> serves `atlas-2026-12-26` (`invented: true`), checked after the deploy |
| release | `atlas-2026-12-26`, pre-release, signed annotated tag on `e099584`, six assets; Zenodo archives it (the user said yes) |
| CI | ci, atlas (Chromium, Firefox, WebKit, kernels on every ISA, reproducible), codeql: green on `e099584`; ci and docs-deploy green on `9f9767e` |
| worktrees | none besides the main checkout |
| ledger | `.superpowers/sdd/2026-12-25-explore-the-model/` (git-ignored, 110 rulings): **keep it**, the user said so; never delete it unasked |

## What shipped (since v0.1.4 / atlas-2026-12-25)

Three pages (Home, Study, Model = the Explorer); Slate and Midnight; models run in the browser by sbmlsim-core with a
parity check; experiments as model changes, knobs, transport, Cascade and SBGN with the band, change points, Model
switcher and card, top k, fold change and log2, dose response; Zen (livegraph, MIT) with Orbit and Flow (σ: dots,
heartbeat, σ(t), legend, card, `zen=flow`); atlas-core kernels (change points, distances, force layout, σ) with SIMD,
bit-identical; docs, CHANGELOG, `tests/e2e/screens.spec.ts` (screenshots, `SCREENS=<dir>`).

## To run things next time

- The scratchpad of this session (`/tmp/claude-1009/s/417964720056/…`) may be gone. Rebuild the invented demo
  snapshot with the ledger's `rebuild-snapshot.sh` after pointing its `S=` at the new scratchpad, then
  `npm run build` in `atlas/web`.
- e2e needs `ATLAS_NON_PUBLIC_NAMES=<S>/non_public_names.json` (written by `atlas/tests/invented.py`).
- Frame tests ("200-species"): `--workers 1`, one browser project at a time; limit p95 < 50 ms (now ~33–34 ms).
- livegraph patches: each listed in `atlas/web/src/vendor/livegraph/CHANGES.md` with the sha after;
  `node scripts/copied.mjs` regenerates COPIED.md; `tests/unit/livegraph.test.ts` checks the last sha.
- Run `npm test` after any viewer patch: zen.test.ts counts drawImage calls (shapes carry `zshape`).

## Rules that still hold

- All work on `develop`; commit about every 10 minutes and push; check CI after each push.
- No merge, tag, release or deploy unless the user asks in so many words. Every GitHub release triggers Zenodo:
  ask first. `v*` tags are immutable. Tags: annotated, SSH-signed with the ssh-agent key, tagger "Abhinav Mishra".
- An atlas snapshot deploys by naming it in `atlas/RELEASE` on main; create the release before that merge.
- Ground rules of the atlas spec (no new science; measured, derived and model values never mixed and named in words;
  null is missing; nothing invented; real data never published) stay binding.
- Subagents: the user asked for none during the last stretch; ask before using them again.

## Open

Nothing. Possible next steps, only if the user asks: a v0.1.5 release (version bump flow in memory
`release-tagging`), or new atlas work from a new spec.
