// chronosptm atlas: adapted from phoskintime v0.8.0 (64c8f866…), rust/cpdust/src/lib.rs; BSD-3-Clause, © 2025 Abhinav Mishra. See THIRD_PARTY.md.
//! Exact changepoints in the mean of a Gaussian series, by penalised likelihood.
//!
//! The series is scaled by a noise estimate σ̂ = MAD(diff y) / (√2 · 0.6745) (a floor, a fraction of the range, keeps
//! smooth simulated curves from being cut into many small steps). The cost of a segment is its residual sum of squares
//! in σ̂ units; the optimum over all segmentations minimises Σ cost + β · (changepoints) (+ log(length) per segment for
//! MBIC, as R's changepoint package defines it: β = 3 ln n). BIC: β = 2 ln n, no length term.
//!
//! Three solvers of the same problem: `op` (optimal partitioning, every candidate, O(n²), the reference), `pelt`
//! (inequality pruning) and `dust` (functional pruning in its 1-D closed form: a candidate is dropped when the interval
//! of means where it could still win lies inside the interval where an older or newer candidate beats it). All three
//! return the same optimum; the pruning only changes the time.
//!
//! The candidate loops run on any [`Isa`] (`lanes.rs`), with the same bits on each: the functions without a suffix
//! use [`Isa::detect_best`], those ending in `_isa` the one given. The log-length term of MBIC comes from a table,
//! `ln k` for every segment length k of the series.
//!
//! Every logarithm of the penalties (β, the MBIC length terms, PELT's bound and DUST's older-neighbour gap) is
//! [`crate::ln`], atlas-core's port of libm's `log`, not the platform's: the costs have the same bits natively (the
//! precompute) and in every browser module.

pub(crate) mod lanes;

use crate::{Error, Isa};
use lanes::{At, Cands, DustScratch};

/// The penalty of a changepoint: β per changepoint, and for MBIC a length term per segment.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Penalty {
    /// Modified BIC, as R's changepoint package defines it: β = 3 ln n, plus ln(length) per segment.
    Mbic,
    /// BIC: β = 2 ln n, no length term.
    Bic,
}

/// Prefix sums of a series and of its squares, so the cost of any segment is O(1).
pub struct Prefix {
    s1: Vec<f64>,
    s2: Vec<f64>,
}

impl Prefix {
    /// The prefix sums of `y` (n + 1 entries each, starting at 0).
    pub fn new(y: &[f64]) -> Self {
        let mut s1 = Vec::with_capacity(y.len() + 1);
        let mut s2 = Vec::with_capacity(y.len() + 1);
        let (mut a, mut b) = (0.0, 0.0);
        s1.push(0.0);
        s2.push(0.0);
        for &v in y {
            a += v;
            b += v * v;
            s1.push(a);
            s2.push(b);
        }
        Prefix { s1, s2 }
    }
}

/// The optimum a solver found, and how much work its pruning left.
pub struct Result {
    /// First index (0-based) of each new segment.
    pub changepoints: Vec<usize>,
    /// Optimal penalised cost.
    pub cost: f64,
    /// Candidates kept, summed over t (pruning work).
    pub kept: u64,
}

fn beta(pen: Penalty, n: usize) -> f64 {
    let ln = crate::ln(n.max(2) as f64);
    match pen {
        Penalty::Mbic => 3.0 * ln,
        Penalty::Bic => 2.0 * ln,
    }
}

#[inline(always)]
fn seg(pen: Penalty, len: usize) -> f64 {
    match pen {
        Penalty::Mbic => crate::ln(len as f64),
        Penalty::Bic => 0.0,
    }
}

/// `seg(pen, k)` for k = 0..=n.
fn seg_table(pen: Penalty, n: usize) -> Vec<f64> {
    (0..=n).map(|k| seg(pen, k)).collect()
}

/// The instruction set can run here, and the candidates of a series of `n` points fit the lanes (below 2^31).
fn check(isa: Isa, n: usize) -> std::result::Result<(), Error> {
    if !isa.is_available() {
        return Err(Error::Unavailable(isa));
    }
    if n > i32::MAX as usize {
        return Err(Error::TooMany(n));
    }
    Ok(())
}

const BEST: &str = "the best instruction set is available";

fn backtrack(last: &[usize], n: usize) -> Vec<usize> {
    let mut cps = Vec::new();
    let mut t = n;
    while t > 0 {
        let s = last[t];
        if s > 0 {
            cps.push(s);
        }
        t = s;
    }
    cps.reverse();
    cps
}

/// Optimal partitioning: every candidate at every step.
///
/// # Panics
/// If `y` has more than `i32::MAX` points.
pub fn op(y: &[f64], pen: Penalty, minseg: usize) -> Result {
    op_isa(y, pen, minseg, Isa::detect_best()).expect(BEST)
}

/// [`op`] on the instruction set `isa`.
pub fn op_isa(
    y: &[f64],
    pen: Penalty,
    minseg: usize,
    isa: Isa,
) -> std::result::Result<Result, Error> {
    check(isa, y.len())?;
    let n = y.len();
    let p = Prefix::new(y);
    let b = beta(pen, n);
    let seg = seg_table(pen, n);
    let mut f = vec![f64::INFINITY; n + 1];
    let mut last = vec![0usize; n + 1];
    f[0] = -b;
    let mut cand = Cands::default();
    let mut kept = 0u64;
    for t in minseg..=n {
        // the candidates are s = 0 and minseg..=t - minseg: t - minseg joins now
        let s = t - minseg;
        if s == 0 || s >= minseg {
            cand.push(s, f[s], &p);
        }
        let m = cand.len();
        kept += m as u64;
        let (best, arg) = lanes::best(isa, &cand, m, &At::new(&p, t), b, &seg);
        f[t] = best;
        last[t] = arg as usize;
        if minseg == 0 {
            cand.refresh(t, best);
        }
    }
    Ok(Result {
        changepoints: backtrack(&last, n),
        cost: f[n],
        kept,
    })
}

/// PELT: drop s when F(s) + C(s, t) + K > F(t); K = 0 for BIC, −ln n for MBIC (the length terms break additivity by at
/// most ln n).
///
/// # Panics
/// If `y` has more than `i32::MAX` points.
pub fn pelt(y: &[f64], pen: Penalty, minseg: usize) -> Result {
    pelt_isa(y, pen, minseg, Isa::detect_best()).expect(BEST)
}

/// [`pelt`] on the instruction set `isa`.
pub fn pelt_isa(
    y: &[f64],
    pen: Penalty,
    minseg: usize,
    isa: Isa,
) -> std::result::Result<Result, Error> {
    check(isa, y.len())?;
    let n = y.len();
    let p = Prefix::new(y);
    let b = beta(pen, n);
    let k = match pen {
        Penalty::Mbic => -crate::ln(n.max(2) as f64),
        Penalty::Bic => 0.0,
    };
    let seg = seg_table(pen, n);
    let mut f = vec![f64::INFINITY; n + 1];
    let mut last = vec![0usize; n + 1];
    f[0] = -b;
    let mut cand = Cands::default();
    cand.push(0, f[0], &p);
    let mut kept = 0u64;
    for t in minseg..=n {
        let at = At::new(&p, t);
        // the candidates in increasing s: those with t - s < minseg are the last ones, left out of the minimum
        let m = cand.upto(t - minseg);
        let (best, arg) = lanes::best(isa, &cand, m, &at, b, &seg);
        f[t] = best;
        last[t] = arg as usize;
        if minseg == 0 {
            cand.refresh(t, best);
        }
        kept += cand.len() as u64;
        lanes::keep_pelt(isa, &mut cand, m, &at, &seg, k, f[t]);
        if t + minseg <= n && t >= minseg {
            cand.push(t, f[t], &p);
        }
    }
    Ok(Result {
        changepoints: backtrack(&last, n),
        cost: f[n],
        kept,
    })
}

/// DUST, 1-D Gaussian (minimum segment length 1). Candidate s at time t: the means θ where it can still beat a new
/// segment form the interval I_s = {n_s (θ − m_s)² ≤ F(t) − F(s) − V_s}; empty → dropped (the PELT rule). Against the
/// nearest older kept candidate r, s loses wherever Σ_{r<i≤s}(y_i − θ)² < F(s) − F(r) − c (c = ln((t−r)/(t−s)) for
/// MBIC, whose length terms only move this gap against s later): an interval J; I_s ⊂ J → dropped. Against the next
/// newer candidate r, s loses wherever Σ_{s<i≤r}(y_i − θ)² > F(r) − F(s) (for MBIC the length terms favour r less and
/// less, never below this): outside an interval; I_s outside it → dropped.
///
/// # Panics
/// If `y` has more than `i32::MAX` points.
pub fn dust(y: &[f64], pen: Penalty) -> Result {
    dust_isa(y, pen, Isa::detect_best()).expect(BEST)
}

/// [`dust`] on the instruction set `isa`.
pub fn dust_isa(y: &[f64], pen: Penalty, isa: Isa) -> std::result::Result<Result, Error> {
    check(isa, y.len())?;
    let n = y.len();
    let p = Prefix::new(y);
    let b = beta(pen, n);
    let seg = seg_table(pen, n);
    let mut f = vec![f64::INFINITY; n + 1];
    let mut last = vec![0usize; n + 1];
    f[0] = -b;
    let mut cand = Cands::default();
    cand.push(0, f[0], &p);
    let mut scratch = DustScratch::default();
    let mut kept = 0u64;
    for t in 1..=n {
        let at = At::new(&p, t);
        let m = cand.len();
        let (best, arg) = lanes::best(isa, &cand, m, &at, b, &seg);
        f[t] = best;
        last[t] = arg as usize;
        kept += m as u64;
        lanes::keep_dust(isa, &mut cand, &at, f[t], pen, &mut scratch);
        cand.push(t, f[t], &p);
    }
    Ok(Result {
        changepoints: backtrack(&last, n),
        cost: f[n],
        kept,
    })
}

/// σ̂ = MAD(diff y) / (√2 · 0.6745); NaN when a difference of two consecutive values is not finite (a value that is
/// not, or two finite values near ±`f64::MAX` whose difference overflows), so that [`detect`] finds no change in such
/// a series. It never panics: the medians are taken of finite differences only.
pub fn noise_sd(y: &[f64]) -> f64 {
    if y.len() < 3 {
        return 0.0;
    }
    let mut d: Vec<f64> = y.windows(2).map(|w| w[1] - w[0]).collect();
    if d.iter().any(|v| !v.is_finite()) {
        return f64::NAN;
    }
    let med = median(&mut d);
    let mut a: Vec<f64> = d.iter().map(|v| (v - med).abs()).collect();
    median(&mut a) / (std::f64::consts::SQRT_2 * 0.674_489_750_196_081_7)
}

/// The median of values none of which is NaN (`noise_sd` passes finite differences, and their distances to a median,
/// which are finite or +∞).
fn median(v: &mut [f64]) -> f64 {
    let n = v.len();
    let k = n / 2;
    v.select_nth_unstable_by(k, |a, b| a.partial_cmp(b).unwrap());
    let hi = v[k];
    if n % 2 == 1 {
        hi
    } else {
        let lo = v[..k].iter().cloned().fold(f64::NEG_INFINITY, f64::max);
        0.5 * (lo + hi)
    }
}

/// One change of level: `at` the first index after it (for a ramp, the first index past the half-way level),
/// `from`..`to` the indices it spans (`from` = `to` = `at` for a single step).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Change {
    /// The first index after the change.
    pub at: usize,
    /// The first index the change spans.
    pub from: usize,
    /// The last index the change spans.
    pub to: usize,
}

/// A gradual change is fitted by a mean-change model as a staircase of steps in one direction. Two consecutive steps
/// are one ramp when they go the same way and the segment between them still moves that way by at least half the
/// smaller step (least-squares rise over the segment; a one-point segment counts as moving). A plateau between two
/// real steps does not move, so they stay apart.
pub fn merge_ramps(z: &[f64], cps: &[usize]) -> Vec<Change> {
    let n = z.len();
    if cps.is_empty() {
        return Vec::new();
    }
    let mut b = Vec::with_capacity(cps.len() + 2);
    b.push(0);
    b.extend_from_slice(cps);
    b.push(n);
    let mean = |a: usize, e: usize| z[a..e].iter().sum::<f64>() / (e - a) as f64;
    let m: Vec<f64> = b.windows(2).map(|w| mean(w[0], w[1])).collect();
    let rise = |a: usize, e: usize| -> Option<f64> {
        let len = e - a;
        if len < 2 {
            return None;
        }
        let xm = (len as f64 - 1.0) / 2.0;
        let ym = mean(a, e);
        let (mut sxy, mut sxx) = (0.0, 0.0);
        for (i, v) in z[a..e].iter().enumerate() {
            let dx = i as f64 - xm;
            sxy += dx * (v - ym);
            sxx += dx * dx;
        }
        Some(sxy / sxx * (len as f64 - 1.0))
    };
    let mut out = Vec::new();
    let mut j = 0;
    while j < cps.len() {
        let mut k = j; // the run of steps j..=k is one change
        while k + 1 < cps.len() {
            let (s1, s2) = (m[k + 1] - m[k], m[k + 2] - m[k + 1]);
            if s1.signum() != s2.signum() {
                break;
            }
            let moving = match rise(b[k + 1], b[k + 2]) {
                None => true,
                Some(r) => r * s1.signum() >= 0.5 * s1.abs().min(s2.abs()),
            };
            if !moving {
                break;
            }
            k += 1;
        }
        let (from, to) = (cps[j], cps[k]);
        let at = if j == k {
            from
        } else {
            let (lo, hi) = (m[j], m[k + 1]);
            let half = 0.5 * (lo + hi);
            let up = hi > lo;
            (from..=to)
                .find(|&i| if up { z[i] >= half } else { z[i] <= half })
                .unwrap_or(from)
        };
        out.push(Change { at, from, to });
        j = k + 1;
    }
    out
}

/// The detector as the Explorer runs it: centre, scale by max(σ̂, floor · range), DUST, then ramps merged.
///
/// A series has no change when it has fewer than 3 values or a value that is not finite, and also when its noise
/// estimate σ̂ is not finite ([`noise_sd`]: two consecutive values whose difference overflows), its scale is 0 or not
/// finite (a range that overflows), or a centred and scaled value is not finite (a sum that overflows): finite values
/// near ±`f64::MAX` give no change, never a panic.
///
/// # Panics
/// If `y` has more than `i32::MAX` points.
pub fn detect(y: &[f64], pen: Penalty, floor: f64) -> Vec<Change> {
    detect_isa(y, pen, floor, Isa::detect_best()).expect(BEST)
}

/// [`detect`] on the instruction set `isa`.
pub fn detect_isa(
    y: &[f64],
    pen: Penalty,
    floor: f64,
    isa: Isa,
) -> std::result::Result<Vec<Change>, Error> {
    check(isa, y.len())?;
    let n = y.len();
    if n < 3 || y.iter().any(|v| !v.is_finite()) {
        return Ok(Vec::new());
    }
    let (lo, hi) = y
        .iter()
        .fold((f64::INFINITY, f64::NEG_INFINITY), |(a, b), &v| {
            (a.min(v), b.max(v))
        });
    // a noise estimate that is not finite: no change (f64::max would drop a NaN in favour of the floor)
    let noise = noise_sd(y);
    if !noise.is_finite() {
        return Ok(Vec::new());
    }
    let sd = noise.max(floor * (hi - lo));
    // copied code; the negation also takes a NaN
    #[allow(clippy::neg_cmp_op_on_partial_ord)]
    if !(sd > 0.0) || !sd.is_finite() {
        return Ok(Vec::new());
    }
    let mean = y.iter().sum::<f64>() / n as f64;
    let z: Vec<f64> = y.iter().map(|v| (v - mean) / sd).collect();
    if z.iter().any(|v| !v.is_finite()) {
        return Ok(Vec::new());
    }
    Ok(merge_ramps(&z, &dust_isa(&z, pen, isa)?.changepoints))
}

/// The noise floor the Explorer runs with, as a fraction of the range (its `CP_FLOOR`).
pub const FLOOR: f64 = 0.1;

/// [`detect`] on every series of `ys` (`n_series × n` values, row-major). `out` and `counts` are cleared first; then
/// `counts[i]` is the number of changes of series i, and the changes are appended to `out` in series order. With
/// `n` = 0 there is no series.
///
/// # Panics
/// If `ys.len()` is not a multiple of `n`, or `n` is above `i32::MAX`.
pub fn detect_batch(
    ys: &[f64],
    n: usize,
    pen: Penalty,
    floor: f64,
    out: &mut Vec<Change>,
    counts: &mut Vec<u32>,
) {
    detect_batch_isa(ys, n, pen, floor, Isa::detect_best(), out, counts).expect(BEST)
}

/// [`detect_batch`] on the instruction set `isa`. On an error `out` and `counts` are left as they were.
///
/// # Panics
/// If `ys.len()` is not a multiple of `n`.
pub fn detect_batch_isa(
    ys: &[f64],
    n: usize,
    pen: Penalty,
    floor: f64,
    isa: Isa,
    out: &mut Vec<Change>,
    counts: &mut Vec<u32>,
) -> std::result::Result<(), Error> {
    check(isa, n)?;
    out.clear();
    counts.clear();
    if n == 0 {
        assert!(
            ys.is_empty(),
            "series of no points, but {} values",
            ys.len()
        );
        return Ok(());
    }
    assert!(
        ys.len() % n == 0,
        "{} values are not a whole number of series of {n}",
        ys.len()
    );
    for y in ys.chunks_exact(n) {
        let found = detect_isa(y, pen, floor, isa)?;
        counts.push(found.len() as u32);
        out.extend(found);
    }
    Ok(())
}
