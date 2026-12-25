//! The scalar reference kernels, one candidate at a time, in the order of `FORMAT.md`. Every SIMD kernel
//! reproduces these bit for bit. Inputs are validated by the callers in `lib.rs`.

use crate::{Curve, CurveSet, Params};

/// `a < b ? a : b` (x86 `minps`): `b` on NaN or on two zeros.
#[inline(always)]
pub(crate) fn min(a: f32, b: f32) -> f32 {
    if a < b {
        a
    } else {
        b
    }
}

/// `a > b ? a : b` (x86 `maxps`): `b` on NaN or on two zeros.
#[inline(always)]
pub(crate) fn max(a: f32, b: f32) -> f32 {
    if a > b {
        a
    } else {
        b
    }
}

/// `min(hi, max(lo, x))`: Rust's `f32::clamp` for `lo <= hi` (NaN and -0.0 pass through).
#[inline(always)]
fn clamp(x: f32, lo: f32, hi: f32) -> f32 {
    min(hi, max(lo, x))
}

/// NaN written as `f32::NAN`.
#[inline(always)]
pub(crate) fn canon(x: f32) -> f32 {
    if x.is_nan() {
        f32::NAN
    } else {
        x
    }
}

/// Resample: `f` holds `i / (R - 1)` for `i = 0..R`.
pub(crate) fn resample(times: &[f32], values: &[f32], f: &[f32], out: &mut [f32]) {
    let n = times.len();
    let (t0, t1) = (times[0], times[n - 1]);
    let span = t1 - t0;
    for (o, &fi) in out.iter_mut().zip(f) {
        let g = clamp(t0 + span * fi, t0, t1);
        let j = knot(times, g);
        let w = (g - times[j]) / (times[j + 1] - times[j]);
        *o = canon(values[j] + (values[j + 1] - values[j]) * w);
    }
}

/// The largest `j <= n - 2` with `times[j] <= g`, for `g >= times[0]` (strictly increasing times).
#[inline(always)]
pub(crate) fn knot(times: &[f32], g: f32) -> usize {
    times[..times.len() - 1].partition_point(|&t| t <= g).max(1) - 1
}

/// Row value of a resampled row with first time `t0` and range `span = t1 - t0` at `t`.
#[inline(always)]
fn row_value(row: &[f32], t0: f32, span: f32, rm1: f32, rm2: f32, t: f32) -> f32 {
    let p = ((t - t0) / span) * rm1;
    let i = clamp(p.floor(), 0.0, rm2);
    let w = p - i;
    let ix = (i as usize).min(row.len() - 2);
    row[ix] + (row[ix + 1] - row[ix]) * w
}

/// The shared range: `(lo, hi - lo)` when the two are comparable.
#[inline(always)]
fn shared(q: &Curve, c: &Curve, need: f32) -> Option<(f32, f32)> {
    let lo = max(q.t0, c.t0);
    let hi = min(q.t1, c.t1);
    let span = hi - lo;
    (hi > lo && span >= need).then_some((lo, span))
}

pub(crate) fn distances(q: Curve, cs: &CurveSet, p: &Params, f: &[f32], out: &mut [f32]) {
    let r = cs.r;
    let (rm1, rm2) = ((r - 1) as f32, (r - 2) as f32);
    let qspan = q.t1 - q.t0;
    let need = p.min_overlap * qspan;
    let sf = p.s as f32;
    for (i, o) in out.iter_mut().enumerate() {
        let c = cs.curve(i);
        let Some((lo, span)) = shared(&q, &c, need) else {
            *o = f32::NAN;
            continue;
        };
        let cspan = c.t1 - c.t0;
        let mut acc = 0.0f32;
        for &fk in f {
            let t = lo + span * fk;
            let a = row_value(q.row, q.t0, qspan, rm1, rm2, t);
            let b = row_value(c.row, c.t0, cspan, rm1, rm2, t);
            let d = a - b;
            acc += d * d;
        }
        let rms = (acc / sf).sqrt();
        let dist = if p.scaled {
            rms / (q.noise * q.noise + c.noise * c.noise).sqrt()
        } else {
            rms
        };
        *o = canon(dist);
    }
}

pub(crate) fn frechet(
    q: Curve,
    cs: &CurveSet,
    p: &Params,
    f: &[f32],
    time_scale: f32,
    out: &mut [f32],
) {
    let r = cs.r;
    let s = p.s;
    let (rm1, rm2) = ((r - 1) as f32, (r - 2) as f32);
    let qspan = q.t1 - q.t0;
    let need = p.min_overlap * qspan;
    let mut tt = vec![0.0f32; s];
    let mut xx = vec![0.0f32; s];
    let mut yy = vec![0.0f32; s];
    let mut row = vec![0.0f32; s];
    for (i, o) in out.iter_mut().enumerate() {
        let c = cs.curve(i);
        let Some((lo, span)) = shared(&q, &c, need) else {
            *o = f32::NAN;
            continue;
        };
        let cspan = c.t1 - c.t0;
        let (sq, sc) = if p.scaled {
            (q.noise, c.noise)
        } else {
            (1.0, 1.0)
        };
        for k in 0..s {
            let t = lo + span * f[k];
            tt[k] = t / time_scale;
            xx[k] = row_value(q.row, q.t0, qspan, rm1, rm2, t) / sq;
            yy[k] = row_value(c.row, c.t0, cspan, rm1, rm2, t) / sc;
        }
        let d = |i: usize, j: usize| {
            let dt = tt[i] - tt[j];
            let dx = xx[i] - yy[j];
            (dt * dt + dx * dx).sqrt()
        };
        let mut v = d(0, 0);
        row[0] = v;
        for (j, rj) in row.iter_mut().enumerate().skip(1) {
            v = max(v, d(0, j));
            *rj = v;
        }
        for i in 1..s {
            let mut diag = row[0];
            let mut left = max(row[0], d(i, 0));
            row[0] = left;
            for (j, rj) in row.iter_mut().enumerate().skip(1) {
                let up = *rj;
                let v = max(min(min(up, diag), left), d(i, j));
                diag = up;
                *rj = v;
                left = v;
            }
        }
        *o = canon(row[s - 1]);
    }
}

/// Offers `(row, d)` to the sorted best list (ascending distance, then row; rows arrive in increasing order).
/// Returns the new threshold: the K-th best distance once the list is full, else +inf.
#[inline(always)]
pub(crate) fn offer<F: Fn(u32) -> bool>(
    best: &mut Vec<(u32, f32)>,
    k: usize,
    row: u32,
    d: f32,
    excluded: &F,
) -> f32 {
    // NaN never enters; once the list is full only a smaller distance does (rows arrive in increasing order).
    let room = best.len() < k || d < best[k - 1].1;
    if !d.is_nan() && room && !excluded(row) {
        let pos = best.partition_point(|&(_, x)| x <= d);
        best.insert(pos, (row, d));
        best.truncate(k);
    }
    if best.len() == k {
        best[k - 1].1
    } else {
        f32::INFINITY
    }
}

pub(crate) fn top_k<F: Fn(u32) -> bool>(d: &[f32], k: usize, excluded: &F) -> Vec<(u32, f32)> {
    let mut best = Vec::with_capacity(k + 1);
    if k == 0 {
        return best;
    }
    for (row, &x) in d.iter().enumerate() {
        offer(&mut best, k, row as u32, x, excluded);
    }
    best
}
