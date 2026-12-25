#!/usr/bin/env bash
# Build ptmcurve's posterior module (crate ptmcurve-wasm of ptmcurve v0.6.0) for the atlas's Source page, twice:
#
#   public/wasm/ptmcurve/ptmcurve-scalar.wasm    no SIMD (every engine)
#   public/wasm/ptmcurve/ptmcurve-simd128.wasm   +simd128
#
# and extract the module ptmcurve committed at that tag (src/plot/posterior.wasm) to wasm-ref/ptmcurve-committed.wasm,
# the reference of the parity test (tests/unit/posterior.test.ts). The source is `git archive v0.6.0` of the ptmcurve
# repository (default ~/Documents/ptmcurve, or PTMCURVE_REPO), checked against the tag's commit, unpacked in a scratch
# folder; the working tree of that repository is never read or written.
#
# usage: scripts/build-ptmcurve-wasm.sh [OUT_DIR]       (run from atlas/web; needs the wasm32-unknown-unknown target)
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
repo="${PTMCURVE_REPO:-$HOME/Documents/ptmcurve}"
tag="v0.6.0"
commit="fbd3979c074ffd6564ba7d063a6e5496ba0c0e5e"
out="${1:-$here/public/wasm/ptmcurve}"
ref="$here/wasm-ref"
mkdir -p "$out" "$ref"

got="$(git -C "$repo" rev-parse "$tag^{commit}")"
if [ "$got" != "$commit" ]; then
  echo "ptmcurve $tag is $got, expected $commit" >&2
  exit 1
fi
scratch="$(mktemp -d "${TMPDIR:-/tmp}/ptmcurve-wasm.XXXXXX")"
trap 'rm -rf "$scratch"' EXIT
git -C "$repo" archive --format=tar "$commit" | tar -x -C "$scratch"
cp "$scratch/src/plot/posterior.wasm" "$ref/ptmcurve-committed.wasm"

for variant in scalar simd128; do
  flags='--cfg getrandom_backend="unsupported"'
  [ "$variant" = simd128 ] && flags="$flags -C target-feature=+simd128"
  (cd "$scratch" && RUSTFLAGS="$flags --remap-path-prefix=$scratch=/ptmcurve" \
    cargo build --locked -p ptmcurve-wasm --target wasm32-unknown-unknown --profile wasm --target-dir "$scratch/target-$variant")
  f="$(ls "$scratch/target-$variant/wasm32-unknown-unknown/wasm/"*.wasm | head -1)"
  cp "$f" "$out/ptmcurve-$variant.wasm"
done

for f in "$out/ptmcurve-scalar.wasm" "$out/ptmcurve-simd128.wasm" "$ref/ptmcurve-committed.wasm"; do
  printf '%-28s %8d bytes  sha256 %s\n' "$(basename "$f")" "$(wc -c <"$f")" "$(sha256sum "$f" | cut -d' ' -f1)"
done
