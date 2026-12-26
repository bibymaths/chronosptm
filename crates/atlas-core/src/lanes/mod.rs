//! The SIMD kernels, written once over 8 float32 lanes ([`Lanes8`]) that `avx2.rs`, `neon.rs` and `wasm.rs`
//! implement. A [`Lanes8`] value is a zero-sized token that only its ISA module creates, after checking that the
//! CPU or the build has the instructions, so its methods are safe and this file has no `unsafe`. The change-point
//! kernels (`changepoint/lanes.rs`), the distance kernel (`rss.rs`), the repulsion of the force layout (`force.rs`),
//! and the portable log and the σ kernels (`ln.rs`, `sigma.rs`) run on 4 float64 lanes ([`Lanes4d`]) of the same
//! tokens, and have their entry points and dispatch here.
//!
//! Lane `l` of a block holds candidate `start + l` (the last block repeats its last candidate in the spare lanes,
//! whose results are dropped). Every lane runs the scalar kernel's operations in the scalar kernel's order; the
//! only per-lane scalar code is the gather of row values at a computed index and the knot search of `resample`.
//! Lanes of candidates that are not comparable compute values that are replaced by NaN at the end.

use crate::changepoint::lanes::{At, Cands, DustScratch};
use crate::scalar;
use crate::{Curve, CurveSet, Isa, Params};
use std::sync::atomic::{AtomicUsize, Ordering};

#[cfg(target_arch = "x86_64")]
pub(crate) mod avx2;
#[cfg(target_arch = "aarch64")]
pub(crate) mod neon;
#[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
pub(crate) mod wasm;

/// Operations on 8 float32 lanes. Masks are vectors whose lanes are all ones (true) or all zeros (false), as
/// the comparisons return them; `select` and `bitmask` take only such masks.
#[allow(dead_code)]
pub(crate) trait Lanes8: Copy {
    /// 8 × f32.
    type V: Copy;
    /// Whether [`Lanes8::min_fast`]/[`Lanes8::max_fast`] differ from (and are cheaper than) the exact ones, so that
    /// the Fréchet kernel checks its inputs to use them.
    const FAST_MINMAX: bool = false;

    fn splat(self, x: f32) -> Self::V;
    fn load(self, a: &[f32; 8]) -> Self::V;
    fn store(self, v: Self::V, out: &mut [f32; 8]);
    fn add(self, a: Self::V, b: Self::V) -> Self::V;
    fn sub(self, a: Self::V, b: Self::V) -> Self::V;
    fn mul(self, a: Self::V, b: Self::V) -> Self::V;
    fn div(self, a: Self::V, b: Self::V) -> Self::V;
    fn sqrt(self, a: Self::V) -> Self::V;
    /// IEEE round toward negative infinity (-0.0 stays -0.0).
    fn floor(self, a: Self::V) -> Self::V;
    /// `a < b ? a : b` on every input.
    fn min(self, a: Self::V, b: Self::V) -> Self::V;
    /// `a > b ? a : b` on every input.
    fn max(self, a: Self::V, b: Self::V) -> Self::V;
    /// [`Lanes8::min`] for inputs that are finite, not NaN and not -0.0 (the caller guarantees it).
    #[inline(always)]
    fn min_fast(self, a: Self::V, b: Self::V) -> Self::V {
        self.min(a, b)
    }
    /// [`Lanes8::max`] for inputs that are finite, not NaN and not -0.0 (the caller guarantees it).
    #[inline(always)]
    fn max_fast(self, a: Self::V, b: Self::V) -> Self::V {
        self.max(a, b)
    }
    /// Ordered `a > b` (false on NaN).
    fn gt(self, a: Self::V, b: Self::V) -> Self::V;
    /// Ordered `a >= b` (false on NaN).
    fn ge(self, a: Self::V, b: Self::V) -> Self::V;
    /// Ordered `a <= b` (false on NaN).
    fn le(self, a: Self::V, b: Self::V) -> Self::V;
    /// Lanes that are NaN.
    fn is_nan(self, a: Self::V) -> Self::V;
    fn and(self, a: Self::V, b: Self::V) -> Self::V;
    /// `m ? a : b` per lane.
    fn select(self, m: Self::V, a: Self::V, b: Self::V) -> Self::V;
    /// Bit `l` set when lane `l` of `m` is true.
    fn bitmask(self, m: Self::V) -> u32;
    /// Truncation to i32 of lanes that hold integers in `0..2^24` (exact); other lanes give any value.
    fn trunc_index(self, a: Self::V, out: &mut [i32; 8]);
    /// `(rows[j], rows[j + 1])` with `j = base[q] + i[q]` for the 8 lanes `q`, as two vectors. Lanes of `i` hold
    /// integers in `0..=r - 2` (exact) or NaN (any `j` of the row); `base[q] + r <= rows.len() <= i32::MAX`
    /// (panics otherwise). Only moves bits.
    #[inline(always)]
    fn gather_pairs(
        self,
        rows: &[f32],
        base: &[i32; 8],
        r: usize,
        i: Self::V,
    ) -> (Self::V, Self::V) {
        let mut ix = [0i32; 8];
        self.trunc_index(i, &mut ix);
        let mut at = [0usize; 8];
        for q in 0..8 {
            at[q] = base[q] as usize + (ix[q] as u32 as usize).min(r - 2);
        }
        self.load_pairs(rows, &at)
    }
    /// `(rows[at[q]], rows[at[q] + 1])` for the 8 lanes `q` (panics if out of range).
    #[inline(always)]
    fn load_pairs(self, rows: &[f32], at: &[usize; 8]) -> (Self::V, Self::V) {
        let (mut a0, mut a1) = ([0.0f32; 8], [0.0f32; 8]);
        for q in 0..8 {
            let p = pair(rows, at[q]);
            a0[q] = p[0];
            a1[q] = p[1];
        }
        (self.load(&a0), self.load(&a1))
    }
}

/// Operations on 4 float64 lanes, for the change-point kernels (`changepoint/lanes.rs`), the distance kernel
/// (`rss.rs`), the repulsion of the force layout (`force.rs`), the portable log (`ln.rs`) and the σ kernels
/// (`sigma.rs`). Masks are as for [`Lanes8`]: every lane all ones (true) or all zeros (false), as the comparisons
/// return them (or as `force.rs` loads them). The bit operations (`and`, `or`, `splat_bits`, `add_bits`, `shr52`)
/// read and write the lanes as 64-bit words and never round or quiet anything.
pub(crate) trait Lanes4d: Copy {
    /// 4 × f64.
    type V: Copy;

    fn splat(self, x: f64) -> Self::V;
    fn load(self, a: &[f64; 4]) -> Self::V;
    fn store(self, v: Self::V, out: &mut [f64; 4]);
    /// The values as f64 (exact), for values below 2^31.
    fn index(self, a: &[u32; 4]) -> Self::V;
    fn add(self, a: Self::V, b: Self::V) -> Self::V;
    fn sub(self, a: Self::V, b: Self::V) -> Self::V;
    fn mul(self, a: Self::V, b: Self::V) -> Self::V;
    fn div(self, a: Self::V, b: Self::V) -> Self::V;
    fn sqrt(self, a: Self::V) -> Self::V;
    /// The sign bit cleared, as `f64::abs`.
    fn abs(self, a: Self::V) -> Self::V;
    /// `a > b ? a : b` on every input.
    fn max(self, a: Self::V, b: Self::V) -> Self::V;
    /// Ordered `a < b` (false on NaN).
    fn lt(self, a: Self::V, b: Self::V) -> Self::V;
    /// Ordered `a > b` (false on NaN).
    fn gt(self, a: Self::V, b: Self::V) -> Self::V;
    /// Ordered `a <= b` (false on NaN).
    fn le(self, a: Self::V, b: Self::V) -> Self::V;
    /// Lanes where neither `a` nor `b` is NaN.
    fn ord(self, a: Self::V, b: Self::V) -> Self::V;
    /// `m ? a : b` per lane.
    fn select(self, m: Self::V, a: Self::V, b: Self::V) -> Self::V;
    /// Bit `l` set when lane `l` of `m` is true.
    fn bitmask(self, m: Self::V) -> u32;
    /// Ordered `a == b` (false on NaN).
    fn eq(self, a: Self::V, b: Self::V) -> Self::V;
    /// Bitwise and, of masks or of any bits.
    fn and(self, a: Self::V, b: Self::V) -> Self::V;
    /// Bitwise or, of masks or of any bits.
    fn or(self, a: Self::V, b: Self::V) -> Self::V;
    /// Every lane these bits (the portable log's integer constants, never through a float64 operation).
    fn splat_bits(self, bits: u64) -> Self::V;
    /// The lanes as u64, added (wrapping): only moves bits.
    fn add_bits(self, a: Self::V, b: Self::V) -> Self::V;
    /// The lanes as u64, shifted right by 52 (logical): only moves bits.
    fn shr52(self, a: Self::V) -> Self::V;
}

/// `rows[i..i + 2]` (panics if out of range).
#[inline(always)]
pub(crate) fn pair(rows: &[f32], i: usize) -> &[f32; 2] {
    rows[i..i + 2].try_into().expect("two values")
}

/// Fréchet blocks with fast and with exact min/max (kernels with `FAST_MINMAX` only).
static FAST_BLOCKS: AtomicUsize = AtomicUsize::new(0);
static EXACT_BLOCKS: AtomicUsize = AtomicUsize::new(0);

pub(crate) fn block_counts() -> (usize, usize) {
    (
        FAST_BLOCKS.load(Ordering::Relaxed),
        EXACT_BLOCKS.load(Ordering::Relaxed),
    )
}

// ---------------------------------------------------------------- dispatch

/// An instruction set that `lib.rs` checked is available but this build has no kernel for.
#[allow(dead_code)]
fn unreachable_isa(isa: Isa) -> ! {
    unreachable!(
        "{} is available but has no kernel in this build",
        isa.name()
    )
}

macro_rules! dispatch {
    ($isa:expr, $kernel:ident ( $($arg:expr),* )) => {
        match $isa {
            #[cfg(target_arch = "x86_64")]
            Isa::Avx2 => avx2::$kernel(avx2::Avx2::detect().expect("avx2 detected"), $($arg),*),
            #[cfg(target_arch = "aarch64")]
            Isa::Neon => neon::$kernel(neon::Neon::detect().expect("neon detected"), $($arg),*),
            #[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
            Isa::Simd128 => wasm::simd128::$kernel(wasm::Simd128::detect(), $($arg),*),
            #[cfg(all(target_arch = "wasm32", target_feature = "simd128", target_feature = "relaxed-simd"))]
            Isa::Relaxed => wasm::relaxed::$kernel(wasm::Relaxed::detect(), $($arg),*),
            other => unreachable_isa(other),
        }
    };
}

pub(crate) fn resample(isa: Isa, times: &[f32], values: &[f32], f: &[f32], out: &mut [f32]) {
    dispatch!(isa, resample(times, values, f, out))
}

pub(crate) fn distances(isa: Isa, q: Curve, c: &CurveSet, p: &Params, f: &[f32], out: &mut [f32]) {
    dispatch!(isa, distances(q, c, p, f, out))
}

pub(crate) fn frechet(
    isa: Isa,
    q: Curve,
    c: &CurveSet,
    p: &Params,
    f: &[f32],
    ts: f32,
    out: &mut [f32],
) {
    dispatch!(isa, frechet(q, c, p, f, ts, out))
}

pub(crate) fn top_k<F: Fn(u32) -> bool>(
    isa: Isa,
    d: &[f32],
    k: usize,
    excluded: &F,
) -> Vec<(u32, f32)> {
    dispatch!(isa, top_k(d, k, excluded))
}

pub(crate) fn cp_best(
    isa: Isa,
    c: &Cands,
    m: usize,
    at: &At,
    beta: f64,
    seg: &[f64],
) -> (f64, u32) {
    dispatch!(isa, cp_best(c, m, at, beta, seg))
}

pub(crate) fn cp_keep_pelt(
    isa: Isa,
    c: &mut Cands,
    m: usize,
    at: &At,
    seg: &[f64],
    k: f64,
    ft: f64,
) {
    dispatch!(isa, cp_keep_pelt(c, m, at, seg, k, ft))
}

pub(crate) fn cp_dust_tests(isa: Isa, c: &Cands, at: &At, ft: f64, sc: &mut DustScratch) {
    dispatch!(isa, cp_dust_tests(c, at, ft, sc))
}

pub(crate) fn rss_batch(
    isa: Isa,
    measured: &[f64],
    simulated: &[f64],
    n_points: usize,
    out_rss: &mut [f64],
    out_n: &mut [u32],
) {
    dispatch!(
        isa,
        rss_batch(measured, simulated, n_points, out_rss, out_n)
    )
}

pub(crate) fn ln_batch(isa: Isa, x: &[f64], out: &mut [f64]) {
    dispatch!(isa, ln_batch(x, out))
}

pub(crate) fn sigma_terms(
    isa: Isa,
    jf: &[f64],
    jr: &[f64],
    atol: f64,
    out_value: &mut [f64],
    out_bound: &mut [u8],
) {
    dispatch!(isa, sigma_terms(jf, jr, atol, out_value, out_bound))
}

pub(crate) fn sigma_total(
    isa: Isa,
    terms: &[f64],
    n_pairs: usize,
    n_times: usize,
    out_total: &mut [f64],
    out_missing: &mut [u32],
) {
    dispatch!(
        isa,
        sigma_total(terms, n_pairs, n_times, out_total, out_missing)
    )
}

pub(crate) fn force_repel(
    isa: Isa,
    p: &crate::force::Repel,
    held: &mut [f64],
    alpha: f64,
    vx: &mut [f64],
    vy: &mut [f64],
    vz: &mut [f64],
) {
    dispatch!(isa, force_repel(p, held, alpha, vx, vy, vz))
}

/// The entry points of one instruction set: safe functions taking the token that call the generic kernels through
/// an inner function compiled with the instruction set's target feature (x86-64 and aarch64; wasm enables its
/// features crate-wide), so that the lane operations inline into it.
#[allow(unused_macros)]
macro_rules! entry_points {
    ($tok:ty, $($feature:literal)?) => {
        pub(crate) fn resample(tok: $tok, times: &[f32], values: &[f32], f: &[f32], out: &mut [f32]) {
            $(#[target_feature(enable = $feature)])?
            unsafe fn inner(tok: $tok, times: &[f32], values: &[f32], f: &[f32], out: &mut [f32]) {
                $crate::lanes::resample_lanes(tok, times, values, f, out)
            }
            // SAFETY: `tok` exists only if the instructions are available.
            unsafe { inner(tok, times, values, f, out) }
        }

        pub(crate) fn distances(
            tok: $tok,
            q: crate::Curve,
            c: &crate::CurveSet,
            p: &crate::Params,
            f: &[f32],
            out: &mut [f32],
        ) {
            $(#[target_feature(enable = $feature)])?
            unsafe fn inner(
                tok: $tok,
                q: crate::Curve,
                c: &crate::CurveSet,
                p: &crate::Params,
                f: &[f32],
                out: &mut [f32],
            ) {
                $crate::lanes::distances_lanes(tok, q, c, p, f, out)
            }
            // SAFETY: `tok` exists only if the instructions are available.
            unsafe { inner(tok, q, c, p, f, out) }
        }

        pub(crate) fn frechet(
            tok: $tok,
            q: crate::Curve,
            c: &crate::CurveSet,
            p: &crate::Params,
            f: &[f32],
            ts: f32,
            out: &mut [f32],
        ) {
            $(#[target_feature(enable = $feature)])?
            unsafe fn inner(
                tok: $tok,
                q: crate::Curve,
                c: &crate::CurveSet,
                p: &crate::Params,
                f: &[f32],
                ts: f32,
                out: &mut [f32],
            ) {
                $crate::lanes::frechet_lanes(tok, q, c, p, f, ts, out)
            }
            // SAFETY: `tok` exists only if the instructions are available.
            unsafe { inner(tok, q, c, p, f, ts, out) }
        }

        pub(crate) fn top_k<F: Fn(u32) -> bool>(
            tok: $tok,
            d: &[f32],
            k: usize,
            excluded: &F,
        ) -> Vec<(u32, f32)> {
            $(#[target_feature(enable = $feature)])?
            unsafe fn inner<F: Fn(u32) -> bool>(tok: $tok, d: &[f32], k: usize, excluded: &F) -> Vec<(u32, f32)> {
                $crate::lanes::top_k_lanes(tok, d, k, excluded)
            }
            // SAFETY: `tok` exists only if the instructions are available.
            unsafe { inner(tok, d, k, excluded) }
        }

        pub(crate) fn cp_best(
            tok: $tok,
            c: &$crate::changepoint::lanes::Cands,
            m: usize,
            at: &$crate::changepoint::lanes::At,
            beta: f64,
            seg: &[f64],
        ) -> (f64, u32) {
            $(#[target_feature(enable = $feature)])?
            unsafe fn inner(
                tok: $tok,
                c: &$crate::changepoint::lanes::Cands,
                m: usize,
                at: &$crate::changepoint::lanes::At,
                beta: f64,
                seg: &[f64],
            ) -> (f64, u32) {
                $crate::changepoint::lanes::simd::best(tok, c, m, at, beta, seg)
            }
            // SAFETY: `tok` exists only if the instructions are available.
            unsafe { inner(tok, c, m, at, beta, seg) }
        }

        pub(crate) fn cp_keep_pelt(
            tok: $tok,
            c: &mut $crate::changepoint::lanes::Cands,
            m: usize,
            at: &$crate::changepoint::lanes::At,
            seg: &[f64],
            k: f64,
            ft: f64,
        ) {
            $(#[target_feature(enable = $feature)])?
            unsafe fn inner(
                tok: $tok,
                c: &mut $crate::changepoint::lanes::Cands,
                m: usize,
                at: &$crate::changepoint::lanes::At,
                seg: &[f64],
                k: f64,
                ft: f64,
            ) {
                $crate::changepoint::lanes::simd::keep_pelt(tok, c, m, at, seg, k, ft)
            }
            // SAFETY: `tok` exists only if the instructions are available.
            unsafe { inner(tok, c, m, at, seg, k, ft) }
        }

        pub(crate) fn cp_dust_tests(
            tok: $tok,
            c: &$crate::changepoint::lanes::Cands,
            at: &$crate::changepoint::lanes::At,
            ft: f64,
            sc: &mut $crate::changepoint::lanes::DustScratch,
        ) {
            $(#[target_feature(enable = $feature)])?
            unsafe fn inner(
                tok: $tok,
                c: &$crate::changepoint::lanes::Cands,
                at: &$crate::changepoint::lanes::At,
                ft: f64,
                sc: &mut $crate::changepoint::lanes::DustScratch,
            ) {
                $crate::changepoint::lanes::simd::dust_tests(tok, c, at, ft, sc)
            }
            // SAFETY: `tok` exists only if the instructions are available.
            unsafe { inner(tok, c, at, ft, sc) }
        }

        pub(crate) fn rss_batch(
            tok: $tok,
            measured: &[f64],
            simulated: &[f64],
            n_points: usize,
            out_rss: &mut [f64],
            out_n: &mut [u32],
        ) {
            $(#[target_feature(enable = $feature)])?
            unsafe fn inner(
                tok: $tok,
                measured: &[f64],
                simulated: &[f64],
                n_points: usize,
                out_rss: &mut [f64],
                out_n: &mut [u32],
            ) {
                $crate::rss::simd::rss_batch(tok, measured, simulated, n_points, out_rss, out_n)
            }
            // SAFETY: `tok` exists only if the instructions are available.
            unsafe { inner(tok, measured, simulated, n_points, out_rss, out_n) }
        }

        pub(crate) fn force_repel(
            tok: $tok,
            p: &$crate::force::Repel,
            held: &mut [f64],
            alpha: f64,
            vx: &mut [f64],
            vy: &mut [f64],
            vz: &mut [f64],
        ) {
            $(#[target_feature(enable = $feature)])?
            unsafe fn inner(
                tok: $tok,
                p: &$crate::force::Repel,
                held: &mut [f64],
                alpha: f64,
                vx: &mut [f64],
                vy: &mut [f64],
                vz: &mut [f64],
            ) {
                $crate::force::simd::repel(tok, p, held, alpha, vx, vy, vz)
            }
            // SAFETY: `tok` exists only if the instructions are available.
            unsafe { inner(tok, p, held, alpha, vx, vy, vz) }
        }

        pub(crate) fn ln_batch(tok: $tok, x: &[f64], out: &mut [f64]) {
            $(#[target_feature(enable = $feature)])?
            unsafe fn inner(tok: $tok, x: &[f64], out: &mut [f64]) {
                $crate::ln::simd::ln_batch(tok, x, out)
            }
            // SAFETY: `tok` exists only if the instructions are available.
            unsafe { inner(tok, x, out) }
        }

        pub(crate) fn sigma_terms(
            tok: $tok,
            jf: &[f64],
            jr: &[f64],
            atol: f64,
            out_value: &mut [f64],
            out_bound: &mut [u8],
        ) {
            $(#[target_feature(enable = $feature)])?
            unsafe fn inner(
                tok: $tok,
                jf: &[f64],
                jr: &[f64],
                atol: f64,
                out_value: &mut [f64],
                out_bound: &mut [u8],
            ) {
                $crate::sigma::simd::terms(tok, jf, jr, atol, out_value, out_bound)
            }
            // SAFETY: `tok` exists only if the instructions are available.
            unsafe { inner(tok, jf, jr, atol, out_value, out_bound) }
        }

        pub(crate) fn sigma_total(
            tok: $tok,
            terms: &[f64],
            n_pairs: usize,
            n_times: usize,
            out_total: &mut [f64],
            out_missing: &mut [u32],
        ) {
            $(#[target_feature(enable = $feature)])?
            unsafe fn inner(
                tok: $tok,
                terms: &[f64],
                n_pairs: usize,
                n_times: usize,
                out_total: &mut [f64],
                out_missing: &mut [u32],
            ) {
                $crate::sigma::simd::totals(tok, terms, n_pairs, n_times, out_total, out_missing)
            }
            // SAFETY: `tok` exists only if the instructions are available.
            unsafe { inner(tok, terms, n_pairs, n_times, out_total, out_missing) }
        }
    };
}
#[allow(unused_imports)]
pub(crate) use entry_points;

// ---------------------------------------------------------------- kernels

/// `min(hi, max(lo, x))`, as `scalar::clamp`.
#[inline(always)]
fn clamp<L: Lanes8>(l: L, x: L::V, lo: L::V, hi: L::V) -> L::V {
    l.min(hi, l.max(lo, x))
}

/// NaN lanes written as `f32::NAN`.
#[inline(always)]
fn canon<L: Lanes8>(l: L, v: L::V) -> L::V {
    l.select(l.is_nan(v), l.splat(f32::NAN), v)
}

/// Stores the first `m` lanes of `v` at `out[..m]`.
#[inline(always)]
fn store_first<L: Lanes8>(l: L, v: L::V, out: &mut [f32]) {
    let mut a = [0.0f32; 8];
    l.store(v, &mut a);
    let m = out.len();
    out.copy_from_slice(&a[..m]);
}

#[inline(always)]
pub(crate) fn resample_lanes<L: Lanes8>(
    l: L,
    times: &[f32],
    values: &[f32],
    f: &[f32],
    out: &mut [f32],
) {
    let n = times.len();
    let (t0, t1) = (times[0], times[n - 1]);
    let (vt0, vt1) = (l.splat(t0), l.splat(t1));
    let span = l.splat(t1 - t0);
    let (mut g, mut tj, mut tj1, mut vj, mut vj1) = (
        [0.0f32; 8],
        [0.0f32; 8],
        [0.0f32; 8],
        [0.0f32; 8],
        [0.0f32; 8],
    );
    for (fc, oc) in f.chunks_exact(8).zip(out.chunks_exact_mut(8)) {
        let fv = l.load(fc.try_into().expect("8 lanes"));
        let gv = clamp(l, l.add(vt0, l.mul(span, fv)), vt0, vt1);
        l.store(gv, &mut g);
        for q in 0..8 {
            let j = scalar::knot(times, g[q]);
            tj[q] = times[j];
            tj1[q] = times[j + 1];
            vj[q] = values[j];
            vj1[q] = values[j + 1];
        }
        let (tj, tj1, vj, vj1) = (l.load(&tj), l.load(&tj1), l.load(&vj), l.load(&vj1));
        let w = l.div(l.sub(gv, tj), l.sub(tj1, tj));
        let v = canon(l, l.add(vj, l.mul(l.sub(vj1, vj), w)));
        let oc: &mut [f32; 8] = oc.try_into().expect("8 lanes");
        l.store(v, oc);
    }
}

/// Loop invariants of a row value: `R - 1`, `R - 2`, 0 and R.
#[derive(Clone, Copy)]
struct RowConsts<V> {
    rm1: V,
    rm2: V,
    zero: V,
    r: usize,
}

/// Row values at `t` of 8 rows of `rows`, lane `q` starting at `base[q]`, with first times `t0` and ranges
/// `span`: `FORMAT.md`, "Row value", as `scalar::row_value`.
#[inline(always)]
fn row_values<L: Lanes8>(
    l: L,
    k: &RowConsts<L::V>,
    rows: &[f32],
    base: &[i32; 8],
    t: L::V,
    t0: L::V,
    span: L::V,
) -> L::V {
    let p = l.mul(l.div(l.sub(t, t0), span), k.rm1);
    let i = clamp(l, l.floor(p), k.zero, k.rm2);
    let w = l.sub(p, i);
    // Lanes where `i` is NaN (then so are `w` and the value) read any value of the row.
    let (a0, a1) = l.gather_pairs(rows, base, k.r, i);
    l.add(a0, l.mul(l.sub(a1, a0), w))
}

/// One block of 8 candidates of `c` from `start`: their indices, gathered times and noises, and the shared range.
struct Block<V> {
    m: usize,
    base: [i32; 8],
    ct0: V,
    cspan: V,
    cn: V,
    lo: V,
    span: V,
    ok: V,
    any: bool,
}

/// Query-side loop invariants.
struct Query<'a, V> {
    row: &'a [f32],
    t0: V,
    t1: V,
    span: V,
    need: V,
    noise: V,
}

impl<'a, V: Copy> Query<'a, V> {
    #[inline(always)]
    fn new<L: Lanes8<V = V>>(l: L, q: &Curve<'a>, p: &Params) -> Self {
        let qspan = q.t1 - q.t0;
        Query {
            row: q.row,
            t0: l.splat(q.t0),
            t1: l.splat(q.t1),
            span: l.splat(qspan),
            need: l.splat(p.min_overlap * qspan),
            noise: l.splat(q.noise),
        }
    }
}

#[inline(always)]
fn block<L: Lanes8>(l: L, q: &Query<L::V>, c: &CurveSet, start: usize) -> Block<L::V> {
    let m = (c.len() - start).min(8);
    let mut idx = [0usize; 8];
    for (q, x) in idx.iter_mut().enumerate() {
        *x = start + q.min(m - 1);
    }
    let gather = |s: &[f32]| {
        let mut a = [0.0f32; 8];
        for q in 0..8 {
            a[q] = s[idx[q]];
        }
        a
    };
    let (ct0, ct1, cn) = (
        l.load(&gather(c.t0)),
        l.load(&gather(c.t1)),
        l.load(&gather(c.noise)),
    );
    let lo = l.max(q.t0, ct0);
    let hi = l.min(q.t1, ct1);
    let span = l.sub(hi, lo);
    let ok = l.and(l.gt(hi, lo), l.ge(span, q.need));
    Block {
        m,
        base: idx.map(|i| (i * c.r) as i32),
        ct0,
        cspan: l.sub(ct1, ct0),
        cn,
        lo,
        span,
        ok,
        any: l.bitmask(ok) != 0,
    }
}

#[inline(always)]
pub(crate) fn distances_lanes<L: Lanes8>(
    l: L,
    q: Curve,
    c: &CurveSet,
    p: &Params,
    f: &[f32],
    out: &mut [f32],
) {
    let k = RowConsts {
        rm1: l.splat((c.r - 1) as f32),
        rm2: l.splat((c.r - 2) as f32),
        zero: l.splat(0.0),
        r: c.r,
    };
    let qv = Query::new(l, &q, p);
    let sf = l.splat(p.s as f32);
    let nan = l.splat(f32::NAN);
    let qbase = [0i32; 8];
    for (bi, oc) in out.chunks_mut(8).enumerate() {
        let b = block(l, &qv, c, bi * 8);
        if !b.any {
            oc.fill(f32::NAN);
            continue;
        }
        let mut acc = k.zero;
        for &fk in f {
            let t = l.add(b.lo, l.mul(b.span, l.splat(fk)));
            let a = row_values(l, &k, qv.row, &qbase, t, qv.t0, qv.span);
            let bb = row_values(l, &k, c.rows, &b.base, t, b.ct0, b.cspan);
            let d = l.sub(a, bb);
            acc = l.add(acc, l.mul(d, d));
        }
        let mut dist = l.sqrt(l.div(acc, sf));
        if p.scaled {
            dist = l.div(
                dist,
                l.sqrt(l.add(l.mul(qv.noise, qv.noise), l.mul(b.cn, b.cn))),
            );
        }
        let dist = canon(l, l.select(b.ok, dist, nan));
        debug_assert_eq!(oc.len(), b.m);
        store_first(l, dist, oc);
    }
}

/// Whether every lane of every value is finite with magnitude at most 2^60: then each Fréchet ground distance is
/// finite (its square is at most 2^123), not NaN and not -0.0 (a square root of a sum of squares is +0.0 or more).
#[inline(always)]
fn bounded<L: Lanes8>(l: L, vs: &[&[L::V]]) -> bool {
    let b = (1u64 << 60) as f32;
    let (hi, lo) = (l.splat(b), l.splat(-b));
    let mut ok = l.ge(hi, lo);
    for v in vs {
        for &x in v.iter() {
            ok = l.and(ok, l.and(l.le(x, hi), l.ge(x, lo)));
        }
    }
    l.bitmask(ok) == 0xff
}

#[inline(always)]
fn fmin<L: Lanes8, const FAST: bool>(l: L, a: L::V, b: L::V) -> L::V {
    if FAST {
        l.min_fast(a, b)
    } else {
        l.min(a, b)
    }
}

#[inline(always)]
fn fmax<L: Lanes8, const FAST: bool>(l: L, a: L::V, b: L::V) -> L::V {
    if FAST {
        l.max_fast(a, b)
    } else {
        l.max(a, b)
    }
}

/// Ground distance `sqrt((T_i - T_j)² + (x_i - y_j)²)`.
#[inline(always)]
fn ground<L: Lanes8>(l: L, ti: L::V, tj: L::V, xi: L::V, yj: L::V) -> L::V {
    let dt = l.sub(ti, tj);
    let dx = l.sub(xi, yj);
    l.sqrt(l.add(l.mul(dt, dt), l.mul(dx, dx)))
}

/// The Fréchet recurrence of `FORMAT.md` over 8 lanes; `FAST` uses the fast min/max (inputs checked by
/// [`bounded`]). `row` is scratch of S vectors.
#[inline(always)]
fn frechet_dp<L: Lanes8, const FAST: bool>(
    l: L,
    tt: &[L::V],
    xx: &[L::V],
    yy: &[L::V],
    row: &mut [L::V],
) -> L::V {
    let s = tt.len();
    let (tt, xx, yy, row) = (&tt[..s], &xx[..s], &yy[..s], &mut row[..s]);
    let mut v = ground(l, tt[0], tt[0], xx[0], yy[0]);
    row[0] = v;
    for j in 1..s {
        v = fmax::<L, FAST>(l, v, ground(l, tt[0], tt[j], xx[0], yy[j]));
        row[j] = v;
    }
    for i in 1..s {
        let (ti, xi) = (tt[i], xx[i]);
        let mut diag = row[0];
        let mut left = fmax::<L, FAST>(l, row[0], ground(l, ti, tt[0], xi, yy[0]));
        row[0] = left;
        for j in 1..s {
            let up = row[j];
            let m = fmin::<L, FAST>(l, fmin::<L, FAST>(l, up, diag), left);
            let v = fmax::<L, FAST>(l, m, ground(l, ti, tt[j], xi, yy[j]));
            diag = up;
            row[j] = v;
            left = v;
        }
    }
    row[s - 1]
}

#[inline(always)]
pub(crate) fn frechet_lanes<L: Lanes8>(
    l: L,
    q: Curve,
    c: &CurveSet,
    p: &Params,
    f: &[f32],
    time_scale: f32,
    out: &mut [f32],
) {
    let s = p.s;
    let k = RowConsts {
        rm1: l.splat((c.r - 1) as f32),
        rm2: l.splat((c.r - 2) as f32),
        zero: l.splat(0.0),
        r: c.r,
    };
    let qv = Query::new(l, &q, p);
    let (one, nan, ts) = (l.splat(1.0), l.splat(f32::NAN), l.splat(time_scale));
    let sq = if p.scaled { qv.noise } else { one };
    let qbase = [0i32; 8];
    let mut tt = vec![k.zero; s];
    let mut xx = vec![k.zero; s];
    let mut yy = vec![k.zero; s];
    let mut row = vec![k.zero; s];
    for (bi, oc) in out.chunks_mut(8).enumerate() {
        let b = block(l, &qv, c, bi * 8);
        if !b.any {
            oc.fill(f32::NAN);
            continue;
        }
        let sc = if p.scaled { b.cn } else { one };
        for (j, &fk) in f.iter().enumerate() {
            let t = l.add(b.lo, l.mul(b.span, l.splat(fk)));
            tt[j] = l.div(t, ts);
            xx[j] = l.div(row_values(l, &k, qv.row, &qbase, t, qv.t0, qv.span), sq);
            yy[j] = l.div(row_values(l, &k, c.rows, &b.base, t, b.ct0, b.cspan), sc);
        }
        let v = if L::FAST_MINMAX && bounded(l, &[&tt, &xx, &yy]) {
            FAST_BLOCKS.fetch_add(1, Ordering::Relaxed);
            frechet_dp::<L, true>(l, &tt, &xx, &yy, &mut row)
        } else {
            if L::FAST_MINMAX {
                EXACT_BLOCKS.fetch_add(1, Ordering::Relaxed);
            }
            frechet_dp::<L, false>(l, &tt, &xx, &yy, &mut row)
        };
        let v = canon(l, l.select(b.ok, v, nan));
        store_first(l, v, oc);
    }
}

#[inline(always)]
pub(crate) fn top_k_lanes<L: Lanes8, F: Fn(u32) -> bool>(
    l: L,
    d: &[f32],
    k: usize,
    excluded: &F,
) -> Vec<(u32, f32)> {
    let mut best = Vec::with_capacity(k + 1);
    if k == 0 {
        return best;
    }
    let mut tau = f32::INFINITY;
    let chunks = d.chunks_exact(8);
    let rest = chunks.remainder();
    let mut row = 0u32;
    for ch in chunks {
        let ch: &[f32; 8] = ch.try_into().expect("8 lanes");
        // A distance above the K-th best (or NaN) cannot enter: skip the 8 unless one may.
        let mut bits = l.bitmask(l.le(l.load(ch), l.splat(tau)));
        while bits != 0 {
            let q = bits.trailing_zeros();
            bits &= bits - 1;
            tau = scalar::offer(&mut best, k, row + q, ch[q as usize], excluded);
        }
        row += 8;
    }
    for (q, &x) in rest.iter().enumerate() {
        scalar::offer(&mut best, k, row + q as u32, x, excluded);
    }
    best
}
