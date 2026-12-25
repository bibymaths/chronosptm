//! Every available instruction set against the scalar kernels, bit for bit (`f32::to_bits`), and the scalar
//! kernels against a naive straight-line reading of `atlas/FORMAT.md` written separately below.
//!
//! Inputs are seeded (SplitMix64): ties (repeated candidates, quantised distances), pairs that are not
//! comparable, unknown noise, very short and very long overlaps, partial blocks of 8, k larger than the
//! candidates, signed zeros, and, for the instruction-set parity only, invalid values (NaN, infinities, huge
//! values, reversed ranges).
//!
//! On wasm32 the same tests run under wasm-bindgen-test in Node, once per build: scalar, `+simd128` and
//! `+simd128,+relaxed-simd`.
//!
//! Adapted from alignwave (https://github.com/bibymaths/alignwave), commit 6efffdedec4e36e7e1b41f4ee7a652b83284ed32,
//! crates/alignwave-core/tests/kernel_simd.rs: the SplitMix64 generator `Rng`. MIT licence, Copyright (c) 2026 Abhinav Mishra: atlas/LICENSES/alignwave.txt.

// The naive reference is written as FORMAT.md reads, not as clippy prefers.
#![allow(
    clippy::needless_range_loop,
    clippy::assign_op_pattern,
    clippy::neg_cmp_op_on_partial_ord
)]

use atlas_core::*;
#[cfg(target_arch = "wasm32")]
use wasm_bindgen_test::wasm_bindgen_test as test;

// ---------------------------------------------------------------- helpers

/// SplitMix64.
struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    /// Uniform in `0..n`.
    fn below(&mut self, n: usize) -> usize {
        (self.next() % n as u64) as usize
    }
    /// Uniform in `[0, 1)`.
    fn unit(&mut self) -> f32 {
        (self.next() >> 40) as f32 / (1u64 << 24) as f32
    }
    fn range(&mut self, lo: f32, hi: f32) -> f32 {
        lo + (hi - lo) * self.unit()
    }
    fn chance(&mut self, p: f32) -> bool {
        self.unit() < p
    }
    fn pick<T: Copy>(&mut self, xs: &[T]) -> T {
        xs[self.below(xs.len())]
    }
}

fn simd_isas() -> Vec<Isa> {
    Isa::available()
        .into_iter()
        .filter(|&i| i != Isa::Scalar)
        .collect()
}

/// Panics at the first element whose bits differ.
fn assert_bits(got: &[f32], want: &[f32], ctx: &str) {
    assert_eq!(got.len(), want.len(), "length {ctx}");
    for (i, (g, w)) in got.iter().zip(want).enumerate() {
        assert_eq!(
            g.to_bits(),
            w.to_bits(),
            "element {i}: {g:e} vs {w:e} ({ctx})"
        );
    }
}

fn assert_pairs(got: &[(u32, f32)], want: &[(u32, f32)], ctx: &str) {
    let g: Vec<(u32, u32)> = got.iter().map(|&(r, d)| (r, d.to_bits())).collect();
    let w: Vec<(u32, u32)> = want.iter().map(|&(r, d)| (r, d.to_bits())).collect();
    assert_eq!(g, w, "{ctx}");
}

/// A valid curve: finite, strictly increasing float32 times, 2..=12 knots.
fn curve(rng: &mut Rng) -> (Vec<f32>, Vec<f32>) {
    let n = if rng.chance(0.2) {
        2
    } else {
        2 + rng.below(11)
    };
    let mut t = match rng.below(5) {
        0 => 0.0,
        1 => -0.0,
        2 => rng.range(-60.0, 60.0),
        3 => rng.range(0.0, 5.0).floor(),
        _ => rng.range(0.0, 20000.0),
    };
    let scale = rng.pick(&[0.01f32, 0.5, 5.0, 60.0, 2000.0]);
    let mut times = Vec::with_capacity(n);
    let mut values = Vec::with_capacity(n);
    for _ in 0..n {
        times.push(t);
        let step = if rng.chance(0.3) {
            scale
        } else {
            rng.range(0.01, 1.0) * scale
        };
        let next = t + step;
        t = if next > t { next } else { t.next_up() };
        values.push(match rng.below(6) {
            0 => 0.0,
            1 => -0.0,
            2 => rng.range(-3.0, 3.0).round(),
            _ => rng.range(-3.0, 3.0),
        });
    }
    if rng.chance(0.05) {
        let v = values[0];
        values.iter_mut().for_each(|x| *x = v);
    }
    (times, values)
}

/// Strictly increasing (after the f32 rounding in `curve`).
fn valid(times: &[f32]) -> bool {
    times.windows(2).all(|w| w[0] < w[1]) && times.iter().all(|t| t.is_finite())
}

/// Columns of a candidate set.
struct Set {
    r: usize,
    rows: Vec<f32>,
    t0: Vec<f32>,
    t1: Vec<f32>,
    noise: Vec<f32>,
}

impl Set {
    fn new(r: usize) -> Set {
        Set {
            r,
            rows: Vec::new(),
            t0: Vec::new(),
            t1: Vec::new(),
            noise: Vec::new(),
        }
    }
    fn push(&mut self, row: &[f32], t0: f32, t1: f32, noise: f32) {
        assert_eq!(row.len(), self.r);
        self.rows.extend_from_slice(row);
        self.t0.push(t0);
        self.t1.push(t1);
        self.noise.push(noise);
    }
    fn push_curve(&mut self, times: &[f32], values: &[f32], noise: f32) {
        let mut row = vec![0.0; self.r];
        resample(times, values, self.r, Isa::Scalar, &mut row).unwrap();
        self.push(&row, times[0], times[times.len() - 1], noise);
    }
    fn len(&self) -> usize {
        self.t0.len()
    }
    fn view(&self) -> CurveSet<'_> {
        CurveSet {
            r: self.r,
            rows: &self.rows,
            t0: &self.t0,
            t1: &self.t1,
            noise: &self.noise,
        }
    }
}

fn noise(rng: &mut Rng) -> f32 {
    if rng.chance(0.2) {
        f32::NAN
    } else {
        let x = rng.range(0.01, 2.0);
        rng.pick(&[0.05f32, 0.1, 0.25, 1.0, x])
    }
}

/// A query and candidates around it: copies of the query (ties), sub-ranges of every length (short and long
/// overlaps, at and around `min_overlap`), ranges outside it, and unrelated curves.
fn scene(rng: &mut Rng, r: usize, n: usize) -> (Set, usize) {
    let mut set = Set::new(r);
    let (qt, qv) = curve(rng);
    let qn = noise(rng);
    set.push_curve(&qt, &qv, qn);
    let (q0, q1) = (qt[0], qt[qt.len() - 1]);
    while set.len() < n {
        match rng.below(6) {
            0 => {
                // a copy of an earlier candidate: equal distances
                let i = rng.below(set.len());
                let row = set.rows[i * r..(i + 1) * r].to_vec();
                let (t0, t1, nz) = (set.t0[i], set.t1[i], set.noise[i]);
                set.push(&row, t0, t1, if rng.chance(0.5) { nz } else { noise(rng) });
            }
            1 | 2 => {
                // a sub-range or an overhang of the query's range
                let span = q1 - q0;
                let (x, y) = (rng.range(-0.5, 1.0), rng.range(0.0, 1.5));
                let a = q0 + span * rng.pick(&[0.0f32, 0.0, 0.25, 0.5, x]);
                let len = span * rng.pick(&[0.5f32, 0.49, 0.51, 1.0, 0.01, 2.0, y]);
                let b = a + len;
                if !(b > a) {
                    continue;
                }
                let k = 2 + rng.below(6);
                let times: Vec<f32> = (0..k)
                    .map(|j| a + (b - a) * (j as f32 / (k - 1) as f32))
                    .collect();
                if !valid(&times) {
                    continue;
                }
                let values: Vec<f32> = (0..k).map(|_| rng.range(-3.0, 3.0)).collect();
                set.push_curve(&times, &values, noise(rng));
            }
            3 => {
                // entirely outside
                let span = (q1 - q0).max(1.0);
                let a = if rng.chance(0.5) {
                    q1 + span * rng.range(0.0, 2.0)
                } else {
                    q0 - span * 3.0
                };
                let times = [a, a + span];
                if !valid(&times) {
                    continue;
                }
                set.push_curve(
                    &times,
                    &[rng.range(-1.0, 1.0), rng.range(-1.0, 1.0)],
                    noise(rng),
                );
            }
            _ => {
                let (t, v) = curve(rng);
                set.push_curve(&t, &v, noise(rng));
            }
        }
    }
    let qi = rng.below(set.len().min(2));
    (set, qi)
}

// ---------------------------------------------------------------- naive FORMAT.md

mod naive {
    use super::Curve;

    fn canon(x: f32) -> f32 {
        if x.is_nan() {
            f32::NAN
        } else {
            x
        }
    }

    pub fn resample(times: &[f32], values: &[f32], r: usize) -> Vec<f32> {
        let n = times.len();
        let (t0, t1) = (times[0], times[n - 1]);
        let mut out = Vec::new();
        for i in 0..r {
            let f = i as f32 / (r - 1) as f32;
            let g = (t0 + (t1 - t0) * f).clamp(t0, t1);
            let mut j = 0;
            for jj in 0..=n - 2 {
                if times[jj] <= g {
                    j = jj;
                }
            }
            let w = (g - times[j]) / (times[j + 1] - times[j]);
            out.push(canon(values[j] + (values[j + 1] - values[j]) * w));
        }
        out
    }

    fn row_value(row: &[f32], t0: f32, t1: f32, t: f32) -> f32 {
        let r = row.len();
        let p = ((t - t0) / (t1 - t0)) * (r - 1) as f32;
        let i = p.floor().clamp(0.0, (r - 2) as f32);
        let w = p - i;
        let ii = i as usize;
        row[ii] + (row[ii + 1] - row[ii]) * w
    }

    fn grid(q: &Curve, c: &Curve, s: usize, min_overlap: f32) -> Option<Vec<f32>> {
        let lo = q.t0.max(c.t0);
        let hi = q.t1.min(c.t1);
        if !(hi > lo && (hi - lo) >= min_overlap * (q.t1 - q.t0)) {
            return None;
        }
        Some(
            (0..s)
                .map(|k| lo + (hi - lo) * (k as f32 / (s - 1) as f32))
                .collect(),
        )
    }

    pub fn distance(q: &Curve, c: &Curve, s: usize, min_overlap: f32, scaled: bool) -> f32 {
        let Some(t) = grid(q, c, s, min_overlap) else {
            return f32::NAN;
        };
        let mut acc = 0.0f32;
        for &tk in &t {
            let a = row_value(q.row, q.t0, q.t1, tk);
            let b = row_value(c.row, c.t0, c.t1, tk);
            acc = acc + (a - b) * (a - b);
        }
        let rms = (acc / s as f32).sqrt();
        canon(if scaled {
            rms / (q.noise * q.noise + c.noise * c.noise).sqrt()
        } else {
            rms
        })
    }

    pub fn frechet(
        q: &Curve,
        c: &Curve,
        s: usize,
        min_overlap: f32,
        scaled: bool,
        time_scale: f32,
    ) -> f32 {
        let Some(t) = grid(q, c, s, min_overlap) else {
            return f32::NAN;
        };
        let (sq, sc) = if scaled {
            (q.noise, c.noise)
        } else {
            (1.0, 1.0)
        };
        let x: Vec<f32> = t
            .iter()
            .map(|&tk| row_value(q.row, q.t0, q.t1, tk) / sq)
            .collect();
        let y: Vec<f32> = t
            .iter()
            .map(|&tk| row_value(c.row, c.t0, c.t1, tk) / sc)
            .collect();
        let tt: Vec<f32> = t.iter().map(|&tk| tk / time_scale).collect();
        let d = |i: usize, j: usize| {
            ((tt[i] - tt[j]) * (tt[i] - tt[j]) + (x[i] - y[j]) * (x[i] - y[j])).sqrt()
        };
        let mut cc = vec![vec![0.0f32; s]; s];
        for i in 0..s {
            for j in 0..s {
                cc[i][j] = match (i, j) {
                    (0, 0) => d(0, 0),
                    (0, _) => cc[0][j - 1].max(d(0, j)),
                    (_, 0) => cc[i - 1][0].max(d(i, 0)),
                    _ => cc[i - 1][j]
                        .min(cc[i - 1][j - 1])
                        .min(cc[i][j - 1])
                        .max(d(i, j)),
                };
            }
        }
        canon(cc[s - 1][s - 1])
    }

    pub fn top_k(d: &[f32], k: usize, excluded: &dyn Fn(u32) -> bool) -> Vec<(u32, f32)> {
        let mut v: Vec<(u32, f32)> = d
            .iter()
            .enumerate()
            .map(|(i, &x)| (i as u32, x))
            .filter(|&(i, x)| !x.is_nan() && !excluded(i))
            .collect();
        v.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap().then(a.0.cmp(&b.0)));
        v.truncate(k);
        v
    }
}

// ---------------------------------------------------------------- tests

#[test]
fn isa_api() {
    let av = Isa::available();
    assert_eq!(av[0], Isa::Scalar);
    assert!(av.contains(&Isa::detect_best()));
    for isa in Isa::ALL {
        assert_eq!(Isa::from_name(isa.name()), Some(isa));
        assert_eq!(Isa::from_code(isa.code()), Some(isa));
    }
    assert_eq!(Isa::from_code(5), None);
    assert_eq!([0, 1, 2, 3, 4], Isa::ALL.map(|i| i.code()));
    #[cfg(target_arch = "x86_64")]
    assert_eq!(
        Isa::Avx2.is_available(),
        std::is_x86_feature_detected!("avx2")
    );
    #[cfg(target_arch = "aarch64")]
    assert_eq!(
        Isa::Neon.is_available(),
        std::arch::is_aarch64_feature_detected!("neon")
    );
    #[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
    assert!(av.contains(&Isa::Simd128));
    #[cfg(all(target_arch = "wasm32", target_feature = "relaxed-simd"))]
    assert_eq!(Isa::detect_best(), Isa::Relaxed);
    #[cfg(all(target_arch = "wasm32", not(target_feature = "simd128")))]
    assert_eq!(av, vec![Isa::Scalar]);
}

#[test]
fn errors() {
    let t = [0.0f32, 1.0, 2.0];
    let v = [0.0f32, 1.0, 0.0];
    let mut out = vec![0.0; 64];
    for r in [0, 8, 24, 40] {
        let mut o = vec![0.0; r];
        assert_eq!(
            resample(&t, &v, r, Isa::Scalar, &mut o),
            Err(Error::Resolution(r))
        );
    }
    assert!(matches!(
        resample(&t, &v[..2], 64, Isa::Scalar, &mut out),
        Err(Error::Length { .. })
    ));
    assert!(matches!(
        resample(&t, &v, 64, Isa::Scalar, &mut out[..32]),
        Err(Error::Length { .. })
    ));
    assert_eq!(
        resample(&t[..1], &v[..1], 64, Isa::Scalar, &mut out),
        Err(Error::TooFewKnots(1))
    );
    assert_eq!(
        resample(&[0.0, 0.0, 1.0], &v, 64, Isa::Scalar, &mut out),
        Err(Error::Times)
    );
    assert_eq!(
        resample(&[0.0, f32::NAN, 1.0], &v, 64, Isa::Scalar, &mut out),
        Err(Error::Times)
    );
    assert_eq!(
        resample(&[0.0, 1.0, f32::INFINITY], &v, 64, Isa::Scalar, &mut out),
        Err(Error::Times)
    );

    let mut set = Set::new(16);
    set.push_curve(&t, &v, 0.1);
    set.push_curve(&t, &v, 0.2);
    let q = set.view().curve(0);
    let p = Params {
        s: 16,
        min_overlap: 0.5,
        scaled: true,
    };
    let mut d = vec![0.0; 2];
    assert!(distances(q, &set.view(), &p, Isa::Scalar, &mut d).is_ok());
    assert_eq!(
        distances(q, &set.view(), &Params { s: 8, ..p }, Isa::Scalar, &mut d),
        Err(Error::Grid(8))
    );
    assert!(matches!(
        distances(q, &set.view(), &p, Isa::Scalar, &mut d[..1]),
        Err(Error::Length { .. })
    ));
    let short = CurveSet {
        rows: &set.rows[..20],
        ..set.view()
    };
    assert!(matches!(
        distances(q, &short, &p, Isa::Scalar, &mut d),
        Err(Error::Length { .. })
    ));
    let qbad = Curve {
        row: &set.rows[..15],
        ..q
    };
    assert!(matches!(
        distances(qbad, &set.view(), &p, Isa::Scalar, &mut d),
        Err(Error::Length { .. })
    ));
    for ts in [0.0, -1.0, f32::NAN, f32::INFINITY] {
        assert!(matches!(
            frechet_time(q, &set.view(), &p, ts, Isa::Scalar, &mut d),
            Err(Error::TimeScale(_))
        ));
    }
    for isa in Isa::ALL.into_iter().filter(|i| !i.is_available()) {
        assert_eq!(
            distances(q, &set.view(), &p, isa, &mut d),
            Err(Error::Unavailable(isa))
        );
        assert_eq!(top_k(&d, 1, |_| false, isa), Err(Error::Unavailable(isa)));
        assert_eq!(
            resample(&t, &v, 64, isa, &mut out),
            Err(Error::Unavailable(isa))
        );
    }
    assert!(Error::Times.code() > 0);
}

#[test]
fn resample_matches_naive_and_scalar() {
    let mut rng = Rng(0x5EED_0001);
    for case in 0..600 {
        let (t, v) = curve(&mut rng);
        let r = rng.pick(&[16usize, 32, 48, 64, 128]);
        let mut want = vec![0.0; r];
        resample(&t, &v, r, Isa::Scalar, &mut want).unwrap();
        assert_bits(
            &want,
            &naive::resample(&t, &v, r),
            &format!("naive case {case} r {r}"),
        );
        for isa in simd_isas() {
            let mut got = vec![1.0; r];
            resample(&t, &v, r, isa, &mut got).unwrap();
            assert_bits(&got, &want, &format!("{isa} case {case} r {r}"));
        }
    }
}

#[test]
fn resample_invalid_values_parity() {
    let mut rng = Rng(0x5EED_0002);
    let specials = [
        f32::NAN,
        f32::INFINITY,
        f32::NEG_INFINITY,
        1e30,
        -1e38,
        f32::MIN_POSITIVE / 8.0,
        -0.0,
    ];
    for case in 0..200 {
        let (t, mut v) = curve(&mut rng);
        for x in v.iter_mut() {
            if rng.chance(0.3) {
                *x = rng.pick(&specials);
            }
        }
        let mut want = vec![0.0; 32];
        resample(&t, &v, 32, Isa::Scalar, &mut want).unwrap();
        for isa in simd_isas() {
            let mut got = vec![0.0; 32];
            resample(&t, &v, 32, isa, &mut got).unwrap();
            assert_bits(&got, &want, &format!("{isa} case {case}"));
        }
    }
}

fn check_scene(
    set: &Set,
    qi: usize,
    p: &Params,
    ts: f32,
    frechet: bool,
    naive_too: bool,
    ctx: &str,
) {
    let view = set.view();
    let q = view.curve(qi);
    let n = set.len();
    let mut want = vec![0.0; n];
    if frechet {
        frechet_time(q, &view, p, ts, Isa::Scalar, &mut want).unwrap();
    } else {
        distances(q, &view, p, Isa::Scalar, &mut want).unwrap();
    }
    if naive_too {
        let nv: Vec<f32> = (0..n)
            .map(|i| {
                let c = view.curve(i);
                if frechet {
                    naive::frechet(&q, &c, p.s, p.min_overlap, p.scaled, ts)
                } else {
                    naive::distance(&q, &c, p.s, p.min_overlap, p.scaled)
                }
            })
            .collect();
        assert_bits(&want, &nv, &format!("scalar vs naive {ctx}"));
    }
    for isa in simd_isas() {
        let mut got = vec![-7.0; n];
        if frechet {
            frechet_time(q, &view, p, ts, isa, &mut got).unwrap();
        } else {
            distances(q, &view, p, isa, &mut got).unwrap();
        }
        assert_bits(&got, &want, &format!("{isa} {ctx}"));
    }
}

fn params(rng: &mut Rng) -> Params {
    let x = rng.unit();
    Params {
        s: rng.pick(&[16usize, 32, 48]),
        min_overlap: rng.pick(&[0.0f32, 0.25, 0.5, 0.5, 1.0, x]),
        scaled: rng.chance(0.5),
    }
}

#[test]
fn distances_parity_and_naive() {
    let mut rng = Rng(0x5EED_0003);
    let mut comparable = 0usize;
    let mut total = 0usize;
    for case in 0..250 {
        let r = rng.pick(&[16usize, 32, 64]);
        let n = 1 + rng.below(70);
        let (set, qi) = scene(&mut rng, r, n);
        let p = params(&mut rng);
        check_scene(
            &set,
            qi,
            &p,
            1.0,
            false,
            true,
            &format!("case {case} {p:?}"),
        );
        let mut d = vec![0.0; set.len()];
        distances(set.view().curve(qi), &set.view(), &p, Isa::Scalar, &mut d).unwrap();
        comparable += d.iter().filter(|x| !x.is_nan()).count();
        total += d.len();
    }
    // the scenes mix comparable and non-comparable pairs
    assert!(
        comparable > total / 5 && comparable < total,
        "{comparable} of {total} comparable"
    );
}

#[test]
fn frechet_parity_and_naive() {
    let mut rng = Rng(0x5EED_0004);
    for case in 0..120 {
        let r = rng.pick(&[16usize, 32, 64]);
        let n = 1 + rng.below(40);
        let (set, qi) = scene(&mut rng, r, n);
        let p = params(&mut rng);
        let x = rng.range(0.1, 100.0);
        let ts = rng.pick(&[1.0f32, 10.0, 60.0, 0.5, x]);
        check_scene(
            &set,
            qi,
            &p,
            ts,
            true,
            true,
            &format!("case {case} {p:?} ts {ts}"),
        );
    }
}

/// Values no valid curve has: NaN and infinite rows, huge values (overflow in the squares), reversed and empty
/// ranges, NaN times, zero and negative noise. The kernels need not mean anything here, only agree.
#[test]
fn invalid_inputs_parity() {
    let mut rng = Rng(0x5EED_0005);
    let specials = [
        f32::NAN,
        f32::INFINITY,
        f32::NEG_INFINITY,
        3e38,
        -3e38,
        1e20,
        f32::MIN_POSITIVE / 4.0,
        -0.0,
        0.0,
    ];
    for case in 0..150 {
        let r = rng.pick(&[16usize, 32]);
        let n = 1 + rng.below(30);
        let (mut set, qi) = scene(&mut rng, r, n);
        for x in set.rows.iter_mut() {
            if rng.chance(0.05) {
                *x = rng.pick(&specials);
            }
        }
        for i in 0..set.len() {
            match rng.below(10) {
                0 => set.t0[i] = rng.pick(&specials),
                1 => set.t1[i] = rng.pick(&specials),
                2 => std::mem::swap(&mut set.t0[i], &mut set.t1[i]),
                3 => set.t1[i] = set.t0[i],
                4 => set.noise[i] = rng.pick(&[0.0f32, -0.0, -1.0, f32::INFINITY]),
                _ => {}
            }
        }
        let p = Params {
            min_overlap: rng.pick(&[0.5f32, f32::NAN, -1.0, f32::INFINITY]),
            ..params(&mut rng)
        };
        let ts = rng.pick(&[1.0f32, 1e-30, 1e30]);
        check_scene(
            &set,
            qi,
            &p,
            ts,
            false,
            false,
            &format!("distances case {case}"),
        );
        check_scene(
            &set,
            qi,
            &p,
            ts,
            true,
            false,
            &format!("frechet case {case}"),
        );
    }
}

#[test]
fn large_set_parity() {
    let mut rng = Rng(0x5EED_0006);
    let (set, qi) = scene(&mut rng, 64, 1203);
    let p = Params {
        s: 32,
        min_overlap: 0.5,
        scaled: false,
    };
    check_scene(&set, qi, &p, 1.0, false, true, "large distances");
    check_scene(
        &set,
        qi,
        &Params { scaled: true, ..p },
        1.0,
        false,
        true,
        "large distances scaled",
    );
    check_scene(
        &set,
        qi,
        &Params { s: 16, ..p },
        30.0,
        true,
        false,
        "large frechet",
    );
    let mut d = vec![0.0; set.len()];
    distances(set.view().curve(qi), &set.view(), &p, Isa::Scalar, &mut d).unwrap();
    for k in [1, 20, 2000] {
        let want = top_k(&d, k, |r| r == qi as u32, Isa::Scalar).unwrap();
        assert_pairs(
            &want,
            &naive::top_k(&d, k, &|r| r == qi as u32),
            &format!("naive k {k}"),
        );
        for isa in simd_isas() {
            assert_pairs(
                &top_k(&d, k, |r| r == qi as u32, isa).unwrap(),
                &want,
                &format!("{isa} k {k}"),
            );
        }
    }
}

#[test]
fn top_k_parity_and_naive() {
    let mut rng = Rng(0x5EED_0007);
    for case in 0..800 {
        let n = rng.below(90);
        let levels = rng.pick(&[2usize, 5, 50, 1_000_000]);
        let d: Vec<f32> = (0..n)
            .map(|_| match rng.below(12) {
                0 => f32::NAN,
                1 => f32::INFINITY,
                2 => 0.0,
                3 => -0.0,
                _ => (rng.below(levels) as f32) / 7.0,
            })
            .collect();
        let k = rng.pick(&[0usize, 1, 3, 8, 20, n, n + 5]);
        let mut ex: Vec<u32> = (0..n as u32).filter(|_| rng.chance(0.15)).collect();
        if rng.chance(0.3) && n > 0 {
            ex.push(rng.below(n) as u32); // duplicates
        }
        let excluded = |r: u32| ex.contains(&r);
        let want = top_k(&d, k, excluded, Isa::Scalar).unwrap();
        assert_pairs(
            &want,
            &naive::top_k(&d, k, &excluded),
            &format!("naive case {case}"),
        );
        assert!(want.len() <= k);
        let mut shuffled = ex.clone();
        shuffled.reverse();
        for isa in Isa::available() {
            let ctx = format!("{isa} case {case} n {n} k {k}");
            assert_pairs(&top_k(&d, k, excluded, isa).unwrap(), &want, &ctx);
            assert_pairs(
                &top_k_excluding(&d, k, &shuffled, isa).unwrap(),
                &want,
                &ctx,
            );
        }
    }
}

/// The relaxed kernel uses relaxed min/max on checked blocks and the exact ones on the others: both paths must
/// have run in these tests (and agreed with scalar, above).
#[cfg(all(target_arch = "wasm32", target_feature = "relaxed-simd"))]
#[test]
fn relaxed_paths_both_run() {
    let mut rng = Rng(0x5EED_0008);
    let (mut set, qi) = scene(&mut rng, 16, 24);
    let p = Params {
        s: 16,
        min_overlap: 0.0,
        scaled: false,
    };
    let (f0, e0) = frechet_block_counts();
    check_scene(&set, qi, &p, 1.0, true, true, "relaxed fast");
    let (f1, e1) = frechet_block_counts();
    assert!(f1 > f0 && e1 == e0, "fast {f0}->{f1} exact {e0}->{e1}");
    for x in set.rows.iter_mut().skip(3 * 16).take(16) {
        *x = 1e30;
    }
    check_scene(&set, qi, &p, 1.0, true, false, "relaxed exact");
    let (_, e2) = frechet_block_counts();
    assert!(e2 > e1, "exact {e1}->{e2}");
}

/// Ties: equal distances come back in row order, and an excluded row never comes back.
#[test]
fn top_k_ties_and_exclusion() {
    let d = [
        1.0f32,
        0.5,
        0.5,
        f32::NAN,
        0.5,
        0.25,
        1.0,
        0.5,
        0.0,
        0.5,
        0.5,
    ];
    for isa in Isa::available() {
        let got = top_k(&d, 5, |r| r == 2, isa).unwrap();
        assert_eq!(
            got,
            vec![(8, 0.0), (5, 0.25), (1, 0.5), (4, 0.5), (7, 0.5)],
            "{isa}"
        );
        let all = top_k(&d, 100, |_| false, isa).unwrap();
        assert_eq!(all.len(), 10, "{isa}");
        assert!(top_k(&d, 0, |_| false, isa).unwrap().is_empty());
    }
}
