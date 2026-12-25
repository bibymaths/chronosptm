#!/usr/bin/env bash
# The wasm32 tests of atlas-core and the browser modules' bit parity (CI job `wasm` of .github/workflows/atlas.yml).
#
#   1. crates/atlas-core's tests under wasm-bindgen-test in Node, for each build (no SIMD, +simd128,
#      +simd128,+relaxed-simd), in debug and release;
#   2. the three browser modules (scripts/build-atlas-wasm.sh);
#   3. scripts/check-atlas-wasm.mjs: every module, and the SIMD ones with scalar forced, give the same bits.
#
# Needs the wasm32-unknown-unknown target, Node, and wasm-bindgen-test-runner of the version that
# crates/atlas-core pins (cargo install wasm-bindgen-cli --version 0.2.130 --locked).
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"
want="0.2.130"
have="$(wasm-bindgen-test-runner --version 2>/dev/null | awk '{print $2}')" || true
if [ "$have" != "$want" ]; then
  echo "wasm-bindgen-test-runner $want is needed (found: ${have:-none}):" >&2
  echo "  cargo install wasm-bindgen-cli --version $want --locked" >&2
  exit 2
fi

export CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUNNER=wasm-bindgen-test-runner
for features in "" "+simd128" "+simd128,+relaxed-simd"; do
  flags=""
  [ -n "$features" ] && flags="-C target-feature=$features"
  for profile in dev release; do
    echo "== atlas-core tests on wasm32 (${features:-no SIMD}, $profile)"
    RUSTFLAGS="$flags" cargo test --locked -p atlas-core --target wasm32-unknown-unknown --profile "$profile" \
      --target-dir "target/atlas-wasm-test/${features:-scalar}"
  done
done

bash scripts/build-atlas-wasm.sh target/atlas-wasm/dist
node scripts/check-atlas-wasm.mjs target/atlas-wasm/dist
