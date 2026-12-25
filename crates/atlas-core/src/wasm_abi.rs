//! The C-ABI exports of the browser module (wasm32 only), documented in `WASM_ABI.md`.
//!
//! Plain functions over float32 and u32 buffers in linear memory, so the page needs no generated glue and the
//! module has no imports: allocate with `atlas_alloc_f32`/`atlas_alloc_u32`, fill the buffers from JavaScript,
//! call a kernel, read the output, free. Kernels return 0 on success or the positive code of [`crate::Error`];
//! `atlas_top_k` returns the number of neighbours found, or minus the code.
//!
//! The alloc/free exports are adapted from ptmcurve (https://github.com/bibymaths/ptmcurve), commit
//! fbd3979c074ffd6564ba7d063a6e5496ba0c0e5e, ptmcurve-wasm/src/lib.rs. BSD-3-Clause, Copyright (c) 2025, Abhinav
//! Mishra: atlas/LICENSES/ptmcurve.txt.

use crate::{Curve, CurveSet, Error, Isa, Params};
use std::sync::atomic::{AtomicU32, Ordering};

/// Version of this ABI.
const ABI: u32 = 1;
/// A pointer that is null or not 4-byte aligned for a non-empty buffer.
const BAD_POINTER: i32 = 9;
/// No ISA chosen yet: [`Isa::detect_best`].
const UNSET: u32 = u32::MAX;

static ISA: AtomicU32 = AtomicU32::new(UNSET);

fn current() -> Isa {
    Isa::from_code(ISA.load(Ordering::Relaxed)).unwrap_or_else(Isa::detect_best)
}

fn alloc<T: Copy + Default>(n: usize) -> *mut T {
    let mut v = vec![T::default(); n];
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

/// # Safety
/// `p` and `n` must come from one earlier allocation of `n` elements of `T`.
unsafe fn free<T>(p: *mut T, n: usize) {
    if !p.is_null() {
        // SAFETY: by the caller, `p` is the pointer of a forgotten `Vec` of length and capacity `n`.
        drop(unsafe { Vec::from_raw_parts(p, n, n) });
    }
}

/// `n` elements at `p`; an empty slice for `n == 0` (any pointer).
///
/// # Safety
/// For `n > 0`, `p` must point to `n` initialised elements that stay valid and unaliased by writes for `'a`.
unsafe fn slice<'a, T>(p: *const T, n: usize) -> Result<&'a [T], i32> {
    if n == 0 {
        return Ok(&[]);
    }
    if p.is_null() || (p as usize) % std::mem::align_of::<T>() != 0 {
        return Err(BAD_POINTER);
    }
    // SAFETY: by the caller.
    Ok(unsafe { std::slice::from_raw_parts(p, n) })
}

/// # Safety
/// As [`slice`], and no other live reference to the buffer.
unsafe fn slice_mut<'a, T>(p: *mut T, n: usize) -> Result<&'a mut [T], i32> {
    if n == 0 {
        return Ok(&mut []);
    }
    if p.is_null() || (p as usize) % std::mem::align_of::<T>() != 0 {
        return Err(BAD_POINTER);
    }
    // SAFETY: by the caller.
    Ok(unsafe { std::slice::from_raw_parts_mut(p, n) })
}

fn code(r: Result<(), Error>) -> i32 {
    match r {
        Ok(()) => 0,
        Err(e) => e.code(),
    }
}

/// Version of this ABI (1).
#[unsafe(no_mangle)]
pub extern "C" fn atlas_abi_version() -> u32 {
    ABI
}

/// `n` zeroed float32; free with [`atlas_free_f32`] and the same `n`.
#[unsafe(no_mangle)]
pub extern "C" fn atlas_alloc_f32(n: usize) -> *mut f32 {
    alloc::<f32>(n)
}

/// Frees a buffer of [`atlas_alloc_f32`].
///
/// # Safety
/// `p` and `n` must come from one earlier `atlas_alloc_f32(n)`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn atlas_free_f32(p: *mut f32, n: usize) {
    // SAFETY: by the caller.
    unsafe { free(p, n) }
}

/// `n` zeroed u32 (also used for i32 outputs); free with [`atlas_free_u32`] and the same `n`.
#[unsafe(no_mangle)]
pub extern "C" fn atlas_alloc_u32(n: usize) -> *mut u32 {
    alloc::<u32>(n)
}

/// Frees a buffer of [`atlas_alloc_u32`].
///
/// # Safety
/// `p` and `n` must come from one earlier `atlas_alloc_u32(n)`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn atlas_free_u32(p: *mut u32, n: usize) {
    // SAFETY: by the caller.
    unsafe { free(p, n) }
}

/// Code of the instruction set the kernels run on: 0 scalar, 3 simd128, 4 relaxed.
#[unsafe(no_mangle)]
pub extern "C" fn atlas_isa() -> u32 {
    current().code()
}

/// Runs the kernels on instruction set `code` from now on (0 forces scalar in a SIMD module). Returns 0, or 7 if
/// the code is unknown or not available in this module.
#[unsafe(no_mangle)]
pub extern "C" fn atlas_set_isa(code: u32) -> i32 {
    match Isa::from_code(code) {
        Some(isa) if isa.is_available() => {
            ISA.store(code, Ordering::Relaxed);
            0
        }
        _ => 7,
    }
}

/// Resamples one curve of `n` knots onto `r` points: `out` receives `r` float32.
///
/// # Safety
/// `times` and `values` point to `n` float32, `out` to `r` float32, all from `atlas_alloc_f32`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn atlas_resample(
    n: usize,
    times: *const f32,
    values: *const f32,
    r: usize,
    out: *mut f32,
) -> i32 {
    // SAFETY: by the caller.
    let run = || -> Result<i32, i32> {
        let (t, v, o) = unsafe { (slice(times, n)?, slice(values, n)?, slice_mut(out, r)?) };
        Ok(code(crate::resample(t, v, r, current(), o)))
    };
    run().unwrap_or_else(|e| e)
}

/// The query and the candidate set of a comparison.
///
/// # Safety
/// As [`atlas_distances`].
#[allow(clippy::too_many_arguments)]
unsafe fn set<'a>(
    r: usize,
    q_row: *const f32,
    q_t0: f32,
    q_t1: f32,
    q_noise: f32,
    n: usize,
    rows: *const f32,
    t0: *const f32,
    t1: *const f32,
    noise: *const f32,
) -> Result<(Curve<'a>, CurveSet<'a>), i32> {
    let cells = n.checked_mul(r).ok_or(Error::TooMany(n).code())?;
    // SAFETY: by the caller.
    unsafe {
        Ok((
            Curve {
                row: slice(q_row, r)?,
                t0: q_t0,
                t1: q_t1,
                noise: q_noise,
            },
            CurveSet {
                r,
                rows: slice(rows, cells)?,
                t0: slice(t0, n)?,
                t1: slice(t1, n)?,
                noise: slice(noise, n)?,
            },
        ))
    }
}

/// Distances of a query row to `n` candidate rows (`FORMAT.md`, "Distance"): `out` receives `n` float32, NaN
/// for pairs that are not comparable. The query is `q_row` (`r` values) over `q_t0..q_t1` with noise `q_noise`
/// (NaN unknown); the candidates are `rows` (`n × r`, row-major), `t0`, `t1`, `noise` (`n` each). `s` is the grid,
/// `scaled` 1 for a scaled pool (divide by the noises), 0 otherwise. `q_row` may point into `rows`.
///
/// # Safety
/// Every pointer points to a buffer of the stated length from `atlas_alloc_f32`; `out` overlaps no input.
#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn atlas_distances(
    r: usize,
    q_row: *const f32,
    q_t0: f32,
    q_t1: f32,
    q_noise: f32,
    n: usize,
    rows: *const f32,
    t0: *const f32,
    t1: *const f32,
    noise: *const f32,
    s: usize,
    min_overlap: f32,
    scaled: u32,
    out: *mut f32,
) -> i32 {
    let run = || -> Result<i32, i32> {
        // SAFETY: by the caller.
        let (q, c) = unsafe { set(r, q_row, q_t0, q_t1, q_noise, n, rows, t0, t1, noise)? };
        let o = unsafe { slice_mut(out, n)? };
        let p = Params {
            s,
            min_overlap,
            scaled: scaled == 1,
        };
        Ok(code(crate::distances(q, &c, &p, current(), o)))
    };
    run().unwrap_or_else(|e| e)
}

/// Fréchet distances with time (`FORMAT.md`, "Fréchet with time"): the arguments of [`atlas_distances`] and
/// `time_scale` (minutes, > 0) before `out`.
///
/// # Safety
/// As [`atlas_distances`].
#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn atlas_frechet(
    r: usize,
    q_row: *const f32,
    q_t0: f32,
    q_t1: f32,
    q_noise: f32,
    n: usize,
    rows: *const f32,
    t0: *const f32,
    t1: *const f32,
    noise: *const f32,
    s: usize,
    min_overlap: f32,
    scaled: u32,
    time_scale: f32,
    out: *mut f32,
) -> i32 {
    let run = || -> Result<i32, i32> {
        // SAFETY: by the caller.
        let (q, c) = unsafe { set(r, q_row, q_t0, q_t1, q_noise, n, rows, t0, t1, noise)? };
        let o = unsafe { slice_mut(out, n)? };
        let p = Params {
            s,
            min_overlap,
            scaled: scaled == 1,
        };
        Ok(code(crate::frechet_time(
            q,
            &c,
            &p,
            time_scale,
            current(),
            o,
        )))
    };
    run().unwrap_or_else(|e| e)
}

/// The `k` smallest of `n` distances, ties broken by the lower row, NaN and the `n_excluded` rows of `excluded`
/// (u32, any order) left out. `out_rows` (i32) and `out_dist` (float32) receive `k` values each, ascending, padded
/// with -1 and NaN. Returns the number found (0..=k), or minus the error code.
///
/// # Safety
/// `distances` points to `n` float32, `excluded` to `n_excluded` u32, `out_rows` to `k` 4-byte values (from
/// `atlas_alloc_u32`) and `out_dist` to `k` float32.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn atlas_top_k(
    n: usize,
    distances: *const f32,
    k: usize,
    excluded: *const u32,
    n_excluded: usize,
    out_rows: *mut i32,
    out_dist: *mut f32,
) -> i32 {
    let run = || -> Result<i32, i32> {
        // SAFETY: by the caller.
        let (d, ex) = unsafe { (slice(distances, n)?, slice(excluded, n_excluded)?) };
        let (or, od) = unsafe { (slice_mut(out_rows, k)?, slice_mut(out_dist, k)?) };
        let best = crate::top_k_excluding(d, k, ex, current()).map_err(|e| e.code())?;
        or.fill(-1);
        od.fill(f32::NAN);
        for (i, &(row, x)) in best.iter().enumerate() {
            or[i] = row as i32;
            od[i] = x;
        }
        Ok(best.len() as i32)
    };
    run().unwrap_or_else(|e| -e)
}
