//! AVX2 lanes: one `__m256` of 8 float32.
//!
//! All `unsafe` of the AVX2 kernels is in this file. [`Avx2`] is created only by [`Avx2::detect`], after
//! `is_x86_feature_detected!("avx2")` (run once, cached), so holding one proves the instructions exist and its
//! methods are safe. The entry points are compiled with `avx2` and not with `fma`, so no multiply-add is fused.
//!
//! `_mm256_min_ps(a, b)` is `a < b ? a : b` and `_mm256_max_ps(a, b)` is `a > b ? a : b` on every input (the
//! second operand on NaN and on two zeros), which is the definition the kernels use; `_mm256_max_pd` likewise for
//! the float64 lanes of the change-point, distance and force-layout kernels ([`Lanes4d`], one `__m256d`), whose `ord`
//! is `_mm256_cmp_pd` with `_CMP_ORD_Q` (true where neither operand is NaN). `_mm256_sqrt_pd` and `_mm256_div_pd` (the
//! force layout's repulsion) are IEEE, correctly rounded as `f64::sqrt` and `/`.
//!
//! Adapted from alignwave (https://github.com/bibymaths/alignwave), commit 6efffdedec4e36e7e1b41f4ee7a652b83284ed32,
//! crates/alignwave-core/src/dp/kernel/avx2.rs: the pattern of a zero-sized ISA token made only by detection,
//! and of a `#[target_feature]` entry calling an `#[inline(always)]` kernel. MIT licence, Copyright (c) 2026 Abhinav Mishra: atlas/LICENSES/alignwave.txt.

use std::arch::x86_64::*;
use std::sync::atomic::{AtomicU8, Ordering};

use super::{Lanes4d, Lanes8};

/// Proof that the CPU has AVX2.
#[derive(Clone, Copy)]
pub(crate) struct Avx2(());

/// 0 not yet detected, 1 absent, 2 present.
static DETECTED: AtomicU8 = AtomicU8::new(0);

impl Avx2 {
    pub(crate) fn detect() -> Option<Avx2> {
        let has = match DETECTED.load(Ordering::Relaxed) {
            0 => {
                let has = std::is_x86_feature_detected!("avx2");
                DETECTED.store(if has { 2 } else { 1 }, Ordering::Relaxed);
                has
            }
            v => v == 2,
        };
        has.then_some(Avx2(()))
    }
}

super::entry_points!(Avx2, "avx2");

// SAFETY (every method): `self` proves AVX2 (and so AVX) is available; loads and stores go through references to
// arrays of 8 elements.
impl Lanes8 for Avx2 {
    type V = __m256;

    #[inline(always)]
    fn splat(self, x: f32) -> __m256 {
        unsafe { _mm256_set1_ps(x) }
    }
    #[inline(always)]
    fn load(self, a: &[f32; 8]) -> __m256 {
        unsafe { _mm256_loadu_ps(a.as_ptr()) }
    }
    #[inline(always)]
    fn store(self, v: __m256, out: &mut [f32; 8]) {
        unsafe { _mm256_storeu_ps(out.as_mut_ptr(), v) }
    }
    #[inline(always)]
    fn add(self, a: __m256, b: __m256) -> __m256 {
        unsafe { _mm256_add_ps(a, b) }
    }
    #[inline(always)]
    fn sub(self, a: __m256, b: __m256) -> __m256 {
        unsafe { _mm256_sub_ps(a, b) }
    }
    #[inline(always)]
    fn mul(self, a: __m256, b: __m256) -> __m256 {
        unsafe { _mm256_mul_ps(a, b) }
    }
    #[inline(always)]
    fn div(self, a: __m256, b: __m256) -> __m256 {
        unsafe { _mm256_div_ps(a, b) }
    }
    #[inline(always)]
    fn sqrt(self, a: __m256) -> __m256 {
        unsafe { _mm256_sqrt_ps(a) }
    }
    #[inline(always)]
    fn floor(self, a: __m256) -> __m256 {
        unsafe { _mm256_floor_ps(a) }
    }
    #[inline(always)]
    fn min(self, a: __m256, b: __m256) -> __m256 {
        unsafe { _mm256_min_ps(a, b) }
    }
    #[inline(always)]
    fn max(self, a: __m256, b: __m256) -> __m256 {
        unsafe { _mm256_max_ps(a, b) }
    }
    #[inline(always)]
    fn gt(self, a: __m256, b: __m256) -> __m256 {
        unsafe { _mm256_cmp_ps::<_CMP_GT_OQ>(a, b) }
    }
    #[inline(always)]
    fn ge(self, a: __m256, b: __m256) -> __m256 {
        unsafe { _mm256_cmp_ps::<_CMP_GE_OQ>(a, b) }
    }
    #[inline(always)]
    fn le(self, a: __m256, b: __m256) -> __m256 {
        unsafe { _mm256_cmp_ps::<_CMP_LE_OQ>(a, b) }
    }
    #[inline(always)]
    fn is_nan(self, a: __m256) -> __m256 {
        unsafe { _mm256_cmp_ps::<_CMP_UNORD_Q>(a, a) }
    }
    #[inline(always)]
    fn and(self, a: __m256, b: __m256) -> __m256 {
        unsafe { _mm256_and_ps(a, b) }
    }
    #[inline(always)]
    fn select(self, m: __m256, a: __m256, b: __m256) -> __m256 {
        unsafe { _mm256_blendv_ps(b, a, m) }
    }
    #[inline(always)]
    fn bitmask(self, m: __m256) -> u32 {
        unsafe { _mm256_movemask_ps(m) as u32 }
    }
    #[inline(always)]
    fn trunc_index(self, a: __m256, out: &mut [i32; 8]) {
        unsafe { _mm256_storeu_si256(out.as_mut_ptr() as *mut __m256i, _mm256_cvttps_epi32(a)) }
    }
    /// The indices are computed in the vector unit (truncate, clamp to `0..=r - 2`, add the base), checked against
    /// the slice in one comparison, and each pair is one 64-bit load; `x = [a0 b0 a1 b1 | a2 b2 a3 b3]`, `y`
    /// likewise for lanes 4..8; the shuffles give `[a0 a1 a4 a5 | a2 a3 a6 a7]` and the 64-bit permute puts the
    /// lanes in order.
    #[inline(always)]
    fn gather_pairs(self, rows: &[f32], base: &[i32; 8], r: usize, i: __m256) -> (__m256, __m256) {
        assert!(r >= 2 && rows.len() <= i32::MAX as usize);
        unsafe {
            // NaN lanes truncate to i32::MIN and clamp to 0
            let ix = _mm256_min_epi32(
                _mm256_max_epi32(_mm256_cvttps_epi32(i), _mm256_setzero_si256()),
                _mm256_set1_epi32(r as i32 - 2),
            );
            let at = _mm256_add_epi32(ix, _mm256_loadu_si256(base.as_ptr() as *const __m256i));
            // every j and j + 1 inside `rows`: 0 <= j <= len - 2 (no lane wrapped)
            let lo = _mm256_cmpgt_epi32(_mm256_setzero_si256(), at);
            let hi = _mm256_cmpgt_epi32(at, _mm256_set1_epi32(rows.len() as i32 - 2));
            assert!(
                _mm256_testz_si256(_mm256_or_si256(lo, hi), _mm256_set1_epi32(-1)) == 1,
                "row index out of range"
            );
            let mut j = [0i32; 8];
            _mm256_storeu_si256(j.as_mut_ptr() as *mut __m256i, at);
            let ptr = rows.as_ptr();
            // SAFETY: checked above, rows[j..j + 2] is inside the slice; read as 8 unaligned bytes.
            let p = |q: usize| std::ptr::read_unaligned(ptr.add(j[q] as usize) as *const i64);
            let x = _mm256_castsi256_ps(_mm256_setr_epi64x(p(0), p(1), p(2), p(3)));
            let y = _mm256_castsi256_ps(_mm256_setr_epi64x(p(4), p(5), p(6), p(7)));
            let a = _mm256_shuffle_ps::<0b10_00_10_00>(x, y);
            let b = _mm256_shuffle_ps::<0b11_01_11_01>(x, y);
            (
                _mm256_castpd_ps(_mm256_permute4x64_pd::<0b11_01_10_00>(_mm256_castps_pd(a))),
                _mm256_castpd_ps(_mm256_permute4x64_pd::<0b11_01_10_00>(_mm256_castps_pd(b))),
            )
        }
    }
}

// SAFETY (every method): `self` proves AVX2 (and so AVX and SSE2) is available; loads and stores go through
// references to arrays of 4 elements.
impl Lanes4d for Avx2 {
    type V = __m256d;

    #[inline(always)]
    fn splat(self, x: f64) -> __m256d {
        unsafe { _mm256_set1_pd(x) }
    }
    #[inline(always)]
    fn load(self, a: &[f64; 4]) -> __m256d {
        unsafe { _mm256_loadu_pd(a.as_ptr()) }
    }
    #[inline(always)]
    fn store(self, v: __m256d, out: &mut [f64; 4]) {
        unsafe { _mm256_storeu_pd(out.as_mut_ptr(), v) }
    }
    /// Signed conversion, exact for values below 2^31 (they read the same as i32).
    #[inline(always)]
    fn index(self, a: &[u32; 4]) -> __m256d {
        unsafe { _mm256_cvtepi32_pd(_mm_loadu_si128(a.as_ptr() as *const __m128i)) }
    }
    #[inline(always)]
    fn add(self, a: __m256d, b: __m256d) -> __m256d {
        unsafe { _mm256_add_pd(a, b) }
    }
    #[inline(always)]
    fn sub(self, a: __m256d, b: __m256d) -> __m256d {
        unsafe { _mm256_sub_pd(a, b) }
    }
    #[inline(always)]
    fn mul(self, a: __m256d, b: __m256d) -> __m256d {
        unsafe { _mm256_mul_pd(a, b) }
    }
    #[inline(always)]
    fn div(self, a: __m256d, b: __m256d) -> __m256d {
        unsafe { _mm256_div_pd(a, b) }
    }
    #[inline(always)]
    fn sqrt(self, a: __m256d) -> __m256d {
        unsafe { _mm256_sqrt_pd(a) }
    }
    #[inline(always)]
    fn abs(self, a: __m256d) -> __m256d {
        unsafe { _mm256_andnot_pd(_mm256_set1_pd(-0.0), a) }
    }
    #[inline(always)]
    fn max(self, a: __m256d, b: __m256d) -> __m256d {
        unsafe { _mm256_max_pd(a, b) }
    }
    #[inline(always)]
    fn lt(self, a: __m256d, b: __m256d) -> __m256d {
        unsafe { _mm256_cmp_pd::<_CMP_LT_OQ>(a, b) }
    }
    #[inline(always)]
    fn gt(self, a: __m256d, b: __m256d) -> __m256d {
        unsafe { _mm256_cmp_pd::<_CMP_GT_OQ>(a, b) }
    }
    #[inline(always)]
    fn le(self, a: __m256d, b: __m256d) -> __m256d {
        unsafe { _mm256_cmp_pd::<_CMP_LE_OQ>(a, b) }
    }
    #[inline(always)]
    fn ord(self, a: __m256d, b: __m256d) -> __m256d {
        unsafe { _mm256_cmp_pd::<_CMP_ORD_Q>(a, b) }
    }
    #[inline(always)]
    fn select(self, m: __m256d, a: __m256d, b: __m256d) -> __m256d {
        unsafe { _mm256_blendv_pd(b, a, m) }
    }
    #[inline(always)]
    fn bitmask(self, m: __m256d) -> u32 {
        unsafe { _mm256_movemask_pd(m) as u32 }
    }
    #[inline(always)]
    fn eq(self, a: __m256d, b: __m256d) -> __m256d {
        unsafe { _mm256_cmp_pd::<_CMP_EQ_OQ>(a, b) }
    }
    #[inline(always)]
    fn and(self, a: __m256d, b: __m256d) -> __m256d {
        unsafe { _mm256_and_pd(a, b) }
    }
    #[inline(always)]
    fn or(self, a: __m256d, b: __m256d) -> __m256d {
        unsafe { _mm256_or_pd(a, b) }
    }
    #[inline(always)]
    fn splat_bits(self, bits: u64) -> __m256d {
        unsafe { _mm256_castsi256_pd(_mm256_set1_epi64x(bits as i64)) }
    }
    #[inline(always)]
    fn add_bits(self, a: __m256d, b: __m256d) -> __m256d {
        unsafe {
            _mm256_castsi256_pd(_mm256_add_epi64(
                _mm256_castpd_si256(a),
                _mm256_castpd_si256(b),
            ))
        }
    }
    #[inline(always)]
    fn shr52(self, a: __m256d) -> __m256d {
        unsafe { _mm256_castsi256_pd(_mm256_srli_epi64::<52>(_mm256_castpd_si256(a))) }
    }
}
