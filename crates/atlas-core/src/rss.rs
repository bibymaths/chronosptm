//! The distance to the measured data: the residual sum of squares of measured against simulated values, per series
//! (`atlas/FORMAT.md`, "Distance to measured").
//!
//! A batch is `n_series` series of `n_points` float64 each, row-major, measured and simulated side by side; a series
//! shorter than `n_points` is padded with NaN. A NaN on either side is missing: that point is left out and not
//! counted (why it is missing is the caller's to count). Every other point counts, infinities included.
//!
//! # The canonical order
//!
//! The scalar kernel is the definition. With `d_j = measured_j − simulated_j` (IEEE float64 sub, mul and add, no
//! fused multiply-add: no kernel is compiled with `fma`, and Rust never contracts `a * b + c`):
//!
//! - the points `j < 4 * (n_points / 4)` go to four accumulators by `j mod 4`, each starting at +0.0:
//!   `a[j % 4] += d_j * d_j` in increasing j;
//! - the four are combined as `(a0 + a1) + (a2 + a3)`;
//! - the points after them (the tail, fewer than 4) are added to that in index order.
//!
//! The SIMD kernels hold the four accumulators in 4 float64 lanes ([`crate::lanes::Lanes4d`]: one `__m256d` on
//! AVX2, two `float64x2_t` on NEON, two `v128` on simd128 and relaxed SIMD), so lane q runs accumulator q's sums in
//! the scalar order. A lane whose point is missing adds +0.0 where the scalar kernel adds nothing: the same bits,
//! because an accumulator is never -0.0 (it starts at +0.0, a square is +0.0 or more, +inf or NaN, and +0.0 + +0.0 is
//! +0.0), and `x + 0.0` is `x` for every other x but NaN, which stays NaN. The combination and the tail are scalar
//! code shared by every instruction set. The relaxed-SIMD build differs from simd128 only in `select`
//! (`i64x2.relaxed_laneselect`, on comparison masks only, where it equals `v128.bitselect`); no relaxed arithmetic
//! is used.
//!
//! A sum that is NaN (`inf − inf` at a point, or a NaN that is not missing because it arose in the arithmetic) is
//! written as `f64::NAN` (`0x7ff8_0000_0000_0000`, the float64 form of the `0x7fc0_0000` the float32 kernels write):
//! instruction sets differ in the NaN they produce, and wasm leaves it unspecified. The count does not depend on the
//! values.

use crate::{check_isa, check_len, Error, Isa, Result};

/// The residual sum of squares of each of `n_series` series of `n_points` points (`measured` and `simulated`, both
/// `n_series × n_points`, row-major): `out_rss[i]` receives the sum of `(measured − simulated)²` over the points of
/// series i where neither side is NaN, in the canonical order of this module, and `out_n[i]` how many points that
/// is. A series of no point, or of nothing but missing points, gives +0.0 and 0. On an error nothing is written.
pub fn rss_batch(
    measured: &[f64],
    simulated: &[f64],
    n_series: usize,
    n_points: usize,
    isa: Isa,
    out_rss: &mut [f64],
    out_n: &mut [u32],
) -> Result<()> {
    let cells = n_series
        .checked_mul(n_points)
        .ok_or(Error::TooMany(n_series))?;
    check_len("measured", cells, measured.len())?;
    check_len("simulated", cells, simulated.len())?;
    check_len("out_rss", n_series, out_rss.len())?;
    check_len("out_n", n_series, out_n.len())?;
    // a count is a u32
    if n_points > u32::MAX as usize {
        return Err(Error::TooMany(n_points));
    }
    check_isa(isa)?;
    if n_points == 0 {
        out_rss.fill(0.0);
        out_n.fill(0);
        return Ok(());
    }
    match isa {
        Isa::Scalar => {
            for (i, (m, s)) in measured
                .chunks_exact(n_points)
                .zip(simulated.chunks_exact(n_points))
                .enumerate()
            {
                (out_rss[i], out_n[i]) = series(m, s);
            }
        }
        _ => crate::lanes::rss_batch(isa, measured, simulated, n_points, out_rss, out_n),
    }
    Ok(())
}

/// Whether neither side of a point is missing.
#[inline(always)]
fn present(m: f64, s: f64) -> bool {
    !m.is_nan() && !s.is_nan()
}

/// The scalar kernel of one series: the four accumulators, then [`finish`].
fn series(m: &[f64], s: &[f64]) -> (f64, u32) {
    let full = m.len() & !3;
    let mut a = [0.0f64; 4];
    let mut n = 0u32;
    for (mc, sc) in m[..full].chunks_exact(4).zip(s[..full].chunks_exact(4)) {
        for q in 0..4 {
            if present(mc[q], sc[q]) {
                let d = mc[q] - sc[q];
                a[q] += d * d;
                n += 1;
            }
        }
    }
    finish(a, n, &m[full..], &s[full..])
}

/// `(a0 + a1) + (a2 + a3)`, then the tail in index order, with its points counted; a NaN sum as `f64::NAN`. Shared
/// by every instruction set.
#[inline(always)]
pub(crate) fn finish(a: [f64; 4], mut n: u32, m: &[f64], s: &[f64]) -> (f64, u32) {
    let mut total = (a[0] + a[1]) + (a[2] + a[3]);
    for (&x, &y) in m.iter().zip(s) {
        if present(x, y) {
            let d = x - y;
            total += d * d;
            n += 1;
        }
    }
    (if total.is_nan() { f64::NAN } else { total }, n)
}

/// The kernel over [`Lanes4d`](crate::lanes::Lanes4d), called by the entry points of `crate::lanes` with an
/// instruction set's token: lane q is accumulator q.
#[cfg(any(
    target_arch = "x86_64",
    target_arch = "aarch64",
    all(target_arch = "wasm32", target_feature = "simd128")
))]
pub(crate) mod simd {
    use super::finish;
    use crate::lanes::Lanes4d;

    #[inline(always)]
    fn four(x: &[f64]) -> &[f64; 4] {
        x.try_into().expect("4 lanes")
    }

    /// Every series of the batch (`n_points` > 0).
    #[inline(always)]
    pub(crate) fn rss_batch<L: Lanes4d>(
        l: L,
        measured: &[f64],
        simulated: &[f64],
        n_points: usize,
        out_rss: &mut [f64],
        out_n: &mut [u32],
    ) {
        let full = n_points & !3;
        let zero = l.splat(0.0);
        let series = measured
            .chunks_exact(n_points)
            .zip(simulated.chunks_exact(n_points));
        for ((m, s), (rss, count)) in series.zip(out_rss.iter_mut().zip(out_n.iter_mut())) {
            let mut acc = zero;
            let mut n = 0u32;
            for (mc, sc) in m[..full].chunks_exact(4).zip(s[..full].chunks_exact(4)) {
                let (x, y) = (l.load(four(mc)), l.load(four(sc)));
                let ok = l.ord(x, y);
                let d = l.sub(x, y);
                acc = l.add(acc, l.select(ok, l.mul(d, d), zero));
                n += l.bitmask(ok).count_ones();
            }
            let mut a = [0.0f64; 4];
            l.store(acc, &mut a);
            (*rss, *count) = finish(a, n, &m[full..], &s[full..]);
        }
    }
}
