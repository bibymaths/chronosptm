# Handoff: Explore the model, resume at Flow (σ in Zen)

> **Superseded:** the work is shipped (PR #39, `9f9767e`); start from `2026-12-26-session-close.md`.

> **Update, 2026-12-26 evening: everything listed below as remaining is done** and on develop (87e3d12):
> Flow (σ in Zen: dots, heartbeat, σ(t) readout, legend, card, `zen=flow`), the Firefox frame bound (p95 34.2 ms,
> all 200 valued), the camera fit, the Zen minors, the switcher badge, the two checks (ruled in the ledger), docs
> part 2, and the screenshots (`tests/e2e/screens.spec.ts`, zip sent to the user). The final review part 2 was a
> self-review (no subagents, the user's instruction). The worktrees are removed. **Open: only the user's decisions**
> on a snapshot release (triggers Zenodo) and on merging PR #39; the SDD workspace (ledger with 110 rulings) is kept
> until then.

Written 2026-12-26 at the end of the implementation session. Everything is on `develop` and pushed. HEAD is `eea19ca`
plus this file. PR #39 (develop → main) is still a draft: do not merge it, tag, release or deploy unless the user asks.

## How to work next session

- The user said, on 2026-12-26: **"Bring subagents to main you, and dont use subagents for now. accelerate the work
  anyhow."** So work directly in the main checkout on `develop`, not with subagents, unless the user says otherwise.
- The recovery map is the git-ignored ledger
  `.superpowers/sdd/2026-12-25-explore-the-model/progress.md`. Read its last 30 lines first; it holds every ruling.
- The binding documents:
  - spec: `docs/superpowers/specs/2026-12-25-explore-the-model-design.md`;
  - plan: `docs/superpowers/plans/2026-12-25-explore-the-model.md`.
- Commit about every 10 minutes, push, and check CI after each push.

## State on develop (gates at eea19ca)

| Check | Result |
|---|---|
| `npm run check` | 0 errors |
| `npm run lint` | clean |
| `npm test` | 430/430 |
| `npm run build` | ok |
| CI ci, codeql | success at f628b68; eea19ca was running when this was written |

**Done:**
- Home, Study and the Explorer, with Cascade/SBGN, the band, top k, change points, dose response, Δ, fold change/log2, panels you can hide and resize, and the kernels with SIMD.
- Final review part 1: three reviewers.
  - Fix wave FW1a, for the service worker, kernels and licences: three rounds; the last one is on develop.
  - Fix wave FW1b, for the Explorer UI and e2e: two rounds.
- Zen Orbit (H2), complete. Firefox's frame bound is carried into Flow.
- σ library (H3a): `lib/zen/sigma.ts`.
- Flow's phase A (H3b items 5–10 and 13).
- Docs part 1 (I1b1). σ's references were read against the papers:
  - Rao and Esposito 2016 was read in full;
  - the three Qian papers as abstracts only.

## What remains, in order

1. **Flow (H3b phase B).** The full brief is in `.superpowers/sdd/2026-12-25-explore-the-model/task-H3b-brief.md`, items 1–4, 11, 12 and 14–18. What the last session learned about the viewer (`atlas/web/src/vendor/livegraph/viewer.js`):
   - **The switch.** livegraph already has the Orbit | Flow switch, in its toolbar (`data-seg="mode"`, `set("mode")`, `api.setMode`). The spec says "livegraph's own switch", so keep it there and put its choice in the link (`zen=flow`; `zen=1` stays Orbit). Zen mounts with `mode: 'orbit'` in `lib/zen/Zen.svelte`. Pass the link's mode, and listen for the switch so the link follows. That needs a small patch: an `onMode` callback or an event.
   - **Dots around a node.** These are the swarms (the `// swarms:` loop in `draw`). `show` follows `n.nv` today. In Zen Flow, make it follow the node's σ term at the playhead, scaled to the largest term over time, and draw no dots where the term is missing. Hand the terms in through the document, for example `meta.sigma` or a `sigma` field read in `zenLoad`.
   - **The heartbeat.** `beat.bpm += ((14 + 60 * activity) - beat.bpm)`. In Zen Flow, `activity` becomes total σ at the playhead over its largest value.
   - **The σ(t) line and readout.** The `.lg-pulse` box (`hud()`, `setters.mode`) draws an ECG and the words "Steady", "Changing" or "Changing fast". In Zen Flow, draw σ(t) with a playhead mark, and give the readout `sigmaWords(s, i)` and `sigmaOver(s, i)`.
   - **The legend.** Add `SIGMA_LABEL` and `SIGMA_LEFT_OUT`.
   - **The node card.** Add `sigmaNodeWords(s, zenNode, i)` as a row in `zenRows`.
   - **The values.** σ comes from `sigmaWith`/`sigma` on the "your change" result, which is as fitted when nothing is changed, once per result. Where the engine cannot run, use `sigmaStored(engine/sigma.json)`. Never mix the two on one grid. Test `total` for NaN before reading `bound`.
   - **Bookkeeping.**
     - List each viewer patch in `vendor/livegraph/CHANGES.md` with its new sha256, and add it to PATCHED in `tests/unit/livegraph.test.ts`.
     - Regenerate `COPIED.md` with `node scripts/copied.mjs`.
     - `tests/unit/reachable.test.ts`: AWAITING becomes empty once Zen imports sigma.ts.
   - **Tests.**
     - e2e: "flow shows the sigma readout with ≥ after a kinase knockout" and "a node card shows its sigma term".
     - Unit tests for the dot count, the tempo, and the `zen=flow` round trip.
     - Use test ids, never `getByRole(…, {name})` followed by a many-element read, which crashes Firefox.
   - **Frame bound (item 15).** Cache ring sprites at quantized radii; no 1 px rings. Run zen.spec's two frame tests with `--workers 1` and no other browser running. The target is p95 < 50 ms on chromium and firefox. Firefox was at 50.3 ms.
   - **Item 16, camera fit.** Fit the camera to the free area between the panels, and refit when the knobs fold or the window resizes.
   - **Item 17.** Say why on WebKit, and make `theme()` reset SCALED.
   - **Item 18.** Comments only: credit σ to Rao and Esposito 2016 in `sigma.ts:1-6` and `crates/atlas-core/src/sigma.rs:1-3`.
2. **FW1b's last item.** Make the ModelSwitcher's "stored curves only" badge (`lib/explore/ModelSwitcher.svelte:~92`, `!r.engine`) use `lib/explore/runnable.ts` `exploreChoice`, as Study does.
3. **Unfinished checks**, stopped by the user's request. Do them yourself, briefly:
   - Service worker round 3 (`8ac2128..433fd8d` in the old docs worktree; on develop it is the six commits before `84bd301`):
     - can the record pruning (one day, newest 500) drop a live page's record;
     - can a page get a mix, or a 410 when it could have been served.
     - The reviewer's probe harness is in the scratchpad: `fw1a-review/clients.mjs`, `more.mjs`.
   - Docs part 1 (`docs/atlas/index.md` Zen and σ sections, `GAPS.md`, `FORMAT.md`, `THIRD_PARTY.md`, `CHANGELOG.md`): check them against the code.
4. **Docs part 2 (I1b part 2).**
   - Make the Flow prose true. The sentences to confirm are in `.superpowers/sdd/…/task-I1b1-report.md`.
   - Complete the CHANGELOG Flow/σ line.
   - Take the screenshots (plan task I1): Home, Study, the Explorer in Slate and Midnight, Cascade and SBGN, the band closed and open, top k, Zen Orbit and Zen Flow.
   - Run `uv run --only-group docs zensical build --strict`.
   - Zip the screenshots and send them to the user with a summary.
5. **Final review part 2** of the Zen/σ work (H2, H3b and I1b), with one fix wave.
6. **Finish.**
   - Give the user the rulings from the ledger.
   - Delete the SDD workspace.
   - Remove the worktrees and scratch files.
   - Use finishing-a-development-branch.
   - Then **ask** about a snapshot release, which triggers Zenodo, and about merging PR #39. Do neither unasked.

## Parked by ruling (in the ledger)

| Area | Parked |
|---|---|
| Service worker | M-3: a worded 410 for a shared hashed file; M-4: version-gone sent to a worker is lost; M-5: a real 404 waits 10 s; the offline re-read |
| σ | a reversible phosphorylation flag in PhosKinTime ≥ 0.8.0: read as one-way, a negative rate counts as 0 in the bound, and GAPS says so |
| WebKit | frame times are recorded, not asserted (CI is about 7× local) |

## Worktrees

These are all detached and all integrated into develop; none has uncommitted work. They can be removed with `git worktree remove`:
- `../chronosptm-wt/zen`
- `../chronosptm-wt/docs`
- `../chronosptm-wt/sigma`
- `../chronosptm-wt/ui`

## Local test notes

- Snapshot for e2e: `bash .superpowers/sdd/2026-12-25-explore-the-model/rebuild-snapshot.sh`, with `ATLAS_NON_PUBLIC_NAMES=<dir>/non_public_names.json`.
- After a rebase, stale wasm makes the σ unit tests fail; run `scripts/build-atlas-wasm.sh`.
- Run e2e with `--grep-invert "200-species"` unless you are measuring frames.
- Local WebKit: `PW_WEBKIT_EXECUTABLE=<scratchpad>/wklibs/webkit.sh`, if the scratchpad survived.
