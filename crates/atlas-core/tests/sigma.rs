//! The entropy production rate σ of Zen mode's Flow view (`atlas_core::sigma_terms`, `atlas_core::sigma_total`,
//! `src/sigma.rs`): per pair of opposite reactions and time, the term of the fluxes J⁺ (`jf`) and J⁻ (`jr`), and per
//! time the sum of the terms.
//!
//! The rule, element by element: a flux that is not finite makes the term missing (NaN); both above atol, the exact
//! `(jf − jr) · ln(jf / jr)`; exactly one at or below atol, the lower bound `2 (jf − jr)² / (jf + jr)`, flagged; both at
//! or below atol, 0; a term that overflows, missing too. With `d = jf − jr` and `u = d / (jf + jr)`, the bound is `d · (2u)`, and the log of a ratio
//! near 1 (|u| < 1/8, `jf + jr` finite) is fdlibm's series `2u + u · R(u²)` rather than the log of the rounded ratio.
//! The total of a time sums its pairs' terms in the canonical order (four accumulators by pair index
//! mod 4 over the whole blocks of four, combined as `(a0 + a1) + (a2 + a3)`, then the rest in order), leaves a missing
//! (not finite) term out and counts it, and is flagged when a term's flag is set; a sum that overflows is missing.
//!
//! `term` and `total` below write the rule and the order out a second time, separately from the crate: the scalar
//! kernel must give their bits, and every instruction set the scalar kernel's. Every input is seeded and INVENTED.
//!
//! The module gives every test `sigma` in its name, so `cargo test -p atlas-core sigma` selects them. On wasm32 the
//! tests run under wasm-bindgen-test in Node, once per build (`scripts/test-atlas-wasm.sh`).

// The reference is written as the documentation reads, not as clippy prefers.
#![allow(clippy::assign_op_pattern)]

mod sigma {
    use atlas_core::{ln, sigma_terms, sigma_total, Error, Isa};
    #[cfg(target_arch = "wasm32")]
    use wasm_bindgen_test::wasm_bindgen_test as test;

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
        fn below(&mut self, n: usize) -> usize {
            (self.next() % n as u64) as usize
        }
        /// Uniform in `[0, 1)`.
        fn unit(&mut self) -> f64 {
            (self.next() >> 11) as f64 / (1u64 << 53) as f64
        }
        fn pick<T: Copy>(&mut self, xs: &[T]) -> T {
            xs[self.below(xs.len())]
        }
        /// Log-uniform in `[lo, hi]`.
        fn log_uniform(&mut self, lo: f64, hi: f64) -> f64 {
            (lo.ln() + (hi.ln() - lo.ln()) * self.unit()).exp()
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

    /// `ln((1 + s) / (1 − s)) = 2s + s · R(s²)`, R with the coefficients of fdlibm's `e_log.c` (`Lg1` to `Lg7`, from
    /// the hex of its comments), in its order: `t1 = w (Lg2 + w (Lg4 + w Lg6))`, `t2 = z (Lg1 + w (Lg3 + w (Lg5 + w
    /// Lg7)))`, `R = t2 + t1`, with `z = s²` and `w = z²`.
    fn ln_ratio(s: f64) -> f64 {
        let lg = |hi: u64, lo: u64| f64::from_bits(hi << 32 | lo);
        let (lg1, lg2) = (lg(0x3FE55555, 0x55555593), lg(0x3FD99999, 0x9997FA04));
        let (lg3, lg4) = (lg(0x3FD24924, 0x94229359), lg(0x3FCC71C5, 0x1D8E78AF));
        let (lg5, lg6) = (lg(0x3FC74664, 0x96CB03DE), lg(0x3FC39A09, 0xD078C69F));
        let lg7 = lg(0x3FC2F112, 0xDF3E5244);
        let z = s * s;
        let w = z * z;
        let t1 = w * (lg2 + w * (lg4 + w * lg6));
        let t2 = z * (lg1 + w * (lg3 + w * (lg5 + w * lg7)));
        2.0 * s + s * (t2 + t1)
    }

    /// A flux as the rule takes it: below 0, or -0.0, it counts as +0.0.
    fn rate(v: f64) -> f64 {
        if v > 0.0 {
            v
        } else {
            0.0
        }
    }

    /// The rule of one term, read from the documentation: the value's bits and the bound flag. A term that is not
    /// finite (a quotient or the product overflowed) is missing, as a flux that is not finite makes it.
    fn term(jf: f64, jr: f64, atol: f64) -> (u64, u8) {
        if !jf.is_finite() || !jr.is_finite() {
            return (f64::NAN.to_bits(), 0);
        }
        let (jf, jr) = (rate(jf), rate(jr));
        let d = jf - jr;
        let u = d / (jf + jr);
        let (v, flag) = if jf > atol && jr > atol {
            let near = u.abs() < 0.125 && (jf + jr).is_finite();
            (d * if near { ln_ratio(u) } else { ln(jf / jr) }, 0)
        } else if jf > atol || jr > atol {
            (d * (2.0 * u), 1)
        } else {
            (0.0, 0)
        };
        if v.is_finite() {
            (v.to_bits(), flag)
        } else {
            (f64::NAN.to_bits(), 0)
        }
    }

    /// The canonical order of one time's total, read from the documentation: the terms of pairs `p < 4 * (P / 4)`
    /// (pair-major: `terms[p * n_times + t]`) go to accumulator `p % 4`, the four are combined as `(a0 + a1) + (a2 +
    /// a3)`, the pairs after them are added in order; a term that is not finite (NaN, ±∞) is missing: left out and
    /// counted; the flag is set when any of the time's flags is, or a term is missing (the total is then a lower
    /// bound). With every term missing (and a pair) the total is `f64::NAN` and the flag 0; so it is where the sum of
    /// the terms present is not finite (too large to add up), with the missing ones still counted.
    fn total(
        terms: &[f64],
        bound: &[u8],
        n_pairs: usize,
        n_times: usize,
        t: usize,
    ) -> (u64, u8, u32) {
        let full = n_pairs - n_pairs % 4;
        let mut a = [0.0f64; 4];
        let mut missing = 0u32;
        let mut flag = 0u8;
        for p in 0..n_pairs {
            let v = terms[p * n_times + t];
            if bound[p * n_times + t] != 0 {
                flag = 1;
            }
            if !v.is_finite() {
                missing += 1;
            } else if p < full {
                a[p % 4] = a[p % 4] + v;
            }
        }
        let mut sum = (a[0] + a[1]) + (a[2] + a[3]);
        for p in full..n_pairs {
            let v = terms[p * n_times + t];
            if v.is_finite() {
                sum = sum + v;
            }
        }
        if (n_pairs > 0 && missing as usize == n_pairs) || !sum.is_finite() {
            (sum, flag) = (f64::NAN, 0);
        } else if missing > 0 {
            flag = 1;
        }
        (sum.to_bits(), flag, missing)
    }

    /// The terms kernel's output: the values' bits and the flags.
    fn run_terms(isa: Isa, jf: &[f64], jr: &[f64], atol: f64) -> (Vec<u64>, Vec<u8>) {
        let (mut v, mut b) = (vec![-1.0; jf.len()], vec![7u8; jf.len()]);
        sigma_terms(jf, jr, atol, isa, &mut v, &mut b).unwrap();
        (v.iter().map(|x| x.to_bits()).collect(), b)
    }

    /// The total kernel's output: the totals' bits, the flags and the missing counts.
    fn run_total(
        isa: Isa,
        terms: &[f64],
        bound: &[u8],
        n_pairs: usize,
        n_times: usize,
    ) -> (Vec<u64>, Vec<u8>, Vec<u32>) {
        let (mut t, mut b, mut m) = (
            vec![-1.0; n_times],
            vec![7u8; n_times],
            vec![u32::MAX; n_times],
        );
        sigma_total(terms, bound, n_pairs, n_times, isa, &mut t, &mut b, &mut m).unwrap();
        (t.iter().map(|x| x.to_bits()).collect(), b, m)
    }

    /// One INVENTED flux for a run with solver tolerance `atol`: at, just above or just below atol, below it (a
    /// positive, a zero of either sign, a negative), a typical rate of several scales, a huge or a tiny one, or
    /// (rarely) one that is not finite.
    fn flux(rng: &mut Rng, atol: f64) -> f64 {
        match rng.below(16) {
            0 => atol,
            1 => atol.next_up(),
            2 => atol.next_down(),
            3 => atol * rng.unit(),
            4 => rng.pick(&[0.0, -0.0, -atol, -1e-15, -3.0]),
            5 => rng.pick(&[1e200, 1e300, f64::MAX, 5e-324, 1e-310, 2.2e-308]),
            6 => rng.pick(&[f64::NAN, f64::INFINITY, f64::NEG_INFINITY, -f64::NAN]),
            7 => (rng.unit() * 8.0).round(),
            8 => rng.log_uniform(1e-12, 1e6),
            _ => rng.log_uniform(1e-4, 1e2),
        }
    }

    /// `n` pairs of INVENTED fluxes: independent ones, and for a third of them the reverse within a few percent or a
    /// few ulps of the forward (near equilibrium, where the term is small), or equal to it.
    fn pairs(rng: &mut Rng, n: usize, atol: f64) -> (Vec<f64>, Vec<f64>) {
        let (mut jf, mut jr) = (Vec::with_capacity(n), Vec::with_capacity(n));
        for _ in 0..n {
            let f = flux(rng, atol);
            let r = match rng.below(6) {
                0 => f * (1.0 + (rng.unit() - 0.5) * 0.1),
                1 => f64::from_bits(f.to_bits().wrapping_add(rng.below(5) as u64)),
                2 => f,
                _ => flux(rng, atol),
            };
            if rng.below(2) == 0 {
                jf.push(f);
                jr.push(r);
            } else {
                jf.push(r);
                jr.push(f);
            }
        }
        (jf, jr)
    }

    const ATOLS: [f64; 6] = [1e-8, 1e-12, 0.0, 1e-300, 5e-324, 0.5];

    #[test]
    fn sigma_every_isa_equals_scalar_bit_for_bit() {
        let isas = simd_isas();
        let mut rng = Rng(0x5eed_51c0_ffee_0001);
        let (mut exact, mut bounds, mut zeros, mut missing, mut overflowed) = (0, 0, 0, 0, 0);
        let lengths: Vec<usize> = (0..=40).chain([63, 64, 65, 1000, 10_000]).collect();
        for &n in &lengths {
            for &atol in &ATOLS {
                let (jf, jr) = pairs(&mut rng, n, atol);
                let want: (Vec<u64>, Vec<u8>) =
                    jf.iter().zip(&jr).map(|(&f, &r)| term(f, r, atol)).unzip();
                for (i, (&v, &b)) in want.0.iter().zip(&want.1).enumerate() {
                    let x = f64::from_bits(v);
                    match (x.is_nan(), b, x == 0.0) {
                        (true, _, _) => missing += 1,
                        (false, 1, _) => bounds += 1,
                        (false, _, true) if !(jf[i] > atol && jr[i] > atol) => zeros += 1,
                        _ => exact += 1,
                    }
                    // finite fluxes whose term overflowed: missing too
                    overflowed += usize::from(x.is_nan() && jf[i].is_finite() && jr[i].is_finite());
                }
                assert_eq!(
                    run_terms(Isa::Scalar, &jf, &jr, atol),
                    want,
                    "scalar: n {n}, atol {atol:e}"
                );
                for &isa in &isas {
                    assert_eq!(
                        run_terms(isa, &jf, &jr, atol),
                        want,
                        "{isa:?}: n {n}, atol {atol:e}"
                    );
                }
            }
        }
        assert!(
            exact > 10_000 && bounds > 10_000 && zeros > 5_000 && missing > 5_000 && overflowed > 10,
            "exact {exact}, bounds {bounds}, zeros {zeros}, missing {missing}, overflowed {overflowed}"
        );

        // the totals: terms of many scales and both signs (the order shows in the bits), NaN and infinities among
        // them, sums that overflow, any flag
        let mut shapes: Vec<(usize, usize)> = Vec::new();
        for p in 0..=13 {
            for t in [0, 1, 2, 3, 4, 5, 7, 8, 9, 37] {
                shapes.push((p, t));
            }
        }
        shapes.extend([(100, 241), (7, 250), (64, 65), (1, 1000)]);
        let (mut counted, mut too_large) = (0u64, 0u64);
        for (n_pairs, n_times) in shapes {
            let cells = n_pairs * n_times;
            let terms: Vec<f64> = (0..cells)
                .map(|_| match rng.below(12) {
                    0 => f64::NAN,
                    // near f64::MAX two of them overflow a sum
                    1 => rng.pick(&[
                        f64::INFINITY,
                        f64::NEG_INFINITY,
                        0.0,
                        -0.0,
                        1e300,
                        -1e300,
                        f64::MAX,
                        -f64::MAX,
                        1e308,
                    ]),
                    2 => (rng.unit() - 0.5) * 1e17,
                    _ => rng.log_uniform(1e-12, 1e4) * if rng.below(5) == 0 { -1.0 } else { 1.0 },
                })
                .collect();
            let bound: Vec<u8> = (0..cells).map(|_| rng.pick(&[0, 0, 0, 1, 255])).collect();
            let want = (0..n_times).fold((vec![], vec![], vec![]), |mut w, t| {
                let (v, b, m) = total(&terms, &bound, n_pairs, n_times, t);
                w.0.push(v);
                w.1.push(b);
                w.2.push(m);
                w
            });
            counted += want.2.iter().map(|&m| m as u64).sum::<u64>();
            too_large += (want.0.iter().zip(&want.2))
                .filter(|&(&v, &m)| f64::from_bits(v).is_nan() && (m as usize) < n_pairs)
                .count() as u64;
            assert_eq!(
                run_total(Isa::Scalar, &terms, &bound, n_pairs, n_times),
                want,
                "scalar: {n_pairs} pairs × {n_times} times"
            );
            for &isa in &isas {
                assert_eq!(
                    run_total(isa, &terms, &bound, n_pairs, n_times),
                    want,
                    "{isa:?}: {n_pairs} pairs × {n_times} times"
                );
            }
        }
        assert!(
            counted > 1000 && too_large > 10,
            "{counted} missing terms counted, {too_large} sums too large"
        );
    }

    #[test]
    fn sigma_total_sums_four_accumulators_then_the_tail() {
        // (1e17 + 1) + (−1e17 + 1) is 0; summed in order, or ((a0 + a1) + a2) + a3, it is 1
        let four = [1e17, 1.0, -1e17, 1.0];
        // the ninth pair is the tail, added after the combination: (1e17 + 1) + 0 − 1e17 is 0; put into a0 with the
        // first pair, it would be 1
        let nine = [1e17, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, -1e17];
        for isa in [Isa::Scalar].into_iter().chain(simd_isas()) {
            for (terms, want) in [(&four[..], 0.0f64), (&nine[..], 0.0)] {
                let n = terms.len();
                // one time, and the same pairs at 6 times (the lanes, and the times after the last block of 4)
                for n_times in [1, 6] {
                    let mut spread = vec![0.0; n * n_times];
                    for (p, &v) in terms.iter().enumerate() {
                        spread[p * n_times..(p + 1) * n_times].fill(v);
                    }
                    let (t, b, m) = run_total(isa, &spread, &vec![0; n * n_times], n, n_times);
                    assert_eq!(t, vec![want.to_bits(); n_times], "{isa:?}: {terms:?}");
                    assert_eq!((b, m), (vec![0; n_times], vec![0; n_times]));
                }
            }
        }
    }

    #[test]
    fn sigma_bound_never_exceeds_exact() {
        // ln x ≥ 2 (x − 1) / (x + 1) for x ≥ 1: the bound of a pair is at most its exact term, and the computed bound
        // is never above the computed exact term (src/sigma.rs), near equilibrium included. The bound comes from the
        // kernel with the smaller side at or below atol, the exact term from the kernel with atol below both, on every
        // instruction set. The exact term is also within a few ε of `d · ln_1p(d / jr)` (the platform's log of 1 + x,
        // where d is exact), or of `d · ln(jf / jr)` away from 1.
        let isas: Vec<Isa> = [Isa::Scalar].into_iter().chain(simd_isas()).collect();
        let mut rng = Rng(0xb0_0d_ca_fe);
        let (mut checked, mut strict, mut worst) = (0, 0, 0.0f64);
        for i in 0..200_000 {
            let small = rng.log_uniform(1e-300, 1e300);
            let ratio = match i % 4 {
                0 => 1.0 + rng.log_uniform(1e-12, 1e-3),
                _ => rng.log_uniform(1.0 + 1e-9, 1e15),
            };
            let big = small * ratio;
            // (above 10³⁰⁰ the terms can overflow, and are then missing: sigma_too_large_is_missing and
            // sigma_every_isa_equals_scalar_bit_for_bit cover them)
            if big > 1e300 || big <= small {
                continue;
            }
            let (jf, jr) = if rng.below(2) == 0 {
                (big, small)
            } else {
                (small, big)
            };
            // the smaller side at atol, or below it (atol stays below the larger side)
            let atol = if rng.below(2) == 0 {
                small
            } else {
                small + (big - small) * 0.5 * rng.unit()
            };
            let isa = isas[i % isas.len()];
            let (mut v, mut b) = ([0.0; 4], [0u8; 4]);
            // in lanes of 4 on SIMD: the pair in lane 0, three fillers
            let lane = |x: f64| [x, 1.0, 2.0, 3.0];
            sigma_terms(&lane(jf), &lane(jr), atol, isa, &mut v, &mut b).unwrap();
            let bound = v[0];
            let flag = b[0];
            sigma_terms(&lane(jf), &lane(jr), 0.0, isa, &mut v, &mut b).unwrap();
            let exact = v[0];
            assert_eq!(
                (flag, b[0]),
                (1, 0),
                "{isa:?}: {jf:e}, {jr:e} at atol {atol:e}"
            );
            assert!(
                bound.is_finite() && bound > 0.0 && exact > 0.0,
                "{jf:e}, {jr:e}: {bound:e}, {exact:e}"
            );
            assert!(
                bound <= exact,
                "{isa:?}: {jf:e}, {jr:e}: bound {bound:e} > exact {exact:e}"
            );
            // strictly below once the inequality's gap ((x − 1)³ / 12 for x near 1) is far above the rounding
            if ratio >= 1.001 {
                assert!(
                    bound < exact,
                    "{jf:e}, {jr:e}: bound {bound:e}, exact {exact:e}"
                );
                strict += 1;
            }
            let d = jf - jr;
            let want = if (0.5..=2.0).contains(&(jf / jr)) {
                d * (d / jr).ln_1p()
            } else {
                d * (jf / jr).ln()
            };
            if want.is_infinite() {
                // the product overflows (fluxes near 10³⁰⁸, far apart): the term is missing
                assert!(exact.is_nan(), "{jf:e}, {jr:e}: {exact:e}");
            } else {
                // 8 ε relative, and in the subnormal range a few units of 2⁻¹⁰⁷⁴
                let tiny = 4.0 * f64::from_bits(1);
                assert!(
                    (exact - want).abs() <= 8.0 * f64::EPSILON * want.abs() + tiny,
                    "{jf:e}, {jr:e}: exact {exact:e}, want {want:e}"
                );
                if want.abs() >= f64::MIN_POSITIVE {
                    worst = worst.max(((exact - want) / want).abs() / f64::EPSILON);
                }
            }
            checked += 1;
        }
        assert!(
            checked > 190_000 && strict > 140_000,
            "{checked} checked, {strict} strictly"
        );
        assert!(
            worst > 0.0 && worst <= 8.0,
            "the largest relative difference: {worst} ε"
        );
    }

    #[test]
    fn sigma_one_side_at_atol_is_a_bound() {
        let atol = 1e-8f64;
        // a side below 0 counts as +0.0
        let bound = |jf: f64, jr: f64| {
            let (jf, jr) = (jf.max(0.0), jr.max(0.0));
            let d = jf - jr;
            d * (2.0 * (d / (jf + jr)))
        };
        let cases = [
            (atol, 2.0 * atol),
            (2.0 * atol, atol),
            (3.0, atol),
            (atol, 0.7),
            (0.25, 0.0),
            (-0.0, 0.25),
            (0.25, atol / 3.0),
            (0.25, -1e-15),
            (atol.next_up(), atol),
            // a negative flux on the side at or below atol: zero in the bound (with it as it is, 1e-7 against
            // −1e-7 would divide by a sum of 0)
            (1e-7, -1e-7),
            (-1e-7, 1e-7),
            (3.0, -5.0),
            (-f64::MAX, 0.5),
        ];
        for isa in [Isa::Scalar].into_iter().chain(simd_isas()) {
            let (jf, jr): (Vec<f64>, Vec<f64>) = cases.iter().copied().unzip();
            let (v, b) = run_terms(isa, &jf, &jr, atol);
            for (i, &(f, r)) in cases.iter().enumerate() {
                assert_eq!(b[i], 1, "{isa:?}: ({f:e}, {r:e}) is a bound");
                assert_eq!(v[i], bound(f, r).to_bits(), "{isa:?}: ({f:e}, {r:e})");
            }
            // with nothing on the other side the bound is twice the side above atol, a negative one included
            assert_eq!(f64::from_bits(v[4]), 0.5);
            let twice = [2e-7, 2e-7, 6.0, 1.0];
            for (k, &want) in twice.iter().enumerate() {
                assert_eq!(
                    f64::from_bits(v[9 + k]),
                    want,
                    "{isa:?}: {:?}",
                    cases[9 + k]
                );
            }
            assert!(v
                .iter()
                .all(|&x| f64::from_bits(x).is_finite() && f64::from_bits(x) > 0.0));
            // a hair above atol on both sides is exact (and finite), not a bound
            let hair = atol.next_up();
            let (v, b) = run_terms(isa, &[hair, 2.0 * hair], &[2.0 * hair, hair], atol);
            assert_eq!(b, [0, 0]);
            for (k, (f, r)) in [(hair, 2.0 * hair), (2.0 * hair, hair)]
                .into_iter()
                .enumerate()
            {
                assert_eq!(
                    v[k],
                    ((f - r) * ln(f / r)).to_bits(),
                    "ratio 2 or 1/2: the log of the ratio"
                );
                assert!(f64::from_bits(v[k]).is_finite() && f64::from_bits(v[k]) > 0.0);
            }
            // in lanes of 4 too: a negative small side in every lane
            let (v, b) = run_terms(
                isa,
                &[1e-7, -1e-7, 3.0, -0.0],
                &[-1e-7, 1e-7, -5.0, 0.25],
                atol,
            );
            assert_eq!(b, [1, 1, 1, 1]);
            let want = [2e-7, 2e-7, 6.0, 0.5].map(f64::to_bits);
            assert_eq!(v, want, "{isa:?}");
            // a total with a bound among its terms is flagged
            let (t, flag, m) = run_total(isa, &[1.0, 2.0, 0.5], &[0, 1, 0], 3, 1);
            assert_eq!((t, flag, m), (vec![3.5f64.to_bits()], vec![1], vec![0]));
        }
    }

    #[test]
    fn sigma_both_at_atol_is_zero() {
        let atol = 1e-8f64;
        let cases = [
            (atol, atol),
            (0.0, atol),
            (atol, -0.0),
            (-1e-20, atol / 2.0),
            (0.0, 0.0),
            (-0.0, -0.0),
            (-3.0, -2.0),
            (atol.next_down(), atol),
        ];
        let (jf, jr): (Vec<f64>, Vec<f64>) = cases.iter().copied().unzip();
        for isa in [Isa::Scalar].into_iter().chain(simd_isas()) {
            let (v, b) = run_terms(isa, &jf, &jr, atol);
            assert_eq!(
                v,
                vec![0.0f64.to_bits(); cases.len()],
                "{isa:?}: +0.0 every time"
            );
            assert_eq!(b, vec![0; cases.len()], "{isa:?}: no bound");
            // atol 0: only sides at or below 0
            let (v, b) = run_terms(isa, &[0.0, -0.0, -1.0], &[0.0, -2.0, 0.0], 0.0);
            assert_eq!((v, b), (vec![0; 3], vec![0; 3]));
            let (t, flag, m) = run_total(isa, &[0.0, 0.0], &[0, 0], 2, 1);
            assert_eq!((t, flag, m), (vec![0], vec![0], vec![0]));
        }
    }

    #[test]
    fn sigma_non_finite_is_missing() {
        let nan = f64::NAN;
        let (inf, ninf) = (f64::INFINITY, f64::NEG_INFINITY);
        let cases = [
            (nan, 1.0),
            (1.0, nan),
            (inf, 1.0),
            (1.0, ninf),
            (inf, inf),
            (ninf, 0.0),
            (-nan, 0.0),
            (nan, nan),
            (f64::from_bits(0x7ff0_0000_0000_0001), 2.0),
        ];
        let (jf, jr): (Vec<f64>, Vec<f64>) = cases.iter().copied().unzip();
        for isa in [Isa::Scalar].into_iter().chain(simd_isas()) {
            let (v, b) = run_terms(isa, &jf, &jr, 1e-8);
            assert_eq!(
                v,
                vec![nan.to_bits(); cases.len()],
                "{isa:?}: missing, never 0"
            );
            assert_eq!(b, vec![0; cases.len()]);
            // a term that is not finite is missing in the total too, whoever wrote it: ±∞ are left out and counted
            let (t, flag, m) = run_total(isa, &[inf, ninf], &[0, 0], 2, 1);
            assert_eq!((t, flag, m), (vec![nan.to_bits()], vec![0], vec![2]));
            let (t, flag, m) = run_total(isa, &[inf, 2.0, 0.5], &[0, 0, 0], 3, 1);
            assert_eq!((t, flag, m), (vec![2.5f64.to_bits()], vec![1], vec![1]));
        }
    }

    #[test]
    fn sigma_too_large_is_missing() {
        // finite fluxes whose term overflows (fluxes near 10³⁰⁸, or 10³⁰⁸ apart) have no term: missing, as a flux
        // that is not finite makes it, never ∞ (sigma.json cannot hold it, and it would be written as no term with
        // nothing counted missing). J⁺ = 1e300 against J⁻ = 1e-10: the ratio is ∞, and so would the term be.
        let nan = f64::NAN.to_bits();
        let atol = 1e-12;
        let cases = [
            // the exact term: the ratio overflows, ln(∞) = ∞
            (1e300, 1e-10, atol),
            // the exact term: the ratio underflows to 0, ln(0) = −∞ (both sides above an atol of 0)
            (1e-300, 1e300, 0.0),
            // the exact term: the ratio and its log are finite, the product overflows
            (f64::MAX, 1.0, atol),
            (1e-10, f64::MAX, atol),
            // the bound (the other side at or below atol): d · 2u overflows
            (f64::MAX, 0.0, atol),
            (-3.0, f64::MAX, atol),
        ];
        // in lanes of 4 and after them: each case among finite terms, at every place of a block of 4 and in the tail
        for isa in [Isa::Scalar].into_iter().chain(simd_isas()) {
            for &(f, r, atol) in &cases {
                for at in 0..6 {
                    let (mut jf, mut jr) = (vec![2.0; 6], vec![1.0; 6]);
                    (jf[at], jr[at]) = (f, r);
                    let (v, b) = run_terms(isa, &jf, &jr, atol);
                    assert_eq!((v[at], b[at]), (nan, 0), "{isa:?}: ({f:e}, {r:e}) at {at}");
                    for k in (0..6).filter(|&k| k != at) {
                        assert_eq!((v[k], b[k]), (term(2.0, 1.0, atol).0, 0), "{isa:?}: at {k}");
                    }
                }
            }
            // a term just below the overflow is kept, and exact
            let (v, b) = run_terms(isa, &[1e300], &[1e-5], atol);
            assert_eq!((v, b), (vec![term(1e300, 1e-5, atol).0], vec![0]));
            assert!(f64::from_bits(term(1e300, 1e-5, atol).0).is_finite());

            // a total whose sum overflows, though no term is missing, is missing: NaN, flag 0 (no total to bound),
            // nothing counted (the readout says "too large to add up"); with a term missing, it is counted
            let big = f64::MAX;
            let (t, flag, m) = run_total(isa, &[big, big], &[0, 1], 2, 1);
            assert_eq!((t, flag, m), (vec![nan], vec![0], vec![0]), "{isa:?}");
            let (t, flag, m) = run_total(isa, &[big, f64::NAN, big], &[0, 0, 0], 3, 1);
            assert_eq!((t, flag, m), (vec![nan], vec![0], vec![1]), "{isa:?}");
            // at 9 times (the lanes, and the times after the last block of 4): every other time overflows
            let terms: Vec<f64> = (0..18)
                .map(|c| if (c % 9) % 2 == 0 { big } else { 1.0 })
                .collect();
            let (t, flag, m) = run_total(isa, &terms, &[0; 18], 2, 9);
            for k in 0..9 {
                let want = if k % 2 == 0 { nan } else { 2.0f64.to_bits() };
                assert_eq!((t[k], flag[k], m[k]), (want, 0, 0), "{isa:?}: time {k}");
            }
        }
    }

    #[test]
    fn sigma_missing_term_makes_the_total_a_lower_bound_all_missing_is_nan() {
        // a missing term is never counted as zero: every term is at least 0, so the sum of the others is a lower bound
        // (flagged), and a time whose every term is missing has no total (NaN, never 0; flag 0)
        let nan = f64::NAN;
        for isa in [Isa::Scalar].into_iter().chain(simd_isas()) {
            // pair-major: pair 0 is NaN, 0.5, NaN; pair 1 is 2.0, NaN, NaN; pair 2 is 1.0, NaN, NaN
            let terms = [nan, 0.5, nan, 2.0, nan, nan, 1.0, nan, nan];
            let (t, flag, m) = run_total(isa, &terms, &[0; 9], 3, 3);
            assert_eq!(
                (t, flag, m),
                (
                    vec![3.0f64.to_bits(), 0.5f64.to_bits(), nan.to_bits()],
                    vec![1, 1, 0],
                    vec![1, 2, 3]
                ),
                "{isa:?}"
            );
            // nothing missing: exact, not flagged
            let (t, flag, m) = run_total(isa, &[1.0, 2.0], &[0, 0], 2, 1);
            assert_eq!((t, flag, m), (vec![3.0f64.to_bits()], vec![0], vec![0]));
            // every term missing, a bound flag among them: still no total, flag 0
            let (t, flag, m) = run_total(isa, &[nan, nan], &[1, 0], 2, 1);
            assert_eq!((t, flag, m), (vec![nan.to_bits()], vec![0], vec![2]));
            // the same at 9 times (the lanes, and the times after the last block of 4): one pair, every other time
            // missing
            let terms: Vec<f64> = (0..9)
                .map(|t| if t % 2 == 0 { nan } else { t as f64 })
                .collect();
            let (t, flag, m) = run_total(isa, &terms, &[0; 9], 1, 9);
            for k in 0..9 {
                let want = if k % 2 == 0 {
                    (nan.to_bits(), 0, 1)
                } else {
                    ((k as f64).to_bits(), 0, 0)
                };
                assert_eq!((t[k], flag[k], m[k]), want, "{isa:?}: time {k}");
            }
            // with no pair there is nothing to miss: +0.0, flag 0, nothing counted
            let (t, flag, m) = run_total(isa, &[], &[], 0, 5);
            assert_eq!((t, flag, m), (vec![0; 5], vec![0; 5], vec![0; 5]));
        }
    }

    #[test]
    fn sigma_refuses_bad_inputs_and_writes_nothing() {
        let (mut v, mut b) = ([7.0; 2], [7u8; 2]);
        assert_eq!(
            sigma_terms(&[1.0, 2.0], &[1.0], 1e-8, Isa::Scalar, &mut v, &mut b),
            Err(Error::Length {
                what: "jr",
                expected: 2,
                got: 1
            })
        );
        assert_eq!(
            sigma_terms(
                &[1.0, 2.0],
                &[1.0, 2.0],
                1e-8,
                Isa::Scalar,
                &mut v[..1],
                &mut b
            ),
            Err(Error::Length {
                what: "out_value",
                expected: 2,
                got: 1
            })
        );
        assert_eq!(
            sigma_terms(
                &[1.0, 2.0],
                &[1.0, 2.0],
                1e-8,
                Isa::Scalar,
                &mut v,
                &mut b[..1]
            ),
            Err(Error::Length {
                what: "out_bound",
                expected: 2,
                got: 1
            })
        );
        for atol in [f64::NAN, -1e-8, f64::INFINITY, -5e-324] {
            let r = sigma_terms(&[1.0, 2.0], &[1.0, 2.0], atol, Isa::Scalar, &mut v, &mut b);
            assert!(
                matches!(r, Err(Error::Atol(a)) if a.to_bits() == atol.to_bits()),
                "atol {atol:e}: {r:?}"
            );
        }
        let (mut t, mut tb, mut m) = ([7.0; 2], [7u8; 2], [7u32; 2]);
        let terms = [1.0; 6];
        let flags = [0u8; 6];
        assert_eq!(
            sigma_total(
                &terms[..5],
                &flags,
                3,
                2,
                Isa::Scalar,
                &mut t,
                &mut tb,
                &mut m
            ),
            Err(Error::Length {
                what: "terms",
                expected: 6,
                got: 5
            })
        );
        assert_eq!(
            sigma_total(
                &terms,
                &flags[..5],
                3,
                2,
                Isa::Scalar,
                &mut t,
                &mut tb,
                &mut m
            ),
            Err(Error::Length {
                what: "bound",
                expected: 6,
                got: 5
            })
        );
        assert_eq!(
            sigma_total(
                &terms,
                &flags,
                3,
                2,
                Isa::Scalar,
                &mut t[..1],
                &mut tb,
                &mut m
            ),
            Err(Error::Length {
                what: "out_total",
                expected: 2,
                got: 1
            })
        );
        assert_eq!(
            sigma_total(
                &terms,
                &flags,
                3,
                2,
                Isa::Scalar,
                &mut t,
                &mut tb[..1],
                &mut m
            ),
            Err(Error::Length {
                what: "out_bound",
                expected: 2,
                got: 1
            })
        );
        assert_eq!(
            sigma_total(
                &terms,
                &flags,
                3,
                2,
                Isa::Scalar,
                &mut t,
                &mut tb,
                &mut m[..1]
            ),
            Err(Error::Length {
                what: "out_missing",
                expected: 2,
                got: 1
            })
        );
        assert_eq!(
            sigma_total(
                &[],
                &[],
                usize::MAX / 2,
                3,
                Isa::Scalar,
                &mut t,
                &mut tb,
                &mut m
            ),
            Err(Error::TooMany(usize::MAX / 2))
        );
        for isa in Isa::ALL {
            if !isa.is_available() {
                assert_eq!(
                    sigma_terms(&[1.0, 2.0], &[1.0, 2.0], 1e-8, isa, &mut v, &mut b),
                    Err(Error::Unavailable(isa))
                );
                assert_eq!(
                    sigma_total(&terms, &flags, 3, 2, isa, &mut t, &mut tb, &mut m),
                    Err(Error::Unavailable(isa))
                );
            }
        }
        assert_eq!((v, b), ([7.0; 2], [7u8; 2]));
        assert_eq!((t, tb, m), ([7.0; 2], [7u8; 2], [7u32; 2]));
        // no element, no pair or no time is not an error
        sigma_terms(&[], &[], 1e-8, Isa::Scalar, &mut [], &mut []).unwrap();
        sigma_total(&[], &[], 0, 2, Isa::Scalar, &mut t, &mut tb, &mut m).unwrap();
        assert_eq!((t, tb, m), ([0.0; 2], [0u8; 2], [0u32; 2]));
        sigma_total(&[], &[], 3, 0, Isa::Scalar, &mut [], &mut [], &mut []).unwrap();
    }
}
