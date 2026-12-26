//! The change-point detector (`atlas_core::changepoint`).
//!
//! `lcg`, `normal`, `ramps_merge_plateaus_do_not` and `solvers_agree` are PhosKinTime's own, from the test module of
//! `rust/cpdust/src/lib.rs` (v0.8.0, 64c8f8664c6968a1486483a719035a92fdac0126; BSD-3-Clause, © 2025 Abhinav Mishra;
//! see THIRD_PARTY.md).
//!
//! `e1` holds the scalar solvers `op`, `pelt` and `dust` of `src/changepoint/mod.rs` as task E1 ported them (before
//! the SIMD lanes): the reference that the scalar path and every instruction set must reproduce bit for bit. Its
//! logarithms are `atlas_core::ln`, as the detector's are since the final review (they were the platform's `ln`).
//!
//! The module gives every test `changepoint` in its name, so `cargo test -p atlas-core changepoint` selects them. On
//! wasm32 the tests run under wasm-bindgen-test in Node, once per build (`scripts/test-atlas-wasm.sh`): scalar,
//! `+simd128` and `+simd128,+relaxed-simd`.

mod changepoint {
    use atlas_core::changepoint::{
        detect, detect_batch, detect_batch_isa, detect_isa, dust, dust_isa, op, op_isa, pelt,
        pelt_isa, Change, Penalty, Result, FLOOR,
    };
    use atlas_core::{Error, Isa};
    #[cfg(target_arch = "wasm32")]
    use wasm_bindgen_test::wasm_bindgen_test as test;

    fn lcg(seed: &mut u64) -> f64 {
        *seed = seed
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        ((*seed >> 11) as f64) / ((1u64 << 53) as f64)
    }
    fn normal(seed: &mut u64) -> f64 {
        let (u, v) = (lcg(seed).max(1e-300), lcg(seed));
        (-2.0 * u.ln()).sqrt() * (2.0 * std::f64::consts::PI * v).cos()
    }

    #[test]
    fn ramps_merge_plateaus_do_not() {
        // a logistic rise sampled densely: one change at its half-way point
        let y: Vec<f64> = (0..400)
            .map(|i| 2.0 / (1.0 + (-((i as f64) - 200.0) / 12.0).exp()))
            .collect();
        let c = detect(&y, Penalty::Mbic, 0.1);
        assert_eq!(c.len(), 1, "{c:?}");
        assert!(
            (c[0].at as i64 - 200).abs() <= 2 && c[0].from < 200 && c[0].to > 200,
            "{c:?}"
        );
        // two sharp steps up with a long plateau between: two changes
        let y: Vec<f64> = (0..300)
            .map(|i| {
                if i < 100 {
                    0.0
                } else if i < 200 {
                    1.0
                } else {
                    2.0
                }
            })
            .collect();
        let c = detect(&y, Penalty::Mbic, 0.1);
        assert_eq!(
            c.iter().map(|x| x.at).collect::<Vec<_>>(),
            vec![100, 200],
            "{c:?}"
        );
        // up then down: two changes
        let y: Vec<f64> = (0..300)
            .map(|i| if (100..200).contains(&i) { 1.0 } else { 0.0 })
            .collect();
        assert_eq!(detect(&y, Penalty::Mbic, 0.1).len(), 2);
    }

    #[test]
    fn solvers_agree() {
        let mut seed = 7u64;
        for case in 0..2000 {
            let n = 3 + (case % 80) * 5;
            let k = case % 7;
            let mut y = Vec::with_capacity(n);
            let mut level = 0.0;
            for i in 0..n {
                if k > 0 && i % (n / (k + 1)).max(1) == 0 {
                    level = (1 + case % 4) as f64 * normal(&mut seed);
                }
                y.push(level + normal(&mut seed));
            }
            if case % 5 == 0 {
                for v in y.iter_mut() {
                    *v = (*v * 2.0).round(); // ties
                }
            }
            for pen in [Penalty::Mbic, Penalty::Bic] {
                let a = op(&y, pen, 1);
                let b = pelt(&y, pen, 1);
                let c = dust(&y, pen);
                assert!(
                    (a.cost - b.cost).abs() < 1e-7 * (1.0 + a.cost.abs()),
                    "pelt cost {case} {pen:?}"
                );
                assert!(
                    (a.cost - c.cost).abs() < 1e-7 * (1.0 + a.cost.abs()),
                    "dust cost {case} {pen:?}"
                );
                assert_eq!(a.changepoints, b.changepoints, "pelt cps {case} {pen:?}");
                assert_eq!(a.changepoints, c.changepoints, "dust cps {case} {pen:?}");
            }
        }
    }

    #[test]
    fn detect_batch_equals_detect() {
        let (n_series, n) = (50, 241);
        let mut seed = 11u64;
        let mut ys = Vec::with_capacity(n_series * n);
        for s in 0..n_series {
            // 0 to 3 steps, noise on top
            let steps = s % 4;
            let mut level = 0.0;
            for i in 0..n {
                if i > 0 && i % (n / (steps + 1)) == 0 {
                    level += 4.0 * normal(&mut seed);
                }
                ys.push(level + 0.3 * normal(&mut seed));
            }
        }
        for pen in [Penalty::Mbic, Penalty::Bic] {
            // whatever the vectors held before is replaced
            let mut out = vec![Change {
                at: 9,
                from: 9,
                to: 9,
            }];
            let mut counts = vec![9u32];
            detect_batch(&ys, n, pen, FLOOR, &mut out, &mut counts);
            assert_eq!(counts.len(), n_series);
            assert!(
                !out.is_empty(),
                "no series had a change: the comparison would be empty"
            );
            let mut at = 0;
            for (i, y) in ys.chunks(n).enumerate() {
                let want = detect(y, pen, FLOOR);
                let k = counts[i] as usize;
                assert_eq!(&out[at..at + k], &want[..], "series {i} {pen:?}");
                at += k;
            }
            assert_eq!(at, out.len());
        }
    }

    #[test]
    fn short_or_constant_series_have_no_changes() {
        let mut with_nan: Vec<f64> = (0..100).map(|i| if i < 50 { 0.0 } else { 1.0 }).collect();
        assert_eq!(
            detect(&with_nan, Penalty::Mbic, FLOOR).len(),
            1,
            "a step, before the NaN goes in"
        );
        with_nan[10] = f64::NAN;
        let cases: [&[f64]; 5] = [&[], &[1.0], &[0.0, 1.0], &[2.5; 100], &with_nan];
        for y in cases {
            for pen in [Penalty::Mbic, Penalty::Bic] {
                assert!(detect(y, pen, FLOOR).is_empty(), "{y:?} {pen:?}");
                let (mut out, mut counts) = (Vec::new(), Vec::new());
                detect_batch(y, y.len(), pen, FLOOR, &mut out, &mut counts);
                assert!(out.is_empty(), "{y:?} {pen:?}");
                // a series of no points is no series
                assert_eq!(counts, vec![0; usize::from(!y.is_empty())], "{y:?} {pen:?}");
            }
        }
    }

    /// The penalties' logarithms (β = 3 ln n or 2 ln n, the MBIC length terms ln k) are atlas-core's port of libm's
    /// `log` (`atlas_core::ln`), not the platform's: the costs have the same bits natively and in the browser modules,
    /// where this test runs too (`scripts/test-atlas-wasm.sh`). ln 14 is one of the values where glibc's `log` and
    /// libm's differ in the last bit (`0x40051cca16d7bba7` against `…bba8`).
    #[test]
    fn changepoint_costs_take_atlas_core_ln_in_every_build() {
        use atlas_core::ln;
        const LN_14: u64 = 0x4005_1cca_16d7_bba8;
        const STEP_14: u64 = 0x4027_9e34_3cae_6354;
        assert_eq!(ln(14.0).to_bits(), LN_14);
        let mut isas = vec![Isa::Scalar];
        isas.extend(simd_isas());
        // one segment of 14 equal values: F(14) = (F(0) + β) + 0 + ln 14 = ln 14
        let flat = [2.5; 14];
        // two segments of 7 at 0 and at 10: F(14) = ((ln 7 + β) + 0) + ln 7, β = 3 ln 14
        let step: Vec<f64> = (0..14).map(|i| if i < 7 { 0.0 } else { 10.0 }).collect();
        let (l7, l14) = (ln(7.0), ln(14.0));
        assert_eq!((((l7 + 3.0 * l14) + 0.0) + l7).to_bits(), STEP_14);
        for &isa in &isas {
            for (y, cps, cost) in [(&flat[..], vec![], LN_14), (&step[..], vec![7], STEP_14)] {
                let ctx = format!("{isa} {cps:?}");
                for got in [
                    op_isa(y, Penalty::Mbic, 1, isa).unwrap(),
                    pelt_isa(y, Penalty::Mbic, 1, isa).unwrap(),
                    dust_isa(y, Penalty::Mbic, isa).unwrap(),
                ] {
                    assert_eq!(got.changepoints, cps, "{ctx}");
                    assert_eq!(got.cost.to_bits(), cost, "{ctx}: {}", got.cost);
                }
            }
        }
    }

    #[test]
    fn huge_finite_series_have_no_changes_and_do_not_panic() {
        use atlas_core::changepoint::noise_sd;
        let m = f64::MAX;
        // finite values whose differences overflow (the noise estimate is not finite), whose range overflows, or
        // whose sum does (the mean is not finite): no change, on every instruction set, and no panic
        let cases: [&[f64]; 6] = [
            &[1e308, -1e308, 1e308, -1e308],
            &[m, -m, m, -m, m, -m, m],
            &[-1e308, 0.0, 1e308],
            &[-1e308, -5e307, 0.0, 5e307, 1e308, 1e308, 1e308],
            &[1e308, 1.7e308, 1e308, 1.7e308, 1e308, 1.7e308],
            &[0.0, 0.0, 0.0, m, -m, 0.0, 0.0, 0.0],
        ];
        assert!(
            noise_sd(cases[0]).is_nan(),
            "a difference overflows: the estimate is not finite"
        );
        assert!(noise_sd(cases[1]).is_nan());
        let mut isas = vec![Isa::Scalar];
        isas.extend(simd_isas());
        for y in cases {
            for pen in [Penalty::Mbic, Penalty::Bic] {
                for &isa in &isas {
                    assert_eq!(
                        detect_isa(y, pen, FLOOR, isa).unwrap(),
                        vec![],
                        "{y:?} {pen:?} {isa}"
                    );
                    assert_eq!(
                        detect_isa(y, pen, 0.0, isa).unwrap(),
                        vec![],
                        "{y:?} {pen:?} {isa} floor 0"
                    );
                }
                // in a batch, beside a series with a change: that one is found, the huge one has none
                let mut ys: Vec<f64> = (0..y.len())
                    .map(|i| if 2 * i < y.len() { 0.0 } else { 1.0 })
                    .collect();
                ys.extend_from_slice(y);
                let (mut out, mut counts) = (Vec::new(), Vec::new());
                detect_batch(&ys, y.len(), pen, FLOOR, &mut out, &mut counts);
                assert_eq!(counts[1], 0, "{y:?} {pen:?}");
                assert_eq!(out.len(), counts[0] as usize);
            }
        }
    }

    // ------------------------------------------------------------ the instruction sets, bit for bit

    /// The lengths of the parity series, in turn: of 1 000 series, 300 of 3 points, 300 of 7, 200 of 60, 150 of 241 and
    /// 50 of 1 000.
    const LENGTHS: [usize; 20] = [
        3, 7, 60, 3, 7, 241, 3, 7, 60, 3, 7, 241, 3, 7, 60, 3, 7, 241, 60, 1000,
    ];

    /// Series `i` of the parity set, of length `n`: steps of random size with noise, logistic ramps, plateaus without
    /// noise, quantised noise and integer staircases. Every third one is rounded to halves, so that runs of equal
    /// values (and equal segment costs) give ties; a few are constant.
    fn parity_series(i: usize, n: usize, seed: &mut u64) -> Vec<f64> {
        let mut y = Vec::with_capacity(n);
        let k = i % 7;
        let scale = (1 + i % 4) as f64;
        let mut level = 0.0;
        match i % 5 {
            0 => {
                for j in 0..n {
                    if k > 0 && j % (n / (k + 1)).max(1) == 0 {
                        level = scale * normal(seed);
                    }
                    y.push(level + normal(seed));
                }
            }
            1 => {
                let centre = n as f64 * (0.2 + 0.6 * lcg(seed));
                let width = 1.0 + n as f64 * 0.05 * lcg(seed);
                for j in 0..n {
                    let x = (j as f64 - centre) / width;
                    y.push(scale / (1.0 + (-x).exp()) + 0.02 * normal(seed));
                }
            }
            2 => {
                for j in 0..n {
                    if j % (n / (k + 1)).max(1) == 0 {
                        level = (scale * normal(seed)).round();
                    }
                    y.push(level);
                }
            }
            3 => {
                for _ in 0..n {
                    y.push((scale * normal(seed)).round());
                }
            }
            _ => {
                for j in 0..n {
                    if lcg(seed) < 0.02 * k as f64 {
                        level += 1.0;
                    }
                    y.push(level + (j % 2) as f64 * (i % 2) as f64);
                }
            }
        }
        if i % 3 == 0 {
            for v in y.iter_mut() {
                *v = (*v * 2.0).round() / 2.0;
            }
        }
        y
    }

    /// The 1 000 parity series, grouped by length: `(n, ys)` with `ys` holding the series of that length row-major.
    fn parity_set() -> Vec<(usize, Vec<f64>)> {
        let mut seed = 2026u64;
        let mut groups: Vec<(usize, Vec<f64>)> = Vec::new();
        for i in 0..1000 {
            let n = LENGTHS[i % LENGTHS.len()];
            let y = parity_series(i, n, &mut seed);
            match groups.iter_mut().find(|g| g.0 == n) {
                Some(g) => g.1.extend_from_slice(&y),
                None => groups.push((n, y)),
            }
        }
        groups.sort_by_key(|g| g.0);
        assert_eq!(
            groups
                .iter()
                .map(|g| (g.0, g.1.len() / g.0))
                .collect::<Vec<_>>(),
            [(3, 300), (7, 300), (60, 200), (241, 150), (1000, 50)]
        );
        groups
    }

    /// Values a solver must survive without a change of bits: NaN, infinities, huge and tiny magnitudes, signed zeros.
    fn with_specials(mut y: Vec<f64>, seed: &mut u64) -> Vec<f64> {
        const SPECIALS: [f64; 8] = [
            f64::NAN,
            f64::INFINITY,
            f64::NEG_INFINITY,
            1e300,
            -1e300,
            1e-310,
            -0.0,
            0.0,
        ];
        for v in y.iter_mut() {
            if lcg(seed) < 0.1 {
                *v = SPECIALS[(lcg(seed) * SPECIALS.len() as f64) as usize];
            }
        }
        y
    }

    fn same_result(got: &Result, want: &Result, ctx: &str) {
        assert_eq!(
            got.cost.to_bits(),
            want.cost.to_bits(),
            "cost {ctx}: {} vs {}",
            got.cost,
            want.cost
        );
        assert_eq!(got.changepoints, want.changepoints, "changepoints {ctx}");
        assert_eq!(got.kept, want.kept, "kept {ctx}");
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

    #[test]
    fn every_isa_equals_scalar_bit_for_bit() {
        let isas = simd_isas();
        let set = parity_set();
        let mut changes = 0;
        for &(n, ref ys) in &set {
            for pen in [Penalty::Mbic, Penalty::Bic] {
                let (mut want, mut want_counts) = (Vec::new(), Vec::new());
                detect_batch_isa(ys, n, pen, FLOOR, Isa::Scalar, &mut want, &mut want_counts)
                    .unwrap();
                changes += want.len();
                for &isa in &isas {
                    let (mut got, mut counts) = (Vec::new(), Vec::new());
                    detect_batch_isa(ys, n, pen, FLOOR, isa, &mut got, &mut counts).unwrap();
                    assert_eq!(counts, want_counts, "{isa} n {n} {pen:?}: counts");
                    assert_eq!(got, want, "{isa} n {n} {pen:?}: changes");
                }
                for (i, y) in ys.chunks(n).enumerate() {
                    // op, and pelt on series that barely prune, take O(n²): one series in 5 of 1 000 points
                    let all = n < 1000 || i % 5 == 0;
                    // minimum segments 0 to 3 (with 0, t is a candidate of its own step)
                    let minseg = i % 4;
                    let want_dust = dust_isa(y, pen, Isa::Scalar).unwrap();
                    let want_pelt = all.then(|| pelt_isa(y, pen, minseg, Isa::Scalar).unwrap());
                    let want_op = all.then(|| op_isa(y, pen, minseg, Isa::Scalar).unwrap());
                    for &isa in &isas {
                        let ctx = format!("{isa} n {n} series {i} {pen:?} minseg {minseg}");
                        same_result(
                            &dust_isa(y, pen, isa).unwrap(),
                            &want_dust,
                            &format!("dust {ctx}"),
                        );
                        if let Some(want_pelt) = &want_pelt {
                            same_result(
                                &pelt_isa(y, pen, minseg, isa).unwrap(),
                                want_pelt,
                                &format!("pelt {ctx}"),
                            );
                        }
                        if let Some(want_op) = &want_op {
                            same_result(
                                &op_isa(y, pen, minseg, isa).unwrap(),
                                want_op,
                                &format!("op {ctx}"),
                            );
                        }
                    }
                }
            }
        }
        assert!(
            changes > 1000,
            "only {changes} changes: the comparison would be weak"
        );
    }

    #[test]
    fn every_isa_equals_scalar_on_invalid_values() {
        let isas = simd_isas();
        let mut seed = 99u64;
        for i in 0..200 {
            let n = [7, 9, 60, 121][i % 4];
            let y = with_specials(parity_series(i, n, &mut seed), &mut seed);
            for pen in [Penalty::Mbic, Penalty::Bic] {
                let minseg = 1 + i % 2;
                let want = (
                    op_isa(&y, pen, minseg, Isa::Scalar).unwrap(),
                    pelt_isa(&y, pen, minseg, Isa::Scalar).unwrap(),
                    dust_isa(&y, pen, Isa::Scalar).unwrap(),
                    detect_isa(&y, pen, FLOOR, Isa::Scalar).unwrap(),
                );
                for &isa in &isas {
                    let ctx = format!("{isa} series {i} {pen:?}");
                    same_result(
                        &op_isa(&y, pen, minseg, isa).unwrap(),
                        &want.0,
                        &format!("op {ctx}"),
                    );
                    same_result(
                        &pelt_isa(&y, pen, minseg, isa).unwrap(),
                        &want.1,
                        &format!("pelt {ctx}"),
                    );
                    same_result(
                        &dust_isa(&y, pen, isa).unwrap(),
                        &want.2,
                        &format!("dust {ctx}"),
                    );
                    assert_eq!(
                        detect_isa(&y, pen, FLOOR, isa).unwrap(),
                        want.3,
                        "detect {ctx}"
                    );
                }
            }
        }
    }

    #[test]
    fn scalar_and_lanes_equal_the_e1_port() {
        let set = parity_set();
        let mut seed = 5u64;
        let mut isas = vec![Isa::Scalar];
        isas.extend(simd_isas());
        for &(n, ref ys) in &set {
            for (i, y) in ys.chunks(n).enumerate() {
                // the E1 solvers take a logarithm per candidate: one in 3 of 241 points, one in 10 of 1 000
                if (n == 241 && i % 3 != 0) || (n == 1000 && i % 10 != 0) {
                    continue;
                }
                let y = if i % 10 == 9 {
                    with_specials(y.to_vec(), &mut seed)
                } else {
                    y.to_vec()
                };
                for pen in [Penalty::Mbic, Penalty::Bic] {
                    let minseg = i % 3;
                    let want = (
                        e1::op(&y, pen, minseg),
                        e1::pelt(&y, pen, minseg),
                        e1::dust(&y, pen),
                    );
                    for &isa in &isas {
                        let ctx = format!("{isa} n {n} series {i} {pen:?} minseg {minseg}");
                        same_result(
                            &op_isa(&y, pen, minseg, isa).unwrap(),
                            &want.0,
                            &format!("op {ctx}"),
                        );
                        same_result(
                            &pelt_isa(&y, pen, minseg, isa).unwrap(),
                            &want.1,
                            &format!("pelt {ctx}"),
                        );
                        same_result(
                            &dust_isa(&y, pen, isa).unwrap(),
                            &want.2,
                            &format!("dust {ctx}"),
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn default_isa_is_the_best() {
        let mut seed = 3u64;
        let y = parity_series(5, 241, &mut seed);
        let best = Isa::detect_best();
        for pen in [Penalty::Mbic, Penalty::Bic] {
            same_result(&op(&y, pen, 2), &op_isa(&y, pen, 2, best).unwrap(), "op");
            same_result(
                &pelt(&y, pen, 2),
                &pelt_isa(&y, pen, 2, best).unwrap(),
                "pelt",
            );
            same_result(&dust(&y, pen), &dust_isa(&y, pen, best).unwrap(), "dust");
            assert_eq!(
                detect(&y, pen, FLOOR),
                detect_isa(&y, pen, FLOOR, best).unwrap()
            );
            let (mut a, mut ca, mut b, mut cb) = (Vec::new(), Vec::new(), Vec::new(), Vec::new());
            detect_batch(&y, 241, pen, FLOOR, &mut a, &mut ca);
            detect_batch_isa(&y, 241, pen, FLOOR, best, &mut b, &mut cb).unwrap();
            assert_eq!((a, ca), (b, cb));
        }
    }

    #[test]
    fn unavailable_isa_is_refused() {
        let y = [0.0, 0.0, 1.0, 1.0];
        for isa in Isa::ALL.into_iter().filter(|i| !i.is_available()) {
            let pen = Penalty::Mbic;
            assert!(matches!(op_isa(&y, pen, 1, isa), Err(Error::Unavailable(i)) if i == isa));
            assert!(matches!(pelt_isa(&y, pen, 1, isa), Err(Error::Unavailable(i)) if i == isa));
            assert!(matches!(dust_isa(&y, pen, isa), Err(Error::Unavailable(i)) if i == isa));
            assert_eq!(
                detect_isa(&y, pen, FLOOR, isa),
                Err(Error::Unavailable(isa))
            );
            // the outputs are left as they were
            let (mut out, mut counts) = (
                vec![Change {
                    at: 1,
                    from: 1,
                    to: 1,
                }],
                vec![7u32],
            );
            assert_eq!(
                detect_batch_isa(&y, 4, pen, FLOOR, isa, &mut out, &mut counts),
                Err(Error::Unavailable(isa))
            );
            assert_eq!((out.len(), counts), (1, vec![7]));
        }
    }

    /// The scalar solvers of `src/changepoint/mod.rs` as task E1 ported them from PhosKinTime v0.8.0, unchanged but
    /// for rustfmt and the result type: a logarithm per candidate, `f64::max`, and `Vec<usize>` candidates.
    #[allow(clippy::needless_range_loop)]
    mod e1 {
        use atlas_core::changepoint::{Penalty, Result};

        struct Prefix {
            s1: Vec<f64>,
            s2: Vec<f64>,
        }

        impl Prefix {
            fn new(y: &[f64]) -> Self {
                let mut s1 = Vec::with_capacity(y.len() + 1);
                let mut s2 = Vec::with_capacity(y.len() + 1);
                let (mut a, mut b) = (0.0, 0.0);
                s1.push(0.0);
                s2.push(0.0);
                for &v in y {
                    a += v;
                    b += v * v;
                    s1.push(a);
                    s2.push(b);
                }
                Prefix { s1, s2 }
            }
            fn cost(&self, s: usize, t: usize) -> (f64, f64) {
                let n = (t - s) as f64;
                let a = self.s1[t] - self.s1[s];
                let m = a / n;
                ((self.s2[t] - self.s2[s] - a * m).max(0.0), m)
            }
        }

        fn beta(pen: Penalty, n: usize) -> f64 {
            let ln = atlas_core::ln(n.max(2) as f64);
            match pen {
                Penalty::Mbic => 3.0 * ln,
                Penalty::Bic => 2.0 * ln,
            }
        }

        fn seg(pen: Penalty, len: usize) -> f64 {
            match pen {
                Penalty::Mbic => atlas_core::ln(len as f64),
                Penalty::Bic => 0.0,
            }
        }

        fn backtrack(last: &[usize], n: usize) -> Vec<usize> {
            let mut cps = Vec::new();
            let mut t = n;
            while t > 0 {
                let s = last[t];
                if s > 0 {
                    cps.push(s);
                }
                t = s;
            }
            cps.reverse();
            cps
        }

        pub fn op(y: &[f64], pen: Penalty, minseg: usize) -> Result {
            let n = y.len();
            let p = Prefix::new(y);
            let b = beta(pen, n);
            let mut f = vec![f64::INFINITY; n + 1];
            let mut last = vec![0usize; n + 1];
            f[0] = -b;
            let mut kept = 0u64;
            for t in minseg..=n {
                let (mut best, mut arg) = (f64::INFINITY, 0);
                for s in 0..=(t - minseg) {
                    if s != 0 && s < minseg {
                        continue;
                    }
                    kept += 1;
                    let v = f[s] + b + p.cost(s, t).0 + seg(pen, t - s);
                    if v < best {
                        best = v;
                        arg = s;
                    }
                }
                f[t] = best;
                last[t] = arg;
            }
            Result {
                changepoints: backtrack(&last, n),
                cost: f[n],
                kept,
            }
        }

        pub fn pelt(y: &[f64], pen: Penalty, minseg: usize) -> Result {
            let n = y.len();
            let p = Prefix::new(y);
            let b = beta(pen, n);
            let k = match pen {
                Penalty::Mbic => -atlas_core::ln(n.max(2) as f64),
                Penalty::Bic => 0.0,
            };
            let mut f = vec![f64::INFINITY; n + 1];
            let mut last = vec![0usize; n + 1];
            f[0] = -b;
            let mut cand: Vec<usize> = vec![0];
            let mut kept = 0u64;
            for t in minseg..=n {
                let (mut best, mut arg) = (f64::INFINITY, 0);
                for &s in &cand {
                    if t - s < minseg {
                        continue;
                    }
                    let v = f[s] + b + p.cost(s, t).0 + seg(pen, t - s);
                    if v < best {
                        best = v;
                        arg = s;
                    }
                }
                f[t] = best;
                last[t] = arg;
                kept += cand.len() as u64;
                cand.retain(|&s| {
                    t - s < minseg || f[s] + p.cost(s, t).0 + seg(pen, t - s) + k <= f[t]
                });
                if t + minseg <= n && t >= minseg {
                    cand.push(t);
                }
            }
            Result {
                changepoints: backtrack(&last, n),
                cost: f[n],
                kept,
            }
        }

        pub fn dust(y: &[f64], pen: Penalty) -> Result {
            let n = y.len();
            let p = Prefix::new(y);
            let b = beta(pen, n);
            let mut f = vec![f64::INFINITY; n + 1];
            let mut last = vec![0usize; n + 1];
            f[0] = -b;
            let mut cand: Vec<usize> = vec![0];
            let mut next: Vec<usize> = Vec::new();
            let mut kept = 0u64;
            for t in 1..=n {
                let (mut best, mut arg) = (f64::INFINITY, 0);
                for &s in &cand {
                    let v = f[s] + b + p.cost(s, t).0 + seg(pen, t - s);
                    if v < best {
                        best = v;
                        arg = s;
                    }
                }
                f[t] = best;
                last[t] = arg;
                kept += cand.len() as u64;
                next.clear();
                let m = cand.len();
                for i in 0..m {
                    let s = cand[i];
                    let (v_s, m_s) = p.cost(s, t);
                    let ns = (t - s) as f64;
                    let r2 = (f[t] - f[s] - v_s) / ns;
                    if r2 < 0.0 {
                        continue;
                    }
                    let rad = r2.sqrt();
                    if let Some(&r) = next.last() {
                        let c = match pen {
                            Penalty::Mbic => atlas_core::ln(((t - r) as f64) / ((t - s) as f64)),
                            Penalty::Bic => 0.0,
                        };
                        let (v_rs, m_rs) = p.cost(r, s);
                        let nrs = (s - r) as f64;
                        let q = (f[s] - f[r] - c - v_rs) / nrs;
                        if q > 0.0 && (m_s - m_rs).abs() + rad < q.sqrt() {
                            continue;
                        }
                    }
                    if i + 1 < m {
                        let r = cand[i + 1];
                        let (v_sr, m_sr) = p.cost(s, r);
                        let nsr = (r - s) as f64;
                        let q = (f[r] - f[s] - v_sr) / nsr;
                        let w = q.max(0.0).sqrt();
                        if (m_s - m_sr).abs() - rad > w {
                            continue;
                        }
                    }
                    next.push(s);
                }
                next.push(t);
                std::mem::swap(&mut cand, &mut next);
            }
            Result {
                changepoints: backtrack(&last, n),
                cost: f[n],
                kept,
            }
        }
    }
}
