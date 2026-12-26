//! wasm32 lanes: two `v128`, for simd128 and relaxed SIMD.
//!
//! wasm has no run-time detection: this module exists only in builds with `-C target-feature=+simd128`, and
//! [`Relaxed`] only with `+relaxed-simd` as well. A module that uses these instructions does not validate on an
//! engine without them, so the tokens are always available in such a build.
//!
//! `min(a, b)` is `f32x4.pmin(b, a)` and `max(a, b)` is `f32x4.pmax(b, a)`: wasm defines `pmin(x, y) = y < x ? y :
//! x` and `pmax(x, y) = x < y ? y : x`, so these are `a < b ? a : b` and `a > b ? a : b` on every input (the IEEE
//! `f32x4.min`/`max` propagate NaN and are not used). The arithmetic and `f32x4.floor` are IEEE; NaN results have
//! an unspecified bit pattern in wasm, which the kernels overwrite with `f32::NAN`.
//!
//! [`Relaxed`] differs from [`Simd128`] in three operations, each used only where it equals the exact one:
//! `min_fast`/`max_fast` are `f32x4.relaxed_min`/`relaxed_max`, whose result is implementation-defined only when
//! an operand is NaN or the operands are zeros of different signs; the Fréchet kernel calls them only on blocks it
//! checked to be finite and bounded, where every operand is a finite distance >= +0.0 that is never -0.0.
//! `select` is `i32x4.relaxed_laneselect`, which equals `v128.bitselect` when every mask lane is all ones or all
//! zeros, as the comparison masks are. `relaxed_madd` and the other relaxed operations are never used.
//!
//! The float64 lanes of the change-point, distance, force-layout, log and σ kernels ([`Lanes4d`], two `v128` of
//! `f64x2`; `f64x2.sqrt` and `f64x2.div` are IEEE, correctly rounded; the bit operations are `v128.and`, `v128.or`,
//! `i64x2.add`, `u64x2.shr` and `u64x2.splat`, which only move bits) follow the same
//! rules: `max(a, b)` is `f64x2.pmax(b, a)`, `abs` is `f64x2.abs` (a bit operation), `ord(a, b)` is `f64x2.eq(a, a)
//! & f64x2.eq(b, b)`, and [`Relaxed`] differs from [`Simd128`] only in `select` (`i64x2.relaxed_laneselect` on
//! comparison masks). They use no `relaxed_min`/`relaxed_max` and no `relaxed_madd`: the values they compare may be
//! NaN on invalid input, and checking them would cost what the relaxed operations save; a fused multiply-add would
//! change the bits.
//!
//! Adapted from alignwave (https://github.com/bibymaths/alignwave), commit 6efffdedec4e36e7e1b41f4ee7a652b83284ed32,
//! crates/alignwave-core/src/dp/kernel/simd128.rs: the pattern of a zero-sized ISA token made only by detection,
//! and of a `#[target_feature]` entry calling an `#[inline(always)]` kernel. MIT licence, Copyright (c) 2026 Abhinav Mishra: atlas/LICENSES/alignwave.txt.

// With `+simd128` enabled crate-wide most intrinsics are safe to call and their `unsafe` blocks are redundant.
#![allow(unused_unsafe)]

use std::arch::wasm32::*;

use super::{Lanes4d, Lanes8};

/// Proof that the build targets wasm32 with simd128.
#[derive(Clone, Copy)]
pub(crate) struct Simd128(());

impl Simd128 {
    pub(crate) fn detect() -> Simd128 {
        Simd128(())
    }
}

/// Proof that the build targets wasm32 with simd128 and relaxed SIMD.
#[cfg(target_feature = "relaxed-simd")]
#[derive(Clone, Copy)]
pub(crate) struct Relaxed(());

#[cfg(target_feature = "relaxed-simd")]
impl Relaxed {
    pub(crate) fn detect() -> Relaxed {
        Relaxed(())
    }
}

/// 8 lanes as two halves.
#[derive(Clone, Copy)]
pub(crate) struct W2(v128, v128);

/// The simd128 entry points.
pub(crate) mod simd128 {
    use super::Simd128;
    crate::lanes::entry_points!(Simd128,);
}

/// The relaxed-SIMD entry points.
#[cfg(target_feature = "relaxed-simd")]
pub(crate) mod relaxed {
    use super::Relaxed;
    crate::lanes::entry_points!(Relaxed,);
}

// The common operations of both tokens.
macro_rules! common_lanes {
    () => {
        type V = W2;

        #[inline(always)]
        fn splat(self, x: f32) -> W2 {
            unsafe { W2(f32x4_splat(x), f32x4_splat(x)) }
        }
        #[inline(always)]
        fn load(self, a: &[f32; 8]) -> W2 {
            let p = a.as_ptr() as *const v128;
            unsafe { W2(v128_load(p), v128_load(p.add(1))) }
        }
        #[inline(always)]
        fn store(self, v: W2, out: &mut [f32; 8]) {
            let p = out.as_mut_ptr() as *mut v128;
            unsafe {
                v128_store(p, v.0);
                v128_store(p.add(1), v.1);
            }
        }
        #[inline(always)]
        fn add(self, a: W2, b: W2) -> W2 {
            unsafe { W2(f32x4_add(a.0, b.0), f32x4_add(a.1, b.1)) }
        }
        #[inline(always)]
        fn sub(self, a: W2, b: W2) -> W2 {
            unsafe { W2(f32x4_sub(a.0, b.0), f32x4_sub(a.1, b.1)) }
        }
        #[inline(always)]
        fn mul(self, a: W2, b: W2) -> W2 {
            unsafe { W2(f32x4_mul(a.0, b.0), f32x4_mul(a.1, b.1)) }
        }
        #[inline(always)]
        fn div(self, a: W2, b: W2) -> W2 {
            unsafe { W2(f32x4_div(a.0, b.0), f32x4_div(a.1, b.1)) }
        }
        #[inline(always)]
        fn sqrt(self, a: W2) -> W2 {
            unsafe { W2(f32x4_sqrt(a.0), f32x4_sqrt(a.1)) }
        }
        #[inline(always)]
        fn floor(self, a: W2) -> W2 {
            unsafe { W2(f32x4_floor(a.0), f32x4_floor(a.1)) }
        }
        #[inline(always)]
        fn min(self, a: W2, b: W2) -> W2 {
            unsafe { W2(f32x4_pmin(b.0, a.0), f32x4_pmin(b.1, a.1)) }
        }
        #[inline(always)]
        fn max(self, a: W2, b: W2) -> W2 {
            unsafe { W2(f32x4_pmax(b.0, a.0), f32x4_pmax(b.1, a.1)) }
        }
        #[inline(always)]
        fn gt(self, a: W2, b: W2) -> W2 {
            unsafe { W2(f32x4_gt(a.0, b.0), f32x4_gt(a.1, b.1)) }
        }
        #[inline(always)]
        fn ge(self, a: W2, b: W2) -> W2 {
            unsafe { W2(f32x4_ge(a.0, b.0), f32x4_ge(a.1, b.1)) }
        }
        #[inline(always)]
        fn le(self, a: W2, b: W2) -> W2 {
            unsafe { W2(f32x4_le(a.0, b.0), f32x4_le(a.1, b.1)) }
        }
        #[inline(always)]
        fn is_nan(self, a: W2) -> W2 {
            unsafe { W2(f32x4_ne(a.0, a.0), f32x4_ne(a.1, a.1)) }
        }
        #[inline(always)]
        fn and(self, a: W2, b: W2) -> W2 {
            unsafe { W2(v128_and(a.0, b.0), v128_and(a.1, b.1)) }
        }
        #[inline(always)]
        fn bitmask(self, m: W2) -> u32 {
            unsafe { i32x4_bitmask(m.0) as u32 | ((i32x4_bitmask(m.1) as u32) << 4) }
        }
        /// Each pair is one 64-bit lane load; two pairs make `[a0 b0 a1 b1]`, and the shuffles take the even and
        /// the odd lanes.
        #[inline(always)]
        fn load_pairs(self, rows: &[f32], at: &[usize; 8]) -> (W2, W2) {
            let p = |q: usize| super::pair(rows, at[q]).as_ptr() as *const u64;
            // SAFETY: `pair` checks the bounds and points to 8 bytes; wasm loads need no alignment.
            unsafe {
                let two = |a: usize, b: usize| v128_load64_lane::<1>(v128_load64_zero(p(a)), p(b));
                let (x0, x1, y0, y1) = (two(0, 1), two(2, 3), two(4, 5), two(6, 7));
                (
                    W2(
                        i32x4_shuffle::<0, 2, 4, 6>(x0, x1),
                        i32x4_shuffle::<0, 2, 4, 6>(y0, y1),
                    ),
                    W2(
                        i32x4_shuffle::<1, 3, 5, 7>(x0, x1),
                        i32x4_shuffle::<1, 3, 5, 7>(y0, y1),
                    ),
                )
            }
        }
        #[inline(always)]
        fn trunc_index(self, a: W2, out: &mut [i32; 8]) {
            let p = out.as_mut_ptr() as *mut v128;
            unsafe {
                v128_store(p, i32x4_trunc_sat_f32x4(a.0));
                v128_store(p.add(1), i32x4_trunc_sat_f32x4(a.1));
            }
        }
    };
}

// SAFETY (every method): simd128 is enabled for the whole build; loads and stores go through references to arrays
// of 8 four-byte elements (wasm loads and stores need no alignment).
impl Lanes8 for Simd128 {
    common_lanes!();

    #[inline(always)]
    fn select(self, m: W2, a: W2, b: W2) -> W2 {
        unsafe { W2(v128_bitselect(a.0, b.0, m.0), v128_bitselect(a.1, b.1, m.1)) }
    }
}

// SAFETY: as for `Simd128`, with relaxed SIMD enabled for the whole build as well.
#[cfg(target_feature = "relaxed-simd")]
impl Lanes8 for Relaxed {
    common_lanes!();

    const FAST_MINMAX: bool = true;

    #[inline(always)]
    fn min_fast(self, a: W2, b: W2) -> W2 {
        unsafe { W2(f32x4_relaxed_min(a.0, b.0), f32x4_relaxed_min(a.1, b.1)) }
    }
    #[inline(always)]
    fn max_fast(self, a: W2, b: W2) -> W2 {
        unsafe { W2(f32x4_relaxed_max(a.0, b.0), f32x4_relaxed_max(a.1, b.1)) }
    }
    #[inline(always)]
    fn select(self, m: W2, a: W2, b: W2) -> W2 {
        unsafe {
            W2(
                i32x4_relaxed_laneselect(a.0, b.0, m.0),
                i32x4_relaxed_laneselect(a.1, b.1, m.1),
            )
        }
    }
}

/// 4 float64 lanes as two halves.
#[derive(Clone, Copy)]
pub(crate) struct D2(v128, v128);

// The common float64 operations of both tokens.
macro_rules! common_f64_lanes {
    () => {
        type V = D2;

        #[inline(always)]
        fn splat(self, x: f64) -> D2 {
            unsafe { D2(f64x2_splat(x), f64x2_splat(x)) }
        }
        #[inline(always)]
        fn load(self, a: &[f64; 4]) -> D2 {
            let p = a.as_ptr() as *const v128;
            unsafe { D2(v128_load(p), v128_load(p.add(1))) }
        }
        #[inline(always)]
        fn store(self, v: D2, out: &mut [f64; 4]) {
            let p = out.as_mut_ptr() as *mut v128;
            unsafe {
                v128_store(p, v.0);
                v128_store(p.add(1), v.1);
            }
        }
        /// Unsigned conversion of the low two u32 of each half, exact.
        #[inline(always)]
        fn index(self, a: &[u32; 4]) -> D2 {
            unsafe {
                let x = v128_load(a.as_ptr() as *const v128);
                D2(
                    f64x2_convert_low_u32x4(x),
                    f64x2_convert_low_u32x4(i32x4_shuffle::<2, 3, 2, 3>(x, x)),
                )
            }
        }
        #[inline(always)]
        fn add(self, a: D2, b: D2) -> D2 {
            unsafe { D2(f64x2_add(a.0, b.0), f64x2_add(a.1, b.1)) }
        }
        #[inline(always)]
        fn sub(self, a: D2, b: D2) -> D2 {
            unsafe { D2(f64x2_sub(a.0, b.0), f64x2_sub(a.1, b.1)) }
        }
        #[inline(always)]
        fn mul(self, a: D2, b: D2) -> D2 {
            unsafe { D2(f64x2_mul(a.0, b.0), f64x2_mul(a.1, b.1)) }
        }
        #[inline(always)]
        fn div(self, a: D2, b: D2) -> D2 {
            unsafe { D2(f64x2_div(a.0, b.0), f64x2_div(a.1, b.1)) }
        }
        #[inline(always)]
        fn sqrt(self, a: D2) -> D2 {
            unsafe { D2(f64x2_sqrt(a.0), f64x2_sqrt(a.1)) }
        }
        #[inline(always)]
        fn abs(self, a: D2) -> D2 {
            unsafe { D2(f64x2_abs(a.0), f64x2_abs(a.1)) }
        }
        #[inline(always)]
        fn max(self, a: D2, b: D2) -> D2 {
            unsafe { D2(f64x2_pmax(b.0, a.0), f64x2_pmax(b.1, a.1)) }
        }
        #[inline(always)]
        fn lt(self, a: D2, b: D2) -> D2 {
            unsafe { D2(f64x2_lt(a.0, b.0), f64x2_lt(a.1, b.1)) }
        }
        #[inline(always)]
        fn gt(self, a: D2, b: D2) -> D2 {
            unsafe { D2(f64x2_gt(a.0, b.0), f64x2_gt(a.1, b.1)) }
        }
        #[inline(always)]
        fn le(self, a: D2, b: D2) -> D2 {
            unsafe { D2(f64x2_le(a.0, b.0), f64x2_le(a.1, b.1)) }
        }
        #[inline(always)]
        fn ord(self, a: D2, b: D2) -> D2 {
            unsafe {
                D2(
                    v128_and(f64x2_eq(a.0, a.0), f64x2_eq(b.0, b.0)),
                    v128_and(f64x2_eq(a.1, a.1), f64x2_eq(b.1, b.1)),
                )
            }
        }
        #[inline(always)]
        fn bitmask(self, m: D2) -> u32 {
            unsafe { i64x2_bitmask(m.0) as u32 | ((i64x2_bitmask(m.1) as u32) << 2) }
        }
        #[inline(always)]
        fn eq(self, a: D2, b: D2) -> D2 {
            unsafe { D2(f64x2_eq(a.0, b.0), f64x2_eq(a.1, b.1)) }
        }
        #[inline(always)]
        fn and(self, a: D2, b: D2) -> D2 {
            unsafe { D2(v128_and(a.0, b.0), v128_and(a.1, b.1)) }
        }
        #[inline(always)]
        fn or(self, a: D2, b: D2) -> D2 {
            unsafe { D2(v128_or(a.0, b.0), v128_or(a.1, b.1)) }
        }
        #[inline(always)]
        fn splat_bits(self, bits: u64) -> D2 {
            unsafe { D2(u64x2_splat(bits), u64x2_splat(bits)) }
        }
        #[inline(always)]
        fn add_bits(self, a: D2, b: D2) -> D2 {
            unsafe { D2(i64x2_add(a.0, b.0), i64x2_add(a.1, b.1)) }
        }
        #[inline(always)]
        fn shr52(self, a: D2) -> D2 {
            unsafe { D2(u64x2_shr(a.0, 52), u64x2_shr(a.1, 52)) }
        }
    };
}

// SAFETY (every method): simd128 is enabled for the whole build; loads and stores go through references to arrays
// of 4 eight-byte (or four-byte, in `index`) elements (wasm loads and stores need no alignment).
impl Lanes4d for Simd128 {
    common_f64_lanes!();

    #[inline(always)]
    fn select(self, m: D2, a: D2, b: D2) -> D2 {
        unsafe { D2(v128_bitselect(a.0, b.0, m.0), v128_bitselect(a.1, b.1, m.1)) }
    }
}

// SAFETY: as for `Simd128`, with relaxed SIMD enabled for the whole build as well.
#[cfg(target_feature = "relaxed-simd")]
impl Lanes4d for Relaxed {
    common_f64_lanes!();

    #[inline(always)]
    fn select(self, m: D2, a: D2, b: D2) -> D2 {
        unsafe {
            D2(
                i64x2_relaxed_laneselect(a.0, b.0, m.0),
                i64x2_relaxed_laneselect(a.1, b.1, m.1),
            )
        }
    }
}
