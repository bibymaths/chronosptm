//! NEON lanes: two `float32x4_t`.
//!
//! All `unsafe` of the NEON kernels is in this file. [`Neon`] is created only by [`Neon::detect`], after
//! `is_aarch64_feature_detected!("neon")` (run once, cached), so holding one proves the instructions exist.
//!
//! NEON's `vminq_f32`/`vmaxq_f32` propagate NaN and order -0.0 below +0.0, unlike the kernels' definition, so
//! `min`/`max` are a comparison and a bit select: `vbslq_f32(vcltq_f32(a, b), a, b)` is `a < b ? a : b` on every
//! input. `vrndmq_f32` is IEEE floor, `vcvtq_s32_f32` truncates. The float64 lanes of the change-point, distance and
//! force-layout kernels ([`Lanes4d`], two `float64x2_t`) define `max` the same way; `vabsq_f64` clears the sign bit,
//! as `f64::abs`, and `ord(a, b)` is `vceqq_f64(a, a) & vceqq_f64(b, b)` (an ordered compare is false only on NaN).
//! `vsqrtq_f64` and `vdivq_f64` (the force layout's repulsion) are IEEE, correctly rounded as `f64::sqrt` and `/`.
//!
//! Adapted from alignwave (https://github.com/bibymaths/alignwave), commit 6efffdedec4e36e7e1b41f4ee7a652b83284ed32,
//! crates/alignwave-core/src/dp/kernel/neon.rs: the pattern of a zero-sized ISA token made only by detection,
//! and of a `#[target_feature]` entry calling an `#[inline(always)]` kernel. MIT licence, Copyright (c) 2026 Abhinav Mishra: atlas/LICENSES/alignwave.txt.

// NEON is a baseline feature of aarch64: with recent compilers some intrinsics are safe to call and their
// `unsafe` blocks are redundant.
#![allow(unused_unsafe)]

use std::arch::aarch64::*;
use std::sync::atomic::{AtomicU8, Ordering};

use super::{Lanes4d, Lanes8};

/// Proof that the CPU has NEON.
#[derive(Clone, Copy)]
pub(crate) struct Neon(());

/// 0 not yet detected, 1 absent, 2 present.
static DETECTED: AtomicU8 = AtomicU8::new(0);

impl Neon {
    pub(crate) fn detect() -> Option<Neon> {
        let has = match DETECTED.load(Ordering::Relaxed) {
            0 => {
                let has = std::arch::is_aarch64_feature_detected!("neon");
                DETECTED.store(if has { 2 } else { 1 }, Ordering::Relaxed);
                has
            }
            v => v == 2,
        };
        has.then_some(Neon(()))
    }
}

super::entry_points!(Neon, "neon");

/// 8 lanes as two halves.
#[derive(Clone, Copy)]
pub(crate) struct F2(float32x4_t, float32x4_t);

#[inline(always)]
fn u(a: float32x4_t) -> uint32x4_t {
    unsafe { vreinterpretq_u32_f32(a) }
}

#[inline(always)]
fn f(a: uint32x4_t) -> float32x4_t {
    unsafe { vreinterpretq_f32_u32(a) }
}

// SAFETY (every method): `self` proves NEON is available; loads and stores go through references to arrays of 8
// elements, 4 at offset 0 and 4 at offset 4.
impl Lanes8 for Neon {
    type V = F2;

    #[inline(always)]
    fn splat(self, x: f32) -> F2 {
        unsafe { F2(vdupq_n_f32(x), vdupq_n_f32(x)) }
    }
    #[inline(always)]
    fn load(self, a: &[f32; 8]) -> F2 {
        unsafe { F2(vld1q_f32(a.as_ptr()), vld1q_f32(a.as_ptr().add(4))) }
    }
    #[inline(always)]
    fn store(self, v: F2, out: &mut [f32; 8]) {
        unsafe {
            vst1q_f32(out.as_mut_ptr(), v.0);
            vst1q_f32(out.as_mut_ptr().add(4), v.1);
        }
    }
    #[inline(always)]
    fn add(self, a: F2, b: F2) -> F2 {
        unsafe { F2(vaddq_f32(a.0, b.0), vaddq_f32(a.1, b.1)) }
    }
    #[inline(always)]
    fn sub(self, a: F2, b: F2) -> F2 {
        unsafe { F2(vsubq_f32(a.0, b.0), vsubq_f32(a.1, b.1)) }
    }
    #[inline(always)]
    fn mul(self, a: F2, b: F2) -> F2 {
        unsafe { F2(vmulq_f32(a.0, b.0), vmulq_f32(a.1, b.1)) }
    }
    #[inline(always)]
    fn div(self, a: F2, b: F2) -> F2 {
        unsafe { F2(vdivq_f32(a.0, b.0), vdivq_f32(a.1, b.1)) }
    }
    #[inline(always)]
    fn sqrt(self, a: F2) -> F2 {
        unsafe { F2(vsqrtq_f32(a.0), vsqrtq_f32(a.1)) }
    }
    #[inline(always)]
    fn floor(self, a: F2) -> F2 {
        unsafe { F2(vrndmq_f32(a.0), vrndmq_f32(a.1)) }
    }
    #[inline(always)]
    fn min(self, a: F2, b: F2) -> F2 {
        unsafe {
            F2(
                vbslq_f32(vcltq_f32(a.0, b.0), a.0, b.0),
                vbslq_f32(vcltq_f32(a.1, b.1), a.1, b.1),
            )
        }
    }
    #[inline(always)]
    fn max(self, a: F2, b: F2) -> F2 {
        unsafe {
            F2(
                vbslq_f32(vcgtq_f32(a.0, b.0), a.0, b.0),
                vbslq_f32(vcgtq_f32(a.1, b.1), a.1, b.1),
            )
        }
    }
    #[inline(always)]
    fn gt(self, a: F2, b: F2) -> F2 {
        unsafe { F2(f(vcgtq_f32(a.0, b.0)), f(vcgtq_f32(a.1, b.1))) }
    }
    #[inline(always)]
    fn ge(self, a: F2, b: F2) -> F2 {
        unsafe { F2(f(vcgeq_f32(a.0, b.0)), f(vcgeq_f32(a.1, b.1))) }
    }
    #[inline(always)]
    fn le(self, a: F2, b: F2) -> F2 {
        unsafe { F2(f(vcleq_f32(a.0, b.0)), f(vcleq_f32(a.1, b.1))) }
    }
    #[inline(always)]
    fn is_nan(self, a: F2) -> F2 {
        unsafe {
            F2(
                f(vmvnq_u32(vceqq_f32(a.0, a.0))),
                f(vmvnq_u32(vceqq_f32(a.1, a.1))),
            )
        }
    }
    #[inline(always)]
    fn and(self, a: F2, b: F2) -> F2 {
        unsafe { F2(f(vandq_u32(u(a.0), u(b.0))), f(vandq_u32(u(a.1), u(b.1)))) }
    }
    #[inline(always)]
    fn select(self, m: F2, a: F2, b: F2) -> F2 {
        unsafe { F2(vbslq_f32(u(m.0), a.0, b.0), vbslq_f32(u(m.1), a.1, b.1)) }
    }
    #[inline(always)]
    fn bitmask(self, m: F2) -> u32 {
        const W: [u32; 4] = [1, 2, 4, 8];
        unsafe {
            let w = vld1q_u32(W.as_ptr());
            vaddvq_u32(vandq_u32(u(m.0), w)) | (vaddvq_u32(vandq_u32(u(m.1), w)) << 4)
        }
    }
    /// Each pair is one 64-bit load; two pairs make `[a0 b0 a1 b1]`, and `vuzp1q`/`vuzp2q` take the even and the
    /// odd lanes.
    #[inline(always)]
    fn load_pairs(self, rows: &[f32], at: &[usize; 8]) -> (F2, F2) {
        // SAFETY: `pair` checks the bounds and points to two f32.
        let p = |q: usize| unsafe { vld1_f32(super::pair(rows, at[q]).as_ptr()) };
        unsafe {
            let (x0, x1) = (vcombine_f32(p(0), p(1)), vcombine_f32(p(2), p(3)));
            let (y0, y1) = (vcombine_f32(p(4), p(5)), vcombine_f32(p(6), p(7)));
            (
                F2(vuzp1q_f32(x0, x1), vuzp1q_f32(y0, y1)),
                F2(vuzp2q_f32(x0, x1), vuzp2q_f32(y0, y1)),
            )
        }
    }
    #[inline(always)]
    fn trunc_index(self, a: F2, out: &mut [i32; 8]) {
        unsafe {
            vst1q_s32(out.as_mut_ptr(), vcvtq_s32_f32(a.0));
            vst1q_s32(out.as_mut_ptr().add(4), vcvtq_s32_f32(a.1));
        }
    }
}

/// 4 float64 lanes as two halves.
#[derive(Clone, Copy)]
pub(crate) struct D2(float64x2_t, float64x2_t);

#[inline(always)]
fn u64s(a: float64x2_t) -> uint64x2_t {
    unsafe { vreinterpretq_u64_f64(a) }
}

#[inline(always)]
fn f64s(a: uint64x2_t) -> float64x2_t {
    unsafe { vreinterpretq_f64_u64(a) }
}

// SAFETY (every method): `self` proves NEON is available; loads and stores go through references to arrays of 4
// elements, 2 at offset 0 and 2 at offset 2.
impl Lanes4d for Neon {
    type V = D2;

    #[inline(always)]
    fn splat(self, x: f64) -> D2 {
        unsafe { D2(vdupq_n_f64(x), vdupq_n_f64(x)) }
    }
    #[inline(always)]
    fn load(self, a: &[f64; 4]) -> D2 {
        unsafe { D2(vld1q_f64(a.as_ptr()), vld1q_f64(a.as_ptr().add(2))) }
    }
    #[inline(always)]
    fn store(self, v: D2, out: &mut [f64; 4]) {
        unsafe {
            vst1q_f64(out.as_mut_ptr(), v.0);
            vst1q_f64(out.as_mut_ptr().add(2), v.1);
        }
    }
    /// Widened to u64 and converted, exact.
    #[inline(always)]
    fn index(self, a: &[u32; 4]) -> D2 {
        unsafe {
            let x = vld1q_u32(a.as_ptr());
            D2(
                vcvtq_f64_u64(vmovl_u32(vget_low_u32(x))),
                vcvtq_f64_u64(vmovl_high_u32(x)),
            )
        }
    }
    #[inline(always)]
    fn add(self, a: D2, b: D2) -> D2 {
        unsafe { D2(vaddq_f64(a.0, b.0), vaddq_f64(a.1, b.1)) }
    }
    #[inline(always)]
    fn sub(self, a: D2, b: D2) -> D2 {
        unsafe { D2(vsubq_f64(a.0, b.0), vsubq_f64(a.1, b.1)) }
    }
    #[inline(always)]
    fn mul(self, a: D2, b: D2) -> D2 {
        unsafe { D2(vmulq_f64(a.0, b.0), vmulq_f64(a.1, b.1)) }
    }
    #[inline(always)]
    fn div(self, a: D2, b: D2) -> D2 {
        unsafe { D2(vdivq_f64(a.0, b.0), vdivq_f64(a.1, b.1)) }
    }
    #[inline(always)]
    fn sqrt(self, a: D2) -> D2 {
        unsafe { D2(vsqrtq_f64(a.0), vsqrtq_f64(a.1)) }
    }
    #[inline(always)]
    fn abs(self, a: D2) -> D2 {
        unsafe { D2(vabsq_f64(a.0), vabsq_f64(a.1)) }
    }
    #[inline(always)]
    fn max(self, a: D2, b: D2) -> D2 {
        unsafe {
            D2(
                vbslq_f64(vcgtq_f64(a.0, b.0), a.0, b.0),
                vbslq_f64(vcgtq_f64(a.1, b.1), a.1, b.1),
            )
        }
    }
    #[inline(always)]
    fn lt(self, a: D2, b: D2) -> D2 {
        unsafe { D2(f64s(vcltq_f64(a.0, b.0)), f64s(vcltq_f64(a.1, b.1))) }
    }
    #[inline(always)]
    fn gt(self, a: D2, b: D2) -> D2 {
        unsafe { D2(f64s(vcgtq_f64(a.0, b.0)), f64s(vcgtq_f64(a.1, b.1))) }
    }
    #[inline(always)]
    fn le(self, a: D2, b: D2) -> D2 {
        unsafe { D2(f64s(vcleq_f64(a.0, b.0)), f64s(vcleq_f64(a.1, b.1))) }
    }
    /// `a == a` (false only on NaN) and `b == b`.
    #[inline(always)]
    fn ord(self, a: D2, b: D2) -> D2 {
        unsafe {
            D2(
                f64s(vandq_u64(vceqq_f64(a.0, a.0), vceqq_f64(b.0, b.0))),
                f64s(vandq_u64(vceqq_f64(a.1, a.1), vceqq_f64(b.1, b.1))),
            )
        }
    }
    #[inline(always)]
    fn select(self, m: D2, a: D2, b: D2) -> D2 {
        unsafe {
            D2(
                vbslq_f64(u64s(m.0), a.0, b.0),
                vbslq_f64(u64s(m.1), a.1, b.1),
            )
        }
    }
    #[inline(always)]
    fn bitmask(self, m: D2) -> u32 {
        unsafe {
            let (a, b) = (u64s(m.0), u64s(m.1));
            ((vgetq_lane_u64::<0>(a) & 1)
                | (vgetq_lane_u64::<1>(a) & 1) << 1
                | (vgetq_lane_u64::<0>(b) & 1) << 2
                | (vgetq_lane_u64::<1>(b) & 1) << 3) as u32
        }
    }
    #[inline(always)]
    fn eq(self, a: D2, b: D2) -> D2 {
        unsafe { D2(f64s(vceqq_f64(a.0, b.0)), f64s(vceqq_f64(a.1, b.1))) }
    }
    #[inline(always)]
    fn and(self, a: D2, b: D2) -> D2 {
        unsafe {
            D2(
                f64s(vandq_u64(u64s(a.0), u64s(b.0))),
                f64s(vandq_u64(u64s(a.1), u64s(b.1))),
            )
        }
    }
    #[inline(always)]
    fn or(self, a: D2, b: D2) -> D2 {
        unsafe {
            D2(
                f64s(vorrq_u64(u64s(a.0), u64s(b.0))),
                f64s(vorrq_u64(u64s(a.1), u64s(b.1))),
            )
        }
    }
    #[inline(always)]
    fn splat_bits(self, bits: u64) -> D2 {
        unsafe { D2(f64s(vdupq_n_u64(bits)), f64s(vdupq_n_u64(bits))) }
    }
    #[inline(always)]
    fn add_bits(self, a: D2, b: D2) -> D2 {
        unsafe {
            D2(
                f64s(vaddq_u64(u64s(a.0), u64s(b.0))),
                f64s(vaddq_u64(u64s(a.1), u64s(b.1))),
            )
        }
    }
    #[inline(always)]
    fn shr52(self, a: D2) -> D2 {
        unsafe {
            D2(
                f64s(vshrq_n_u64::<52>(u64s(a.0))),
                f64s(vshrq_n_u64::<52>(u64s(a.1))),
            )
        }
    }
}
