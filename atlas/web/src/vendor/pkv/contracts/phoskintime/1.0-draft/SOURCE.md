<!-- chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), contracts/phoskintime/1.0-draft/SOURCE.md; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md. -->
# Contract source: 1.0-draft (DRAFT, frozen)

**Retired except for legacy protwise bundles.** PhosKinTime 0.7.0 published contracts 1.0 and 1.1
(`../1.0/`, `../1.1/`), which allow `networkmodel` only; network-model bundles are validated against
those. This draft validates a bundle only when it says `bundle_schema` 1.0 **and** lists the
`protwise` workflow, which PhosKinTime never exported under a published contract. Do not extend it.

It was written in phoskintime-vis from the viewer's specification, before any upstream schema existed
(read of `bibymaths/phoskintime`, branch `sci/2026-12`, commit
`e634e170c76f9c8b56f8a98ec0ad5a26ae0cff7b`, 2026-11-26). What upstream adopted:
`docs/upstream-proposals.md`.

- `manifest.schema.json`: JSON Schema (2020-12) for `manifest.json`.
- `tables.json`: table and column definitions (dtype, nullability, units).
