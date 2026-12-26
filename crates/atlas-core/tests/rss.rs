//! The distance kernel (`atlas_core::rss_batch`): the residual sum of squares of measured against simulated values,
//! per series, NaN on either side left out and not counted, in the canonical order of `src/rss.rs`: four
//! accumulators by point index mod 4, combined as `(a0 + a1) + (a2 + a3)`, then the tail in index order, no fused
//! multiply-add.
//!
//! `canonical` below writes that order out a second time, separately from the crate: the scalar kernel must give its
//! bits, and every instruction set the scalar kernel's. Every input is seeded and INVENTED.
//!
//! The module gives every test `rss` in its name, so `cargo test -p atlas-core rss` selects them. On wasm32 the tests
//! run under wasm-bindgen-test in Node, once per build (`scripts/test-atlas-wasm.sh`): scalar, `+simd128` and
//! `+simd128,+relaxed-simd`.

// The reference is written as the documentation reads, not as clippy prefers.
#![allow(clippy::assign_op_pattern)]

mod rss {
    use atlas_core::{rss_batch, Error, Isa};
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
    }

    /// The canonical order, read from the documentation: points `j < 4 * (n / 4)` go to accumulator `j % 4`, the four
    /// are combined as `(a0 + a1) + (a2 + a3)`, the points after them are added in index order. A NaN on either side
    /// is left out and not counted; a NaN result is `f64::NAN`.
    fn canonical(m: &[f64], s: &[f64]) -> (f64, u32) {
        let n = m.len();
        let full = n - n % 4;
        let mut a = [0.0f64; 4];
        let mut count = 0u32;
        for j in 0..full {
            if m[j].is_nan() || s[j].is_nan() {
                continue;
            }
            let d = m[j] - s[j];
            a[j % 4] = a[j % 4] + d * d;
            count += 1;
        }
        let mut total = (a[0] + a[1]) + (a[2] + a[3]);
        for j in full..n {
            if m[j].is_nan() || s[j].is_nan() {
                continue;
            }
            let d = m[j] - s[j];
            total = total + d * d;
            count += 1;
        }
        (if total.is_nan() { f64::NAN } else { total }, count)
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

    /// The kernel's output as bits.
    fn run(
        isa: Isa,
        m: &[f64],
        s: &[f64],
        n_series: usize,
        n_points: usize,
    ) -> (Vec<u64>, Vec<u32>) {
        let (mut rss, mut n) = (vec![-1.0; n_series], vec![u32::MAX; n_series]);
        rss_batch(m, s, n_series, n_points, isa, &mut rss, &mut n).unwrap();
        (rss.iter().map(|x| x.to_bits()).collect(), n)
    }

    /// One INVENTED value of a series: a level of one of several scales, a signed zero, or a repeated value (ties).
    fn value(rng: &mut Rng) -> f64 {
        match rng.below(8) {
            0 => rng.pick(&[0.0, -0.0]),
            1 => (rng.unit() * 8.0 - 4.0).round(),
            2 => rng.unit() * 1e-6,
            3 => rng.unit() * 1e6 - 5e5,
            _ => rng.unit() * 6.0 - 3.0,
        }
    }

    /// `n_series` series of `n_points`: measured and simulated, each with NaN in about one point in `1 / nan_every`
    /// on either side or both, and the last series of each batch padded with NaN (a shorter series).
    fn batch(
        rng: &mut Rng,
        n_series: usize,
        n_points: usize,
        nan_every: usize,
    ) -> (Vec<f64>, Vec<f64>) {
        let cells = n_series * n_points;
        let mut m: Vec<f64> = (0..cells).map(|_| value(rng)).collect();
        let mut s: Vec<f64> = m.iter().map(|&x| x + value(rng) * 0.1).collect();
        for i in 0..cells {
            if rng.below(nan_every) == 0 {
                match rng.below(3) {
                    0 => m[i] = f64::NAN,
                    1 => s[i] = f64::NAN,
                    _ => (m[i], s[i]) = (f64::NAN, f64::NAN),
                }
            }
        }
        if n_series > 1 && n_points > 0 {
            let pad = rng.below(n_points + 1);
            let last = (n_series - 1) * n_points;
            for i in last + n_points - pad..last + n_points {
                (m[i], s[i]) = (f64::NAN, f64::NAN);
            }
        }
        (m, s)
    }

    /// Lengths 0 to 1000: every one up to 40 (every tail, several blocks), then a spread up to 1000.
    fn lengths() -> Vec<usize> {
        let mut l: Vec<usize> = (0..=40).collect();
        l.extend((41..1000).step_by(37));
        l.extend([255, 256, 257, 511, 512, 513, 997, 998, 999, 1000]);
        l
    }

    #[test]
    fn rss_every_isa_equals_scalar_bit_for_bit() {
        let isas = simd_isas();
        let mut rng = Rng(0x00a7_1a55_d157);
        let (mut left_out, mut counted) = (0usize, 0usize);
        for n_points in lengths() {
            let n_series = 1 + n_points % 5;
            let (m, s) = batch(&mut rng, n_series, n_points, 7);
            let want = run(Isa::Scalar, &m, &s, n_series, n_points);
            for i in 0..n_series {
                let r = i * n_points..(i + 1) * n_points;
                let (rss, n) = canonical(&m[r.clone()], &s[r]);
                assert_eq!(
                    (want.0[i], want.1[i]),
                    (rss.to_bits(), n),
                    "scalar is not the canonical order: {n_points} points, series {i}"
                );
                counted += n as usize;
                left_out += n_points - n as usize;
            }
            for &isa in &isas {
                assert_eq!(
                    run(isa, &m, &s, n_series, n_points),
                    want,
                    "{isa}: {n_points} points"
                );
            }
        }
        assert!(
            left_out > 1000 && counted > 2 * left_out,
            "{left_out} left out, {counted} counted: the comparison would be weak"
        );
    }

    #[test]
    fn rss_every_isa_equals_scalar_on_invalid_values() {
        let isas = simd_isas();
        let mut rng = Rng(0x0bad_5eed);
        let specials = [
            f64::INFINITY,
            f64::NEG_INFINITY,
            f64::MAX,
            -f64::MAX,
            1e200,
            f64::MIN_POSITIVE,
            f64::MIN_POSITIVE / 8.0, // subnormal
            -0.0,
            0.0,
            f64::NAN,
            -f64::NAN,
            f64::from_bits(0x7ff0_0000_0000_0001), // a signalling NaN
        ];
        let mut nan_out = 0;
        for case in 0..400 {
            let n_points = rng.below(70);
            let n_series = 1 + rng.below(4);
            let (mut m, mut s) = batch(&mut rng, n_series, n_points, 5);
            for i in 0..m.len() {
                if rng.below(4) == 0 {
                    m[i] = rng.pick(&specials);
                }
                if rng.below(4) == 0 {
                    s[i] = rng.pick(&specials);
                }
            }
            let want = run(Isa::Scalar, &m, &s, n_series, n_points);
            for i in 0..n_series {
                let r = i * n_points..(i + 1) * n_points;
                let (rss, n) = canonical(&m[r.clone()], &s[r]);
                assert_eq!(
                    (want.0[i], want.1[i]),
                    (rss.to_bits(), n),
                    "case {case}, series {i}"
                );
                nan_out += usize::from(rss.is_nan());
            }
            for &isa in &isas {
                assert_eq!(
                    run(isa, &m, &s, n_series, n_points),
                    want,
                    "{isa}: case {case}"
                );
            }
        }
        assert!(
            nan_out > 20,
            "only {nan_out} NaN results: the canonical NaN is barely tested"
        );
    }

    #[test]
    fn rss_nan_is_left_out_and_not_counted() {
        let nan = f64::NAN;
        // measured missing at 1, simulated missing at 2, both at 5: 1 + 0 + 16 + 0.25 over 4 points
        let m = [1.0, nan, 3.0, 4.0, 5.0, nan, 2.5];
        let s = [0.0, 2.0, nan, 4.0, 1.0, nan, 2.0];
        let mut isas = vec![Isa::Scalar];
        isas.extend(simd_isas());
        for &isa in &isas {
            let (mut rss, mut n) = ([0.0], [0u32]);
            rss_batch(&m, &s, 1, 7, isa, &mut rss, &mut n).unwrap();
            assert_eq!((rss[0], n[0]), (17.25, 4), "{isa}");
            // the same series padded with NaN to 16 points, next to a series with no NaN
            let mut pm: Vec<f64> = m.iter().copied().chain([nan; 9]).collect();
            let mut ps: Vec<f64> = s.iter().copied().chain([nan; 9]).collect();
            pm.extend((0..16).map(f64::from));
            ps.extend((0..16).map(|i| f64::from(i) + 0.5));
            let (mut rss, mut n) = ([0.0; 2], [0u32; 2]);
            rss_batch(&pm, &ps, 2, 16, isa, &mut rss, &mut n).unwrap();
            assert_eq!((rss, n), ([17.25, 4.0], [4, 16]), "{isa}: padded");
        }
    }

    #[test]
    fn rss_empty_series_gives_zero_and_zero_count() {
        let mut isas = vec![Isa::Scalar];
        isas.extend(simd_isas());
        for &isa in &isas {
            // series of no points
            let (mut rss, mut n) = ([-1.0; 3], [7u32; 3]);
            rss_batch(&[], &[], 3, 0, isa, &mut rss, &mut n).unwrap();
            assert_eq!(rss.map(f64::to_bits), [0.0f64.to_bits(); 3], "{isa}");
            assert_eq!(n, [0; 3], "{isa}");
            // series of nothing but NaN, of every length up to 9
            for len in 1..10 {
                let nan = vec![f64::NAN; len];
                let (mut rss, mut n) = ([-1.0], [7u32]);
                rss_batch(&nan, &nan, 1, len, isa, &mut rss, &mut n).unwrap();
                assert_eq!(
                    (rss[0].to_bits(), n[0]),
                    (0.0f64.to_bits(), 0),
                    "{isa}: {len} NaN"
                );
            }
            // no series
            rss_batch(&[], &[], 0, 12, isa, &mut [], &mut []).unwrap();
        }
    }

    #[test]
    fn rss_sums_four_accumulators_pairwise_then_the_tail() {
        // squares 2^54, 2.25, 2.25, 2.25: in index order 2^54 + 12, in the canonical order 2^54 + 8 (the ulp at 2^54
        // is 4); then a tail of two points
        let big = (1u64 << 27) as f64;
        let m = [big, 1.5, 1.5, 1.5, 1.5, 0.5];
        let s = [0.0; 6];
        let sequential = m.iter().fold(0.0, |acc, x| acc + x * x);
        let (want, _) = canonical(&m, &s);
        assert_ne!(
            sequential, want,
            "the example does not tell the two orders apart"
        );
        let mut isas = vec![Isa::Scalar];
        isas.extend(simd_isas());
        for &isa in &isas {
            let (mut rss, mut n) = ([0.0], [0u32]);
            rss_batch(&m, &s, 1, 6, isa, &mut rss, &mut n).unwrap();
            assert_eq!((rss[0].to_bits(), n[0]), (want.to_bits(), 6), "{isa}");
        }
    }

    #[test]
    fn rss_a_nan_result_is_the_canonical_nan() {
        // ∞ − ∞ is NaN: neither side is missing, so the point counts and the sum is NaN
        let m = [f64::INFINITY, 1.0, 2.0, 3.0, 4.0];
        let s = [f64::INFINITY, 1.0, 2.0, 3.0, -f64::NAN];
        let mut isas = vec![Isa::Scalar];
        isas.extend(simd_isas());
        for &isa in &isas {
            let (mut rss, mut n) = ([0.0], [0u32]);
            rss_batch(&m, &s, 1, 5, isa, &mut rss, &mut n).unwrap();
            assert_eq!((rss[0].to_bits(), n[0]), (f64::NAN.to_bits(), 4), "{isa}");
        }
    }

    #[test]
    fn rss_refuses_wrong_lengths_and_unavailable_isas_and_writes_nothing() {
        let m = [1.0; 8];
        let (mut rss, mut n) = ([-1.0; 2], [7u32; 2]);
        // measured, simulated, n_series, n_points, the lengths of out_rss and out_n, the buffer refused
        type Case<'a> = (&'a [f64], &'a [f64], usize, usize, usize, usize, &'a str);
        let cases: [Case; 5] = [
            (&m[..7], &m, 2, 4, 2, 2, "measured"),
            (&m, &m[..7], 2, 4, 2, 2, "simulated"),
            (&m, &m, 2, 4, 1, 2, "out_rss"),
            (&m, &m, 2, 4, 2, 1, "out_n"),
            (&m, &m, 4, 4, 2, 2, "measured"),
        ];
        for (a, b, n_series, n_points, nr, nn, what) in cases {
            let got = rss_batch(
                a,
                b,
                n_series,
                n_points,
                Isa::Scalar,
                &mut rss[..nr],
                &mut n[..nn],
            );
            assert!(
                matches!(got, Err(Error::Length { what: w, .. }) if w == what),
                "{what}: {got:?}"
            );
        }
        assert_eq!(
            rss_batch(&m, &m, usize::MAX, 2, Isa::Scalar, &mut rss, &mut n),
            Err(Error::TooMany(usize::MAX))
        );
        // the counts are u32
        #[cfg(target_pointer_width = "64")]
        assert_eq!(
            rss_batch(&[], &[], 0, 1 << 32, Isa::Scalar, &mut [], &mut []),
            Err(Error::TooMany(1 << 32))
        );
        for isa in Isa::ALL.into_iter().filter(|i| !i.is_available()) {
            assert_eq!(
                rss_batch(&m, &m, 2, 4, isa, &mut rss, &mut n),
                Err(Error::Unavailable(isa))
            );
        }
        assert_eq!((rss, n), ([-1.0; 2], [7; 2]), "a refused call wrote");
    }
}
