//! The entropy production rate σ of Zen mode's Flow view (the spec's "Flow: the entropy production rate σ",
//! `atlas/FORMAT.md` "Entropy production rate σ"): the atlas reads every reaction of the models as one-way, so opposite
//! reactions are paired as each other's reverse, and σ is the sum over the pairs of `(J⁺ − J⁻) · ln(J⁺ / J⁻)` (the form
//! Rao and Esposito 2016, eq. 55, give for reversible elementary mass-action reactions, applied to the pairs),
//! in k_B times the reactions' rate unit (k_B/min for rates in 1/min). The pairing and the fluxes are the caller's
//! (`knobs.json` `reaction_pairs`, the engine's reaction rates); this module computes the terms and their sum.
//!
//! [`sigma_terms`] gives one term per element of the fluxes `jf` (J⁺) and `jr` (J⁻), with the solver's absolute
//! tolerance `atol`:
//!
//! - either flux not finite (NaN, ±∞): the term is missing, NaN (`f64::NAN`), never 0;
//! - both above atol: the exact term `d · ln(jf / jr)`, with `d = jf − jr`;
//! - exactly one at or below atol (its ratio is noise, and the exact term could be any size): the lower bound
//!   `2 (jf − jr)² / (jf + jr)`, which follows from `ln x ≥ 2 (x − 1) / (x + 1)` for x ≥ 1, with its flag set (shown
//!   as "≥");
//! - both at or below atol: +0.0;
//! - a term that comes out not finite (+∞: a quotient or the product overflowed) is missing too, NaN with the flag 0:
//!   no term is ever ±∞, so a missing term is exactly a NaN one, and it is counted where the terms are summed.
//!
//! A flux below 0 is not the rate of a one-way reaction: it is at or below atol (atol ≥ 0), and it counts as zero.
//! Every flux enters as `max(v, +0)` (a negative value or -0.0 is +0.0; a value above 0 is itself, so a side above
//! atol is unchanged), and with a +0 there the bound is twice the other side. Every term is therefore at least 0.
//!
//! With `u = d / (jf + jr)` the bound is `d · (2u)`, and the log of the exact term is, for a ratio near 1 (`|u| <
//! 1/8`, the ratio within 7/9 and 9/7, and `jf + jr` finite), `ln_ratio(u) = 2u + u · R(u²)`, the series of fdlibm's
//! log (`src/ln.rs`: its s is this u), and otherwise [`crate::ln`]`(jf / jr)`. Near equilibrium the ratio rounded
//! first would carry its rounding (ε, relative) into a log near 0: the term's relative error would be ε / (x − 1),
//! 10⁻⁶ at a ratio of 1 + 10⁻¹⁰. From u it stays a few ε. And since R ≥ 0, the log is at least `2u` in size with the
//! sign of u, so the computed bound is never above the computed exact term of the same two values (rounding is
//! monotone, and 2u is exact: the bound is `d · 2u` rounded once); away from 1 the two differ by more than 0.5 %.
//!
//! A side at or below atol and above 0 keeps its value in the bound. Finite fluxes give no NaN: `jf / jr` is above 0 on
//! the exact path, and on the bound path `jf + jr` is above 0 (one side is above atol, the other at least +0). A term
//! would be +∞ only where a quotient or the product overflows, for fluxes near 10³⁰⁸ or 10³⁰⁸ apart (J⁺ = 1e300
//! against J⁻ = 1e-10); it is then missing, by the last rule. The computed bound is never above the computed exact
//! term where both are present.
//!
//! [`sigma_total`] sums the terms of each time over the pairs: `terms` is pair-major (`terms[p · n_times + t]`, the
//! layout of one series per pair).
//!
//! # The canonical order
//!
//! The scalar kernel is the definition. IEEE float64 sub, mul, div and add, no fused multiply-add (no kernel is
//! compiled with `fma`, and Rust never contracts `a * b + c`), each expression evaluated as written above.
//!
//! - A term is a function of its two fluxes and atol only; [`crate::ln`] and `ln_ratio` give the same bits on every
//!   instruction set.
//! - The total of time t: the terms of the pairs `p < 4 · ⌊n_pairs / 4⌋` go to four accumulators by `p mod 4`, each
//!   from +0.0, in increasing p; they are combined as `(a0 + a1) + (a2 + a3)`; the pairs after them are added in
//!   increasing p (the order of `rss_batch`). A term that is not finite (NaN, or ±∞ from terms not written by
//!   [`sigma_terms`]) is missing: left out and counted in `out_missing`.
//! - A missing term is never counted as zero. Every term is at least 0, so the sum of the terms present is a lower
//!   bound of σ: the total's flag is set when any of the time's terms is missing, or the flag of any of its terms is
//!   set. When every term of a time is missing (and there is a pair), its total is missing too: `f64::NAN`, with the
//!   flag 0 and `n_pairs` counted. With no pair at all, every total is +0.0, flag 0, nothing counted.
//! - A total whose sum is not finite (finite terms whose sum overflows, near 10³⁰⁸; or ∞ − ∞ between accumulators)
//!   is missing, though its terms are not: `f64::NAN`, flag 0 (there is no total to bound), the missing terms still
//!   counted, so fewer than `n_pairs` (the readout's "too large to add up").
//!
//! The SIMD kernels run 4 elements, or 4 times, in the 4 float64 lanes of `crate::lanes::Lanes4d` (one `__m256d` on
//! AVX2, two `float64x2_t` on NEON, two `v128` on simd128 and relaxed SIMD). For the terms every lane computes the
//! exact term and the bound, with the lanes of `src/ln.rs`, and lane selects keep the rule's (a log that no lane of
//! the block needs is not computed, which changes no lane's bits); the elements after the last
//! block of 4 are the scalar code's. For the totals lane q holds time `t + q`, with the four accumulators as four
//! vectors, so each lane runs its time's sums in the scalar order; a missing term adds +0.0 where the scalar kernel
//! adds nothing: the same bits, because an accumulator is never -0.0 (it starts at +0.0, and a sum of two numbers is
//! -0.0 only when both are), and `x + 0.0` is `x` for every other x (±∞ and NaN stay so). The times after the last
//! block of 4, the flags (integers), and what a missing term makes of a total (a pass over the sums and counts) are
//! the scalar code's. The relaxed-SIMD build differs from simd128 only in `select`
//! (`i64x2.relaxed_laneselect`, on masks whose lanes are all ones or all zeros, where it equals `v128.bitselect`); no
//! relaxed arithmetic is used.

use crate::ln::{ln, ln_ratio};
use crate::{check_isa, check_len, Error, Isa, Result};

/// Below this |u| the log of the ratio is [`ln_ratio`]`(u)`: the ratio within 7/9 and 9/7, inside the range of
/// fdlibm's series (|s| < 3 − 2√2).
const NEAR: f64 = 0.125;

/// A flux as the rule takes it: below 0 (or -0.0) it counts as zero, +0.0; a value above 0 is itself.
#[inline(always)]
fn rate(v: f64) -> f64 {
    if v > 0.0 {
        v
    } else {
        0.0
    }
}

/// The term of one pair at one time, and its bound flag: the rule of the module documentation.
#[inline(always)]
pub(crate) fn term(jf: f64, jr: f64, atol: f64) -> (f64, u8) {
    if !(jf.is_finite() && jr.is_finite()) {
        return (f64::NAN, 0);
    }
    let (jf, jr) = (rate(jf), rate(jr));
    let d = jf - jr;
    let sum = jf + jr;
    let u = d / sum;
    let (v, flag) = match (jf > atol, jr > atol) {
        (true, true) => {
            let lr = if u.abs() < NEAR && sum < f64::INFINITY {
                ln_ratio(u)
            } else {
                ln(jf / jr)
            };
            (d * lr, 0)
        }
        (false, false) => (0.0, 0),
        _ => (d * (2.0 * u), 1),
    };
    // a term that overflowed is missing, as a flux that is not finite makes it
    if v.abs() < f64::INFINITY {
        (v, flag)
    } else {
        (f64::NAN, 0)
    }
}

/// The σ term of each element of the fluxes `jf` (J⁺) and `jr` (J⁻): `out_value` receives the term (NaN when it is
/// missing) and `out_bound` 1 where it is the lower bound, 0 elsewhere (the module documentation). `atol` is the
/// solver's absolute tolerance, a finite number of at least 0. On an error nothing is written.
pub fn sigma_terms(
    jf: &[f64],
    jr: &[f64],
    atol: f64,
    isa: Isa,
    out_value: &mut [f64],
    out_bound: &mut [u8],
) -> Result<()> {
    check_len("jr", jf.len(), jr.len())?;
    check_len("out_value", jf.len(), out_value.len())?;
    check_len("out_bound", jf.len(), out_bound.len())?;
    if !(atol.is_finite() && atol >= 0.0) {
        return Err(Error::Atol(atol));
    }
    check_isa(isa)?;
    match isa {
        Isa::Scalar => {
            for (i, (&f, &r)) in jf.iter().zip(jr).enumerate() {
                (out_value[i], out_bound[i]) = term(f, r, atol);
            }
        }
        _ => crate::lanes::sigma_terms(isa, jf, jr, atol, out_value, out_bound),
    }
    Ok(())
}

/// The total σ of each of `n_times` times over `n_pairs` pairs: `terms` and `bound` are `n_pairs × n_times`,
/// pair-major (`terms[p · n_times + t]`, as [`sigma_terms`] writes one series per pair). `out_total[t]` receives the
/// sum of time t's terms in the canonical order (module documentation), the missing (not finite) ones left out;
/// `out_missing[t]` how many were missing; `out_bound[t]` 1 when the total is a lower bound of σ (a term is missing,
/// or any of its flags is set), else 0. A time whose every term is missing has the total NaN (missing, never 0) and
/// the flag 0, and so has a time whose sum is not finite (too large to add up); with no pair, every total is +0.0.
/// On an error nothing is written.
#[allow(clippy::too_many_arguments)]
pub fn sigma_total(
    terms: &[f64],
    bound: &[u8],
    n_pairs: usize,
    n_times: usize,
    isa: Isa,
    out_total: &mut [f64],
    out_bound: &mut [u8],
    out_missing: &mut [u32],
) -> Result<()> {
    let cells = n_pairs
        .checked_mul(n_times)
        .ok_or(Error::TooMany(n_pairs))?;
    check_len("terms", cells, terms.len())?;
    check_len("bound", cells, bound.len())?;
    check_len("out_total", n_times, out_total.len())?;
    check_len("out_bound", n_times, out_bound.len())?;
    check_len("out_missing", n_times, out_missing.len())?;
    // a count is a u32
    if n_pairs > u32::MAX as usize {
        return Err(Error::TooMany(n_pairs));
    }
    check_isa(isa)?;
    flags(bound, n_times, out_bound);
    if n_pairs == 0 {
        out_total.fill(0.0);
        out_missing.fill(0);
        return Ok(());
    }
    match isa {
        Isa::Scalar => {
            for t in 0..n_times {
                (out_total[t], out_missing[t]) = total_at(terms, n_pairs, n_times, t);
            }
        }
        _ => crate::lanes::sigma_total(isa, terms, n_pairs, n_times, out_total, out_missing),
    }
    missing_terms(n_pairs, out_total, out_bound, out_missing);
    Ok(())
}

/// What a missing term makes of a total (`n_pairs` > 0): with every term missing there is no total (NaN, flag 0);
/// with a sum too large to add up (NaN already) neither (flag 0); otherwise, with some missing, the sum of the others is
/// a lower bound (flag 1). Shared by every instruction set.
fn missing_terms(n_pairs: usize, out_total: &mut [f64], out_bound: &mut [u8], out_missing: &[u32]) {
    for ((total, flag), &m) in out_total
        .iter_mut()
        .zip(out_bound.iter_mut())
        .zip(out_missing)
    {
        if m as usize == n_pairs {
            *total = f64::NAN;
            *flag = 0;
        } else if total.is_nan() {
            *flag = 0;
        } else if m > 0 {
            *flag = 1;
        }
    }
}

/// `out[t]` = 1 when any pair's flag at time t is set. Integers: shared by every instruction set.
fn flags(bound: &[u8], n_times: usize, out: &mut [u8]) {
    out.fill(0);
    if n_times == 0 {
        return;
    }
    for row in bound.chunks_exact(n_times) {
        for (o, &b) in out.iter_mut().zip(row) {
            *o |= u8::from(b != 0);
        }
    }
}

/// The scalar kernel of one time: the four accumulators over the whole blocks of four pairs, then [`finish`].
pub(crate) fn total_at(terms: &[f64], n_pairs: usize, n_times: usize, t: usize) -> (f64, u32) {
    let full = n_pairs & !3;
    let mut a = [0.0f64; 4];
    let mut missing = 0u32;
    for p in 0..full {
        let v = terms[p * n_times + t];
        if v.abs() < f64::INFINITY {
            a[p & 3] += v;
        } else {
            missing += 1;
        }
    }
    finish(a, missing, terms, n_pairs, n_times, t)
}

/// `(a0 + a1) + (a2 + a3)`, then the pairs after the last block of four in order, with their missing (not finite)
/// terms counted; a total that is not finite (too large to add up) as `f64::NAN`.
#[inline(always)]
fn finish(
    a: [f64; 4],
    mut missing: u32,
    terms: &[f64],
    n_pairs: usize,
    n_times: usize,
    t: usize,
) -> (f64, u32) {
    let mut sum = (a[0] + a[1]) + (a[2] + a[3]);
    for p in (n_pairs & !3)..n_pairs {
        let v = terms[p * n_times + t];
        if v.abs() < f64::INFINITY {
            sum += v;
        } else {
            missing += 1;
        }
    }
    (
        if sum.abs() < f64::INFINITY {
            sum
        } else {
            f64::NAN
        },
        missing,
    )
}

/// The kernels over [`Lanes4d`](crate::lanes::Lanes4d), called by the entry points of `crate::lanes` with an
/// instruction set's token.
#[cfg(any(
    target_arch = "x86_64",
    target_arch = "aarch64",
    all(target_arch = "wasm32", target_feature = "simd128")
))]
pub(crate) mod simd {
    use super::{term, total_at, NEAR};
    use crate::lanes::Lanes4d;
    use crate::ln::simd::{ln, ln_ratio};

    #[inline(always)]
    fn four(x: &[f64]) -> &[f64; 4] {
        x.try_into().expect("4 lanes")
    }

    /// The terms, 4 elements at a time; the elements after the last block of 4 by the scalar [`term`].
    #[inline(always)]
    pub(crate) fn terms<L: Lanes4d>(
        l: L,
        jf: &[f64],
        jr: &[f64],
        atol: f64,
        out_value: &mut [f64],
        out_bound: &mut [u8],
    ) {
        let full = jf.len() & !3;
        let (zero, two, inf, nan, at, near) = (
            l.splat(0.0),
            l.splat(2.0),
            l.splat(f64::INFINITY),
            l.splat(f64::NAN),
            l.splat(atol),
            l.splat(NEAR),
        );
        let blocks = jf[..full]
            .chunks_exact(4)
            .zip(jr[..full].chunks_exact(4))
            .zip(out_value[..full].chunks_exact_mut(4))
            .zip(out_bound[..full].chunks_exact_mut(4));
        for (((fc, rc), vc), bc) in blocks {
            let (f, r) = (l.load(four(fc)), l.load(four(rc)));
            // |x| < ∞ is false for ±∞ and NaN
            let finite = l.and(l.lt(l.abs(f), inf), l.lt(l.abs(r), inf));
            // a flux below 0, or -0.0, counts as +0.0 (the scalar `rate`; a NaN lane is missing whatever it becomes)
            let (f, r) = (
                l.select(l.gt(f, zero), f, zero),
                l.select(l.gt(r, zero), r, zero),
            );
            let (above_f, above_r) = (l.gt(f, at), l.gt(r, at));
            let both = l.and(above_f, above_r);
            // exactly one above atol: either, but not both
            let one = l.select(both, zero, l.or(above_f, above_r));
            let d = l.sub(f, r);
            let sum = l.add(f, r);
            let u = l.div(d, sum);
            let series = l.and(l.lt(l.abs(u), near), l.lt(sum, inf));
            // a log no lane of the block needs is not computed (the lanes that would read it are not exact terms)
            let lr = match (
                l.bitmask(l.and(both, series)),
                l.bitmask(l.select(series, zero, both)),
            ) {
                (_, 0) => ln_ratio(l, u),
                (0, _) => ln(l, l.div(f, r)),
                _ => l.select(series, ln_ratio(l, u), ln(l, l.div(f, r))),
            };
            let exact = l.mul(d, lr);
            let lower = l.mul(d, l.mul(two, u));
            let v = l.select(both, exact, l.select(one, lower, zero));
            // a term that overflowed is missing, as a flux that is not finite makes it
            let ok = l.and(finite, l.lt(l.abs(v), inf));
            l.store(l.select(ok, v, nan), vc.try_into().expect("4 lanes"));
            let flags = l.bitmask(l.and(ok, one));
            for (q, b) in bc.iter_mut().enumerate() {
                *b = ((flags >> q) & 1) as u8;
            }
        }
        for i in full..jf.len() {
            (out_value[i], out_bound[i]) = term(jf[i], jr[i], atol);
        }
    }

    /// One pair's terms at times `t..t + 4`, a missing (not finite) one as +0.0, and the lanes that are present.
    #[inline(always)]
    fn row<L: Lanes4d>(l: L, terms: &[f64], p: usize, n_times: usize, t: usize) -> (L::V, L::V) {
        let at = p * n_times + t;
        let v = l.load(four(&terms[at..at + 4]));
        // |x| < ∞ is false for ±∞ and NaN
        let ok = l.lt(l.abs(v), l.splat(f64::INFINITY));
        (l.select(ok, v, l.splat(0.0)), ok)
    }

    /// The totals, 4 times at a time (lane q is time t + q); the times after the last block of 4 by the scalar
    /// [`total_at`]. `n_pairs` > 0.
    #[inline(always)]
    pub(crate) fn totals<L: Lanes4d>(
        l: L,
        terms: &[f64],
        n_pairs: usize,
        n_times: usize,
        out_total: &mut [f64],
        out_missing: &mut [u32],
    ) {
        let (zero, one, nan, inf) = (
            l.splat(0.0),
            l.splat(1.0),
            l.splat(f64::NAN),
            l.splat(f64::INFINITY),
        );
        let full = n_pairs & !3;
        let blocks = n_times & !3;
        for t in (0..blocks).step_by(4) {
            let mut acc = [zero; 4];
            let mut missing = zero;
            for p in (0..full).step_by(4) {
                for (q, a) in acc.iter_mut().enumerate() {
                    let (v, ok) = row(l, terms, p + q, n_times, t);
                    *a = l.add(*a, v);
                    missing = l.add(missing, l.select(ok, zero, one));
                }
            }
            let mut sum = l.add(l.add(acc[0], acc[1]), l.add(acc[2], acc[3]));
            for p in full..n_pairs {
                let (v, ok) = row(l, terms, p, n_times, t);
                sum = l.add(sum, v);
                missing = l.add(missing, l.select(ok, zero, one));
            }
            // a sum that is not finite is too large to add up
            let sum = l.select(l.lt(l.abs(sum), inf), sum, nan);
            l.store(sum, (&mut out_total[t..t + 4]).try_into().expect("4 lanes"));
            let mut m = [0.0f64; 4];
            l.store(missing, &mut m);
            for (o, &c) in out_missing[t..t + 4].iter_mut().zip(&m) {
                // a count of at most u32::MAX, exact in float64
                *o = c as u32;
            }
        }
        for t in blocks..n_times {
            (out_total[t], out_missing[t]) = total_at(terms, n_pairs, n_times, t);
        }
    }
}
