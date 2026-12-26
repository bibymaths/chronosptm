// chronosptm atlas: adapted from libm 0.2.16 (rust-lang/compiler-builtins dfd2203a…, libm/src/math/log.rs: fdlibm's e_log.c by way of FreeBSD and musl); MIT, © 2018 Jorge Aparicio, and Sun Microsystems' notice below. See THIRD_PARTY.md.
/* origin: FreeBSD /usr/src/lib/msun/src/e_log.c */
/*
 * ====================================================
 * Copyright (C) 1993 by Sun Microsystems, Inc. All rights reserved.
 *
 * Developed at SunSoft, a Sun Microsystems, Inc. business.
 * Permission to use, copy, modify, and distribute this
 * software is freely granted, provided that this notice
 * is preserved.
 * ====================================================
 */
//! A portable natural log: fdlibm's `__ieee754_log` as libm 0.2.16 has it (`src/math/log.rs` of rust-lang/
//! compiler-builtins at dfd2203a4d6110820ad7bb65cafe1bf331a03a3d, musl's `log.c` before 2019, itself FreeBSD msun's
//! `e_log.c`), so that the σ kernel (`src/sigma.rs`) gives the same bits on every instruction set and in every build:
//! a platform's `ln` (glibc's, the browser's `Math.log`, wasm's libm) need not.
//!
//! libm's method, which this file keeps:
//!
//! 1. **Range reduction.** `x = 2^k · (1 + f)` with `√2/2 < 1 + f < √2`: the high word of x (subnormals scaled by 2⁵⁴
//!    first, k −54) plus `0x3ff00000 − 0x3fe6a09e` gives k as its exponent, and the low 20 bits of that high word plus
//!    `0x3fe6a09e`, with the low word unchanged, give `1 + f`.
//! 2. **Approximation.** `s = f / (2 + f)`, `z = s²`, `w = z²`; `R = t2 + t1` with `t1 = w (Lg2 + w (Lg4 + w Lg6))` and
//!    `t2 = z (Lg1 + w (Lg3 + w (Lg5 + w Lg7)))` (a Remez polynomial of degree 14 in s, error below 2⁻⁵⁸·⁴⁵);
//!    `hfsq = 0.5 · f · f`.
//! 3. **Result.** `s (hfsq + R) + k · ln2_lo − hfsq + f + k · ln2_hi`, left to right, with ln 2 split into `ln2_hi`
//!    (k · ln2_hi is exact for |k| < 2000) and `ln2_lo`. libm states its error below 1 ulp.
//!
//! The special values are libm's: `ln(±0) = −∞`, `ln(+∞) = +∞`, `ln(1) = +0`, and NaN for a NaN or a value below 0
//! (−∞ included); every NaN is written as `f64::NAN` (`0x7ff8_0000_0000_0000`), where libm returns its input NaN or
//! makes one.
//!
//! # The same bits everywhere
//!
//! [`ln`] is the definition: libm's code, IEEE float64 add, sub, mul and div in the order written, no fused
//! multiply-add (no kernel is compiled with `fma`, and Rust never contracts `a * b + c`), and u32 and i32 arithmetic
//! on the words of x. `simd::ln` computes the same on 4 float64 lanes ([`crate::lanes::Lanes4d`]) without branches:
//! every lane runs the general path, and the special values replace its result by lane selects (libm returns them
//! before the general path). Its range reduction is the same word arithmetic done on the 64-bit lanes as integers:
//! adding `0x00095f62` to the high word is adding `0x00095f62_00000000` to the word (the low word is unchanged and
//! nothing carries out of it), k + 1023 is the word shifted right by 52, and `1 + f` is the word's low 52 bits plus
//! `0x3fe6a09e_00000000`. k as a float64 is `(e − 1023) − 54` (or `− 0`) with e the shifted exponent, read exactly as
//! the float64 `2⁵² + e` minus 2⁵²: every step is exact on these small integers, so it equals `k as f64`.
//! `tests/ln.rs` checks that [`ln`] equals libm's `log` bit for bit and the platform's `ln` within 1 ulp, and that
//! every instruction set gives [`ln`]'s bits.

// fdlibm's constants, as its source writes them (more digits than a float64 holds; each is the float64 its hex says)
#![allow(clippy::excessive_precision)]

use crate::{check_isa, check_len, Isa, Result};

/// ln 2, high part: `k · LN2_HI` is exact for |k| < 2000 (`3fe62e42 fee00000`).
const LN2_HI: f64 = 6.93147180369123816490e-01;
/// ln 2, the rest (`3dea39ef 35793c76`).
const LN2_LO: f64 = 1.90821492927058770002e-10;
/// The polynomial of `R(z)`, libm's `LG1` to `LG7` (hex: `3FE55555 55555593`, `3FD99999 9997FA04`, `3FD24924
/// 94229359`, `3FCC71C5 1D8E78AF`, `3FC74664 96CB03DE`, `3FC39A09 D078C69F`, `3FC2F112 DF3E5244`).
const LG1: f64 = 6.666666666666735130e-01;
const LG2: f64 = 3.999999999940941908e-01;
const LG3: f64 = 2.857142874366239149e-01;
const LG4: f64 = 2.222219843214978396e-01;
const LG5: f64 = 1.818357216161805012e-01;
const LG6: f64 = 1.531383769920937332e-01;
const LG7: f64 = 1.479819860511658591e-01;
/// 2⁵⁴, which scales a subnormal to a normal number.
const X1P54: f64 = 18014398509481984.0;

/// The natural log of x: libm 0.2.16's `log`, with every NaN as `f64::NAN`. The definition of every instruction
/// set's (module documentation).
pub fn ln(mut x: f64) -> f64 {
    let mut ui = x.to_bits();
    let mut hx: u32 = (ui >> 32) as u32;
    let mut k: i32 = 0;

    if (hx < 0x00100000) || ((hx >> 31) != 0) {
        // x < 2⁻¹⁰²², or the sign is set
        if ui << 1 == 0 {
            return -1. / (x * x); // ln(±0) = −∞
        }
        if hx >> 31 != 0 {
            return f64::NAN; // ln(x < 0) and ln(NaN of the sign bit): libm's (x − x) / 0.0
        }
        // subnormal: scaled up
        k -= 54;
        x *= X1P54;
        ui = x.to_bits();
        hx = (ui >> 32) as u32;
    } else if hx >= 0x7ff00000 {
        return if x.is_nan() { f64::NAN } else { x }; // +∞, or NaN
    } else if hx == 0x3ff00000 && ui << 32 == 0 {
        return 0.;
    }

    // reduce x into [√2/2, √2)
    hx += 0x3ff00000 - 0x3fe6a09e;
    k += ((hx >> 20) as i32) - 0x3ff;
    hx = (hx & 0x000fffff) + 0x3fe6a09e;
    ui = ((hx as u64) << 32) | (ui & 0xffffffff);
    x = f64::from_bits(ui);

    let f: f64 = x - 1.0;
    let hfsq: f64 = 0.5 * f * f;
    let s: f64 = f / (2.0 + f);
    let z: f64 = s * s;
    let w: f64 = z * z;
    let t1: f64 = w * (LG2 + w * (LG4 + w * LG6));
    let t2: f64 = z * (LG1 + w * (LG3 + w * (LG5 + w * LG7)));
    let r: f64 = t2 + t1;
    let dk: f64 = k as f64;
    s * (hfsq + r) + dk * LN2_LO - hfsq + f + dk * LN2_HI
}

/// `ln((1 + s) / (1 − s))` for |s| < 2⁻³: `2s + s · R(s²)`, with the R of [`ln`] (whose s is `f / (2 + f)`, which is
/// `(x − 1) / (x + 1)` of its reduced x). The σ kernel's log of a ratio near 1 (`src/sigma.rs`): from
/// `s = (a − b) / (a + b)` it does not round the ratio `a / b` first.
#[inline(always)]
pub(crate) fn ln_ratio(s: f64) -> f64 {
    let z: f64 = s * s;
    let w: f64 = z * z;
    let t1: f64 = w * (LG2 + w * (LG4 + w * LG6));
    let t2: f64 = z * (LG1 + w * (LG3 + w * (LG5 + w * LG7)));
    2.0 * s + s * (t2 + t1)
}

/// `out[i] = ln(x[i])` for every i, on the instruction set `isa`: the same bits as [`ln`] on every one. On an error
/// nothing is written.
pub fn ln_batch(x: &[f64], isa: Isa, out: &mut [f64]) -> Result<()> {
    check_len("out", x.len(), out.len())?;
    check_isa(isa)?;
    match isa {
        Isa::Scalar => {
            for (o, &v) in out.iter_mut().zip(x) {
                *o = ln(v);
            }
        }
        _ => crate::lanes::ln_batch(isa, x, out),
    }
    Ok(())
}

/// [`ln`] on 4 float64 lanes (module documentation), for the entry points of `crate::lanes`.
#[cfg(any(
    target_arch = "x86_64",
    target_arch = "aarch64",
    all(target_arch = "wasm32", target_feature = "simd128")
))]
pub(crate) mod simd {
    use super::*;
    use crate::lanes::Lanes4d;

    /// `0x3ff00000 − 0x3fe6a09e`, added to the high word.
    const SHIFT: u64 = 0x0009_5f62_0000_0000;
    /// The low 52 bits of a word: the low 20 bits of the high word and the low word.
    const MANTISSA: u64 = 0x000f_ffff_ffff_ffff;
    /// `0x3fe6a09e`, the high word of √2/2, in the high word.
    const HALF_SQRT2: u64 = 0x3fe6_a09e_0000_0000;
    /// The bits of 2⁵²: or-ed with an integer e below 2⁵², the float64 2⁵² + e.
    const TWO52_BITS: u64 = 0x4330_0000_0000_0000;
    const TWO52: f64 = 4503599627370496.0;

    /// [`ln`] of each lane.
    #[inline(always)]
    pub(crate) fn ln<L: Lanes4d>(l: L, x: L::V) -> L::V {
        let c = |v: f64| l.splat(v);
        let zero = c(0.0);
        // a subnormal (above 0, below 2⁻¹⁰²²) is scaled up first, and k starts at −54
        let sub = l.and(l.gt(x, zero), l.lt(x, c(f64::MIN_POSITIVE)));
        let xs = l.select(sub, l.mul(x, c(X1P54)), x);
        // the range reduction on the word: k + 1023 is its exponent after the shift, 1 + f its low 52 bits with the
        // high word of √2/2 added
        let v = l.add_bits(xs, l.splat_bits(SHIFT));
        let e = l.sub(l.or(l.shr52(v), l.splat_bits(TWO52_BITS)), c(TWO52));
        let dk = l.sub(l.sub(e, c(1023.0)), l.select(sub, c(54.0), zero));
        let m = l.add_bits(l.and(v, l.splat_bits(MANTISSA)), l.splat_bits(HALF_SQRT2));

        let f = l.sub(m, c(1.0));
        let hfsq = l.mul(l.mul(c(0.5), f), f);
        let s = l.div(f, l.add(c(2.0), f));
        let z = l.mul(s, s);
        let w = l.mul(z, z);
        let t1 = l.mul(w, l.add(c(LG2), l.mul(w, l.add(c(LG4), l.mul(w, c(LG6))))));
        let t2 = l.mul(
            z,
            l.add(
                c(LG1),
                l.mul(w, l.add(c(LG3), l.mul(w, l.add(c(LG5), l.mul(w, c(LG7)))))),
            ),
        );
        let r = l.add(t2, t1);
        // s * (hfsq + r) + dk * LN2_LO - hfsq + f + dk * LN2_HI, left to right
        let y = l.add(l.mul(s, l.add(hfsq, r)), l.mul(dk, c(LN2_LO)));
        let y = l.add(l.add(l.sub(y, hfsq), f), l.mul(dk, c(LN2_HI)));

        // the values libm returns before the general path: 1, +∞, ±0, below 0 (−∞ included), and NaN
        let y = l.select(l.eq(x, c(1.0)), zero, y);
        let y = l.select(l.eq(x, c(f64::INFINITY)), x, y);
        let y = l.select(l.eq(x, zero), c(f64::NEG_INFINITY), y);
        let y = l.select(l.lt(x, zero), c(f64::NAN), y);
        l.select(l.ord(x, x), y, c(f64::NAN))
    }

    /// [`super::ln_ratio`] of each lane.
    #[inline(always)]
    pub(crate) fn ln_ratio<L: Lanes4d>(l: L, s: L::V) -> L::V {
        let c = |v: f64| l.splat(v);
        let z = l.mul(s, s);
        let w = l.mul(z, z);
        let t1 = l.mul(w, l.add(c(LG2), l.mul(w, l.add(c(LG4), l.mul(w, c(LG6))))));
        let t2 = l.mul(
            z,
            l.add(
                c(LG1),
                l.mul(w, l.add(c(LG3), l.mul(w, l.add(c(LG5), l.mul(w, c(LG7)))))),
            ),
        );
        l.add(l.mul(c(2.0), s), l.mul(s, l.add(t2, t1)))
    }

    /// [`ln`] of every value, 4 at a time; the values after the last block of 4 by [`ln`] itself.
    #[inline(always)]
    pub(crate) fn ln_batch<L: Lanes4d>(l: L, x: &[f64], out: &mut [f64]) {
        let full = x.len() & !3;
        for (xc, oc) in x[..full]
            .chunks_exact(4)
            .zip(out[..full].chunks_exact_mut(4))
        {
            let y = ln(l, l.load(xc.try_into().expect("4 lanes")));
            l.store(y, oc.try_into().expect("4 lanes"));
        }
        for (o, &v) in out[full..].iter_mut().zip(&x[full..]) {
            *o = super::ln(v);
        }
    }
}
