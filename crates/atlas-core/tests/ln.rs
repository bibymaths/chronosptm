//! The portable natural log (`atlas_core::ln`, `src/ln.rs`): a port of fdlibm's `__ieee754_log` as libm 0.2.16 has
//! it, evaluated in a fixed order without fused multiply-add, the same bits in the scalar code and on every
//! instruction set.
//!
//! - `ln_within_1_ulp_of_std`: 10⁶ values over the whole float64 range, subnormals, 1 and its neighbours, every power
//!   of 2, the edges of the range reduction, and the special values, against the platform's `f64::ln`;
//! - `ln_equals_its_origin_bit_for_bit`: against libm 0.2.16's `log`, copied below unchanged (`origin`), so the port
//!   is checked to be that function and not only close to it;
//! - `ln_bits_equal_on_every_isa`: `ln_batch` on every instruction set gives the scalar `ln`'s bits.
//!
//! The module gives every test `ln` in its name, so `cargo test -p atlas-core ln` selects them. On wasm32 the tests
//! run under wasm-bindgen-test in Node, once per build (`scripts/test-atlas-wasm.sh`).

mod ln {
    use atlas_core::{ln, ln_batch, Error, Isa};
    #[cfg(target_arch = "wasm32")]
    use wasm_bindgen_test::wasm_bindgen_test as test;

    /// libm 0.2.16 (rust-lang/compiler-builtins, path libm, commit dfd2203a4d6110820ad7bb65cafe1bf331a03a3d),
    /// `src/math/log.rs`, the function `log` and its constants, unchanged but for the `no_panic` attribute: the
    /// reference the port must equal.
    // libm's code as it is: its constants with all their digits, its `(x - x) / 0.0`
    #[allow(clippy::excessive_precision, clippy::eq_op)]
    mod origin {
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
        const LN2_HI: f64 = 6.93147180369123816490e-01; /* 3fe62e42 fee00000 */
        const LN2_LO: f64 = 1.90821492927058770002e-10; /* 3dea39ef 35793c76 */
        const LG1: f64 = 6.666666666666735130e-01; /* 3FE55555 55555593 */
        const LG2: f64 = 3.999999999940941908e-01; /* 3FD99999 9997FA04 */
        const LG3: f64 = 2.857142874366239149e-01; /* 3FD24924 94229359 */
        const LG4: f64 = 2.222219843214978396e-01; /* 3FCC71C5 1D8E78AF */
        const LG5: f64 = 1.818357216161805012e-01; /* 3FC74664 96CB03DE */
        const LG6: f64 = 1.531383769920937332e-01; /* 3FC39A09 D078C69F */
        const LG7: f64 = 1.479819860511658591e-01; /* 3FC2F112 DF3E5244 */

        /// The natural logarithm of `x` (f64).
        pub fn log(mut x: f64) -> f64 {
            let x1p54 = f64::from_bits(0x4350000000000000); // 0x1p54 === 2 ^ 54

            let mut ui = x.to_bits();
            let mut hx: u32 = (ui >> 32) as u32;
            let mut k: i32 = 0;

            if (hx < 0x00100000) || ((hx >> 31) != 0) {
                /* x < 2**-126  */
                if ui << 1 == 0 {
                    return -1. / (x * x); /* log(+-0)=-inf */
                }
                if hx >> 31 != 0 {
                    return (x - x) / 0.0; /* log(-#) = NaN */
                }
                /* subnormal number, scale x up */
                k -= 54;
                x *= x1p54;
                ui = x.to_bits();
                hx = (ui >> 32) as u32;
            } else if hx >= 0x7ff00000 {
                return x;
            } else if hx == 0x3ff00000 && ui << 32 == 0 {
                return 0.;
            }

            /* reduce x into [sqrt(2)/2, sqrt(2)] */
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
    }

    /// xorshift64*.
    struct Rng(u64);

    impl Rng {
        fn next(&mut self) -> u64 {
            let mut x = self.0;
            x ^= x >> 12;
            x ^= x << 25;
            x ^= x >> 27;
            self.0 = x;
            x.wrapping_mul(0x2545_F491_4F6C_DD1D)
        }
    }

    /// The instruction sets this test must run besides scalar: it fails rather than pass with scalar alone.
    fn simd_isas() -> Vec<Isa> {
        let isas: Vec<Isa> = Isa::available()
            .into_iter()
            .filter(|&i| i != Isa::Scalar)
            .collect();
        #[cfg(target_arch = "x86_64")]
        assert!(
            isas.contains(&Isa::Avx2),
            "x86_64 without AVX2: the AVX2 lanes are not exercised"
        );
        #[cfg(target_arch = "aarch64")]
        assert!(
            isas.contains(&Isa::Neon),
            "aarch64 without NEON: the NEON lanes are not exercised"
        );
        #[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
        assert!(
            isas.contains(&Isa::Simd128),
            "the simd128 lanes are not exercised"
        );
        #[cfg(all(target_arch = "wasm32", target_feature = "relaxed-simd"))]
        assert!(
            isas.contains(&Isa::Relaxed),
            "the relaxed-SIMD lanes are not exercised"
        );
        isas
    }

    /// The values every test runs on: 10⁶ seeded bit patterns of every sign and exponent (NaN, infinities and
    /// subnormals among them), every power of 2, 1 and its neighbours, the edges of the range reduction (√½ and √2,
    /// and a few ulps around them), the edges of the range, and the special values.
    fn values() -> Vec<f64> {
        let mut rng = Rng(0x1f2e_3d4c_5b6a_7988);
        let mut v: Vec<f64> = (0..1_000_000).map(|_| f64::from_bits(rng.next())).collect();
        // positive finite values of every exponent, uniform in the exponent: the bulk of the test
        for _ in 0..1_000_000 {
            v.push(f64::from_bits(rng.next() % 0x7ff0_0000_0000_0000));
        }
        // subnormals: every exponent of their mantissa, and the smallest
        for _ in 0..20_000 {
            v.push(f64::from_bits(rng.next() % 0x0010_0000_0000_0000));
        }
        for k in -1074..=1023 {
            v.push(2f64.powi(k));
        }
        let near = |x: f64, v: &mut Vec<f64>| {
            let b = x.to_bits();
            for d in 0..64 {
                v.push(f64::from_bits(b + d));
                v.push(f64::from_bits(b - d));
            }
        };
        for x in [
            1.0,
            std::f64::consts::FRAC_1_SQRT_2,
            std::f64::consts::SQRT_2,
            f64::from_bits(0x3fe6_a09e_0000_0000),
            f64::from_bits(0x3ff6_a09e_0000_0000),
            2.0,
            0.5,
            std::f64::consts::E,
            f64::MAX,
            f64::MIN_POSITIVE,
        ] {
            near(x, &mut v);
        }
        v.extend([
            0.0,
            -0.0,
            f64::INFINITY,
            f64::NEG_INFINITY,
            f64::NAN,
            -f64::NAN,
            f64::from_bits(0x7ff0_0000_0000_0001), // a signalling NaN
            f64::from_bits(1),                     // the smallest subnormal
            f64::from_bits(0x000f_ffff_ffff_ffff), // the largest subnormal
            -1.0,
            -f64::from_bits(1),
            -f64::MAX,
            1e-300,
            1e300,
            1e-8,
            1e-12,
        ]);
        v
    }

    /// The position of a float64 in the order of the reals (−0 and +0 both 0), for distances in ulps.
    fn ordinal(x: f64) -> i64 {
        let b = x.to_bits() as i64;
        if b < 0 {
            -(b & i64::MAX)
        } else {
            b
        }
    }

    #[test]
    fn ln_within_1_ulp_of_std() {
        let (mut checked, mut equal) = (0usize, 0usize);
        for x in values() {
            let (got, want) = (ln(x), x.ln());
            if want.is_nan() {
                assert!(got.is_nan(), "ln({x:e}) = {got:e}, std gives NaN");
                assert_eq!(
                    got.to_bits(),
                    f64::NAN.to_bits(),
                    "ln({x:e}): the NaN is not f64::NAN"
                );
                continue;
            }
            if want.is_infinite() || want == 0.0 {
                assert_eq!(
                    got.to_bits(),
                    want.to_bits(),
                    "ln({x:e}) = {got:e}, std gives {want:e}"
                );
                continue;
            }
            let ulps = (ordinal(got) - ordinal(want)).abs();
            assert!(
                ulps <= 1,
                "ln({x:e}) = {got:e}, std gives {want:e}: {ulps} ulps apart"
            );
            checked += 1;
            equal += usize::from(ulps == 0);
        }
        // the positive finite values (half the random bit patterns are negative, NaN or infinite)
        assert!(checked > 1_500_000, "{checked} finite values checked");
        // most values are the correctly rounded result: a port that is only near it would not be
        assert!(
            equal * 100 > checked * 95,
            "{equal} of {checked} equal to std"
        );
        // the special values, exactly
        assert_eq!(ln(1.0).to_bits(), 0.0f64.to_bits());
        assert_eq!(ln(0.0), f64::NEG_INFINITY);
        assert_eq!(ln(-0.0), f64::NEG_INFINITY);
        assert_eq!(ln(f64::INFINITY), f64::INFINITY);
        for x in [
            f64::NEG_INFINITY,
            -1.0,
            -f64::from_bits(1),
            f64::NAN,
            -f64::NAN,
        ] {
            assert_eq!(ln(x).to_bits(), f64::NAN.to_bits(), "ln({x:e})");
        }
        assert_eq!(ln(std::f64::consts::E), 1.0);
        assert_eq!(ln(2.0), std::f64::consts::LN_2);
        assert_eq!(ln(f64::from_bits(1)), -744.4400719213812);
    }

    #[test]
    fn ln_equals_its_origin_bit_for_bit() {
        for x in values() {
            let (got, want) = (ln(x), origin::log(x));
            if want.is_nan() {
                assert_eq!(got.to_bits(), f64::NAN.to_bits(), "ln({x:e})");
            } else {
                assert_eq!(
                    got.to_bits(),
                    want.to_bits(),
                    "ln({x:e}) = {got:e}, libm gives {want:e}"
                );
            }
        }
    }

    #[test]
    fn ln_bits_equal_on_every_isa() {
        let v = values();
        let want: Vec<u64> = v.iter().map(|&x| ln(x).to_bits()).collect();
        for isa in [Isa::Scalar].into_iter().chain(simd_isas()) {
            let mut out = vec![-1.0; v.len()];
            ln_batch(&v, isa, &mut out).unwrap();
            for (i, (&got, &w)) in out.iter().zip(&want).enumerate() {
                assert_eq!(got.to_bits(), w, "{isa:?}: ln({:e})", v[i]);
            }
            // every length of a tail, and offsets that leave a block unaligned
            for n in 0..=17 {
                for at in [0, 1, 3] {
                    let x = &v[at..at + n];
                    let mut out = vec![-1.0; n];
                    ln_batch(x, isa, &mut out).unwrap();
                    for (q, &got) in out.iter().enumerate() {
                        assert_eq!(
                            got.to_bits(),
                            want[at + q],
                            "{isa:?}: n {n}, at {at}, lane {q}"
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn ln_batch_refuses_wrong_lengths_and_unavailable_isas_and_writes_nothing() {
        let mut out = [7.0; 3];
        assert_eq!(
            ln_batch(&[1.0, 2.0], Isa::Scalar, &mut out),
            Err(Error::Length {
                what: "out",
                expected: 2,
                got: 3
            })
        );
        for isa in Isa::ALL {
            if !isa.is_available() {
                assert_eq!(
                    ln_batch(&[1.0, 2.0, 3.0], isa, &mut out),
                    Err(Error::Unavailable(isa))
                );
            }
        }
        assert_eq!(out, [7.0; 3]);
    }
}
