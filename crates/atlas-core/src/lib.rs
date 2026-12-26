//! The similarity kernels of the ChronosPTM atlas (`atlas/FORMAT.md`, "The kernels (atlas-core), exactly").
//!
//! Four kernels, each with a safe slice API and an explicit instruction set ([`Isa`]):
//!
//! - [`resample`]: one curve onto R points over its own time range;
//! - [`distances`]: root mean square difference of a query against a set of resampled curves, on the grid of S
//!   points both share;
//! - [`frechet_time`]: discrete Fréchet distance with time on the same grid;
//! - [`top_k`] / [`top_k_excluding`]: the K smallest distances, ties broken by the lower row.
//!
//! Besides them, in float64: the change-point detector ([`changepoint`]), the distance to the measured data
//! ([`rss_batch`], `src/rss.rs`: the residual sum of squares of measured against simulated values per series, in a
//! fixed order of four accumulators), and the force layout of Zen mode ([`force_layout`], `src/force.rs`: livegraph's
//! `relayout` iterations, the repulsion summed in the same fixed order), and the entropy production rate σ of Zen
//! mode's Flow view ([`sigma_terms`] and [`sigma_total`], `src/sigma.rs`, with the portable natural log [`ln`],
//! `src/ln.rs`, a port of fdlibm's: the same bits on every instruction set and in every build).
//!
//! # Exactness
//!
//! Every instruction set gives the same bits as [`Isa::Scalar`], on every input, not only on valid curves. The
//! arithmetic is IEEE float32 add, sub, mul, div, sqrt and floor, in the order of `FORMAT.md`, with no fused
//! multiply-add (no kernel is compiled with the `fma` feature, and Rust never contracts `a * b + c`). The floating
//! point environment is left alone (no flush-to-zero). The SIMD kernels put 8 candidates in 8 lanes and never
//! reduce across lanes, so every sum runs in the same order as the scalar one.
//!
//! `min` and `max` are defined as `min(a, b) = if a < b { a } else { b }` and `max(a, b) = if a > b { a } else
//! { b }`: on NaN or on a pair of zeros they return `b`. This is x86's `minps`/`maxps`; NEON uses compare and
//! select, wasm `f32x4.pmin(b, a)`/`f32x4.pmax(b, a)`, so the result does not depend on the instruction set even
//! for NaN and signed zeros. `clamp(x, lo, hi) = min(hi, max(lo, x))`, which is Rust's `f32::clamp` (NaN and -0.0
//! pass through). The relaxed-SIMD build uses `f32x4.relaxed_min`/`relaxed_max` only in the Fréchet recurrence and
//! only for a block of candidates whose grid values were checked to be finite and at most 2^60 in magnitude: then
//! every operand is a finite, non-negative distance that is never -0.0 or NaN, where the relaxed and the exact
//! operations agree. Its `i32x4.relaxed_laneselect` only ever sees comparison masks (every lane all ones or all
//! zeros), where it equals `v128.bitselect`. It never uses `relaxed_madd`.
//!
//! The SIMD kernels gather the two row values around a computed index per lane (64-bit loads, checked against the
//! slice); a lane whose index is NaN reads any value of its row, and its result is NaN either way.
//!
//! An output that is NaN is always written as `f32::NAN` (`0x7fc0_0000`): instruction sets differ in the NaN they
//! produce, and wasm leaves it unspecified.

#![deny(unsafe_op_in_unsafe_fn)]

pub mod changepoint;
pub mod force;
mod isa;
// A build without any SIMD kernel (wasm32 without simd128, other targets) uses none of the generic kernels.
#[cfg_attr(
    not(any(
        target_arch = "x86_64",
        target_arch = "aarch64",
        all(target_arch = "wasm32", target_feature = "simd128")
    )),
    allow(dead_code, unused_imports, unused_macros, unused_variables)
)]
mod lanes;
mod ln;
mod rss;
mod scalar;
mod sigma;
#[cfg(any(target_arch = "wasm32", test))]
mod wasm_abi;

pub use force::{force_layout, ForceLink, ForceParams, ForceState, Role};
pub use isa::Isa;
pub use ln::{ln, ln_batch};
pub use rss::rss_batch;
pub use sigma::{sigma_terms, sigma_total};

/// Version of this crate (`versions."atlas-core"` in `similarity/index.json`).
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

/// Candidates per SIMD block in the distance and Fréchet kernels.
pub const LANES: usize = 8;

/// Why a kernel refused its inputs.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Error {
    /// R (`resolution`) is not a multiple of 16 of at least 16.
    Resolution(usize),
    /// S (`grid`) is not a multiple of 16 of at least 16.
    Grid(usize),
    /// Two lengths that must agree do not.
    Length {
        /// Which buffer.
        what: &'static str,
        /// The length it must have.
        expected: usize,
        /// The length it has.
        got: usize,
    },
    /// A curve to resample has fewer than two knots.
    TooFewKnots(usize),
    /// The knot times of a curve to resample are not finite and strictly increasing.
    Times,
    /// `time_scale` is not a finite number above 0.
    TimeScale(f32),
    /// The instruction set cannot run on this machine or in this build.
    Unavailable(Isa),
    /// More candidates than a `u32` can number, or more than `i32::MAX` row values in a candidate set.
    TooMany(usize),
    /// An index that points past the end of what it indexes: a node's group without an anchor, a link's node that
    /// is not there.
    Index {
        /// Which index.
        what: &'static str,
        /// The index.
        index: usize,
        /// The length it must be below.
        len: usize,
    },
    /// The absolute tolerance of the σ kernel is not a finite number of at least 0.
    Atol(f64),
}

impl Error {
    /// The return code of the wasm exports (`WASM_ABI.md`); never 0.
    pub fn code(&self) -> i32 {
        match self {
            Error::Resolution(_) => 1,
            Error::Grid(_) => 2,
            Error::Length { .. } => 3,
            Error::TooFewKnots(_) => 4,
            Error::Times => 5,
            Error::TimeScale(_) => 6,
            Error::Unavailable(_) => 7,
            Error::TooMany(_) => 8,
            Error::Index { .. } => 12,
            Error::Atol(_) => 14,
        }
    }
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Error::Resolution(r) => {
                write!(f, "resolution {r} is not a multiple of 16 of at least 16")
            }
            Error::Grid(s) => write!(f, "grid {s} is not a multiple of 16 of at least 16"),
            Error::Length {
                what,
                expected,
                got,
            } => write!(f, "{what}: length {got}, expected {expected}"),
            Error::TooFewKnots(n) => write!(f, "a curve needs at least 2 knots, this one has {n}"),
            Error::Times => write!(f, "knot times are not finite and strictly increasing"),
            Error::TimeScale(x) => write!(f, "time_scale {x} is not a finite number above 0"),
            Error::Unavailable(isa) => write!(
                f,
                "{} is not available on this machine or build",
                isa.name()
            ),
            Error::TooMany(n) => write!(f, "{n} candidates: too many rows or row values"),
            Error::Index { what, index, len } => {
                write!(f, "{what} index {index} is not below {len}")
            }
            Error::Atol(a) => write!(f, "atol {a} is not a finite number of at least 0"),
        }
    }
}

impl std::error::Error for Error {}

/// Result of the kernels.
pub type Result<T> = std::result::Result<T, Error>;

/// One resampled curve: its row of R values over `t0..=t1`, and its noise SD (NaN = unknown).
#[derive(Debug, Clone, Copy)]
pub struct Curve<'a> {
    /// R values.
    pub row: &'a [f32],
    /// First knot time (minutes).
    pub t0: f32,
    /// Last knot time (minutes).
    pub t1: f32,
    /// Noise SD on the value scale; NaN when unknown.
    pub noise: f32,
}

/// A set of resampled curves, column-wise: curve `i` is `rows[i * r..(i + 1) * r]`, `t0[i]`, `t1[i]`, `noise[i]`.
#[derive(Debug, Clone, Copy)]
pub struct CurveSet<'a> {
    /// R, the values per row (stride of `rows`).
    pub r: usize,
    /// N × R values, row-major.
    pub rows: &'a [f32],
    /// N first times.
    pub t0: &'a [f32],
    /// N last times.
    pub t1: &'a [f32],
    /// N noise SDs, NaN = unknown.
    pub noise: &'a [f32],
}

impl<'a> CurveSet<'a> {
    /// Number of curves.
    pub fn len(&self) -> usize {
        self.t0.len()
    }

    /// Whether the set has no curve.
    pub fn is_empty(&self) -> bool {
        self.t0.is_empty()
    }

    /// Curve `i` (panics if out of range).
    pub fn curve(&self, i: usize) -> Curve<'a> {
        Curve {
            row: &self.rows[i * self.r..(i + 1) * self.r],
            t0: self.t0[i],
            t1: self.t1[i],
            noise: self.noise[i],
        }
    }
}

/// Parameters of a comparison.
#[derive(Debug, Clone, Copy)]
pub struct Params {
    /// S, the points of the shared grid.
    pub s: usize,
    /// The shared range must be at least `min_overlap` times the query's range.
    pub min_overlap: f32,
    /// Scaled pool: divide by the noises (both known).
    pub scaled: bool,
}

/// Checks that R is a multiple of 16 of at least 16.
pub fn check_resolution(r: usize) -> Result<()> {
    if r >= 16 && r % 16 == 0 && r <= 1 << 20 {
        Ok(())
    } else {
        Err(Error::Resolution(r))
    }
}

/// Checks that S is a multiple of 16 of at least 16.
pub fn check_grid(s: usize) -> Result<()> {
    if s >= 16 && s % 16 == 0 && s <= 1 << 20 {
        Ok(())
    } else {
        Err(Error::Grid(s))
    }
}

fn check_len(what: &'static str, expected: usize, got: usize) -> Result<()> {
    if expected == got {
        Ok(())
    } else {
        Err(Error::Length {
            what,
            expected,
            got,
        })
    }
}

fn check_isa(isa: Isa) -> Result<()> {
    if isa.is_available() {
        Ok(())
    } else {
        Err(Error::Unavailable(isa))
    }
}

/// The grid fractions `k / (S - 1)`, `k = 0..S` (both converted to float32 first).
fn fractions(n: usize) -> Vec<f32> {
    let d = (n - 1) as f32;
    (0..n).map(|k| k as f32 / d).collect()
}

/// Resamples one curve with knots `(times[j], values[j])` onto R = `out.len()` points over its own range:
/// `FORMAT.md`, "Resample". The times must be finite and strictly increasing, with at least two knots.
pub fn resample(times: &[f32], values: &[f32], r: usize, isa: Isa, out: &mut [f32]) -> Result<()> {
    check_resolution(r)?;
    check_len("values", times.len(), values.len())?;
    check_len("out", r, out.len())?;
    if times.len() < 2 {
        return Err(Error::TooFewKnots(times.len()));
    }
    if !times.iter().all(|t| t.is_finite()) || !times.windows(2).all(|w| w[0] < w[1]) {
        return Err(Error::Times);
    }
    check_isa(isa)?;
    let f = fractions(r);
    match isa {
        Isa::Scalar => scalar::resample(times, values, &f, out),
        _ => lanes::resample(isa, times, values, &f, out),
    }
    Ok(())
}

fn check_set(query: &Curve, c: &CurveSet, p: &Params, out: &[f32]) -> Result<()> {
    check_resolution(c.r)?;
    check_grid(p.s)?;
    let n = c.t0.len();
    check_len("query row", c.r, query.row.len())?;
    check_len("t1", n, c.t1.len())?;
    check_len("noise", n, c.noise.len())?;
    check_len("out", n, out.len())?;
    let cells = n.checked_mul(c.r).ok_or(Error::TooMany(n))?;
    check_len("rows", cells, c.rows.len())?;
    // rows are indexed with i32 in the SIMD kernels
    if cells > i32::MAX as usize {
        return Err(Error::TooMany(n));
    }
    Ok(())
}

/// Distance of `query` to every curve of `candidates` (`FORMAT.md`, "Distance"), written to `out` (one per
/// candidate): the root mean square difference on the shared grid, divided by `sqrt(q.noise² + c.noise²)` when
/// `params.scaled`; NaN when the two are not comparable.
pub fn distances(
    query: Curve,
    candidates: &CurveSet,
    params: &Params,
    isa: Isa,
    out: &mut [f32],
) -> Result<()> {
    check_set(&query, candidates, params, out)?;
    check_isa(isa)?;
    let f = fractions(params.s);
    match isa {
        Isa::Scalar => scalar::distances(query, candidates, params, &f, out),
        _ => lanes::distances(isa, query, candidates, params, &f, out),
    }
    Ok(())
}

/// Discrete Fréchet distance with time of `query` to every curve of `candidates` (`FORMAT.md`, "Fréchet with
/// time"), on the shared grid, times divided by `time_scale` (minutes, no default) and values by the noises when
/// `params.scaled`; NaN when the two are not comparable.
pub fn frechet_time(
    query: Curve,
    candidates: &CurveSet,
    params: &Params,
    time_scale: f32,
    isa: Isa,
    out: &mut [f32],
) -> Result<()> {
    check_set(&query, candidates, params, out)?;
    if !(time_scale.is_finite() && time_scale > 0.0) {
        return Err(Error::TimeScale(time_scale));
    }
    check_isa(isa)?;
    let f = fractions(params.s);
    match isa {
        Isa::Scalar => scalar::frechet(query, candidates, params, &f, time_scale, out),
        _ => lanes::frechet(isa, query, candidates, params, &f, time_scale, out),
    }
    Ok(())
}

/// The `k` smallest distances as `(row, distance)`, ascending, ties broken by the lower row. NaN distances (not
/// comparable) and rows for which `excluded(row)` is true are left out; fewer than `k` come back when fewer remain.
/// `excluded` must be a pure function of the row. The SIMD kernels skip, 8 at a time, distances above the current
/// K-th best, which cannot enter the result.
pub fn top_k<F: Fn(u32) -> bool>(
    distances: &[f32],
    k: usize,
    excluded: F,
    isa: Isa,
) -> Result<Vec<(u32, f32)>> {
    if distances.len() > u32::MAX as usize {
        return Err(Error::TooMany(distances.len()));
    }
    check_isa(isa)?;
    Ok(match isa {
        Isa::Scalar => scalar::top_k(distances, k, &excluded),
        _ => lanes::top_k(isa, distances, k, &excluded),
    })
}

/// [`top_k`] leaving out the rows listed in `excluded` (any order, duplicates allowed).
pub fn top_k_excluding(
    distances: &[f32],
    k: usize,
    excluded: &[u32],
    isa: Isa,
) -> Result<Vec<(u32, f32)>> {
    let mut ex = excluded.to_vec();
    ex.sort_unstable();
    top_k(distances, k, |row| ex.binary_search(&row).is_ok(), isa)
}

/// Fréchet blocks of 8 candidates computed with fast (relaxed) min/max and with exact min/max since the start of
/// the process. Only the relaxed-SIMD kernel counts; tests use it to check that both paths ran.
#[doc(hidden)]
pub fn frechet_block_counts() -> (usize, usize) {
    lanes::block_counts()
}
