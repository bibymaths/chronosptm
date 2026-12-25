#!/usr/bin/env bash
# Build the three browser modules of atlas-core into OUT_DIR (default: target/atlas-wasm/dist):
#
#   atlas-core-scalar.wasm    no SIMD (every engine)
#   atlas-core-simd128.wasm   +simd128
#   atlas-core-relaxed.wasm   +simd128,+relaxed-simd
#
# All three give the same bits (scripts/check-atlas-wasm.mjs checks it); the page loads the best one the engine
# validates. Plain C-ABI exports, no wasm-bindgen and no imports (crates/atlas-core/WASM_ABI.md).
#
# Needs the wasm32-unknown-unknown target. Each variant builds in its own target directory so the three
# RUSTFLAGS do not rebuild each other. Paths are remapped so the modules do not depend on where the
# repository is checked out; strip = debuginfo keeps the name section (function names for stack traces).
set -euo pipefail

if [ $# -gt 1 ]; then
  echo "usage: $0 [OUT_DIR]" >&2
  exit 2
fi
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
mkdir -p "${1:-$root/target/atlas-wasm/dist}"
out="$(cd "${1:-$root/target/atlas-wasm/dist}" && pwd)"
cd "$root"

remap="--remap-path-prefix=$root=/chronosptm --remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=/cargo"
for variant in scalar simd128 relaxed; do
  case "$variant" in
    scalar) features="" ;;
    simd128) features="-C target-feature=+simd128" ;;
    relaxed) features="-C target-feature=+simd128,+relaxed-simd" ;;
  esac
  target_dir="$root/target/atlas-wasm/$variant"
  RUSTFLAGS="$features $remap" CARGO_PROFILE_WASM_STRIP=debuginfo \
    cargo build --locked --profile wasm --target wasm32-unknown-unknown -p atlas-core \
    --target-dir "$target_dir"
  cp "$target_dir/wasm32-unknown-unknown/wasm/atlas_core.wasm" "$out/atlas-core-$variant.wasm"
done

echo "atlas-core wasm modules in $out:"
for variant in scalar simd128 relaxed; do
  f="$out/atlas-core-$variant.wasm"
  printf '%-24s %8d bytes  %7d gzipped  sha256 %s\n' "$(basename "$f")" "$(wc -c <"$f")" \
    "$(gzip -9 -n -c "$f" | wc -c)" "$(sha256sum "$f" | cut -d' ' -f1)"
done
