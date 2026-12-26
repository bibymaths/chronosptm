// chronosptm atlas: adapted from phoskintime v0.8.0 (64c8f866…), rust/cpdust/src/lib.rs; BSD-3-Clause, © 2025 Abhinav Mishra. See THIRD_PARTY.md.
//! The candidate loops of the change-point solvers over a structure-of-arrays candidate buffer ([`Cands`]): a scalar
//! kernel, and the SIMD kernels of `crate::lanes` on 4 float64 lanes ([`crate::lanes::Lanes4d`]: one `__m256d` on
//! AVX2, two `float64x2_t` on NEON, two `v128` on wasm), dispatched through [`Isa`] like the similarity kernels.
//!
//! - [`best`]: the minimum over the candidates of `F(s) + β + C(s, t) + seg[t - s]` and its s (the first position
//!   on ties: candidates are in increasing s, so the lowest s);
//! - [`keep_pelt`]: PELT's pruning, `F(s) + C(s, t) + seg[t - s] + K <= F(t)`;
//! - [`keep_dust`]: DUST's pruning. Every test of a candidate s that needs only s, its neighbours in the list and t
//!   runs in lanes: the PELT rule, the newer-neighbour interval, and the older-neighbour interval against the
//!   previous candidate with c = 0. Which older candidate is the nearest kept one depends on the decisions before s,
//!   so the decisions are then taken in order, one candidate at a time, in scalar code shared by every instruction
//!   set.
//!
//! # Exactness
//!
//! Every lane runs the scalar kernel's operations in the scalar kernel's order (the order of the E1 port): IEEE
//! float64 add, sub, mul, div and sqrt, no fused multiply-add (no kernel is compiled with `fma`, and Rust never
//! contracts), no reciprocal, no reassociation. `(t - s) as f64` is `t as f64 - s as f64` in lanes, exact for
//! integers below 2^31. The only reduction across lanes is the minimum of [`best`]: each lane keeps its first
//! strict minimum and the lanes are merged by value, then by lowest position, which is the scalar loop's
//! `if v < best` over all candidates in order. NaN never wins, and with no candidate below +∞ the result is
//! `(+∞, 0)`, as in the scalar loop.
//!
//! `max0(x)` is `if x > 0 { x } else { 0 }` (x86 `maxpd(x, 0)`, NEON compare and select, wasm `f64x2.pmax(0, x)`).
//! The E1 port wrote `x.max(0.0)`, which is the same but for the sign of a zero result, which `f64::max` leaves
//! unspecified; the residual sums of squares it clamps are never -0.0 (the prefix sums start at +0.0 and the sums
//! of squares never decrease, so their differences are +0.0 or more, or NaN), and the DUST half-width it clamps is
//! only compared after its square root, so the two agree on every input. NaN results have unspecified bits in wasm;
//! they only ever reach comparisons (F is never NaN), so no output depends on them.
//!
//! The older-neighbour test of DUST drops s when `q > 0 && |m_s − m_rs| + rad < √q` with
//! `q = (F(s) − F(r) − c − V_rs) / n_rs`; c = 0 for BIC and c = ln((t − r)/(t − s)) > 0 for MBIC (r < s < t, so the
//! ratio is at least 1 + 2^-31 after rounding). Rounding is monotone, so the q with c is at most the q with c = 0
//! (`x - 0.0` is `x`), and the test with c = 0 is false whenever the test with c is: the logarithm is taken only for
//! the candidates that pass the c = 0 test, which for BIC is the test itself. The decisions are those of the E1
//! port.

use super::{Penalty, Prefix};
use crate::Isa;

/// The candidates s of a solver at one step, in increasing s, as a structure of arrays: s, F(s), and the prefix sums
/// of the series and of its squares at s. F(s) and the sums are copied in when s becomes a candidate.
#[derive(Default)]
pub(crate) struct Cands {
    pub(crate) s: Vec<u32>,
    pub(crate) f: Vec<f64>,
    pub(crate) s1: Vec<f64>,
    pub(crate) s2: Vec<f64>,
}

impl Cands {
    pub(crate) fn len(&self) -> usize {
        self.s.len()
    }

    /// Appends candidate `s` with F(s) = `f` (`s` above the last candidate, or equal to it).
    pub(crate) fn push(&mut self, s: usize, f: f64, pre: &Prefix) {
        self.s.push(s as u32);
        self.f.push(f);
        self.s1.push(pre.s1[s]);
        self.s2.push(pre.s2[s]);
    }

    /// The number of leading candidates with s <= `last`.
    pub(crate) fn upto(&self, last: usize) -> usize {
        let mut m = self.len();
        while m > 0 && self.s[m - 1] as usize > last {
            m -= 1;
        }
        m
    }

    /// Sets F of the candidates s = `t` to `f`: with a minimum segment of 0, t is a candidate of its own step, before
    /// F(t) is known.
    pub(crate) fn refresh(&mut self, t: usize, f: f64) {
        for j in (0..self.len()).rev() {
            if self.s[j] as usize != t {
                break;
            }
            self.f[j] = f;
        }
    }

    /// Moves candidate `from` to position `to` (`to <= from`).
    #[inline(always)]
    fn put(&mut self, from: usize, to: usize) {
        self.s[to] = self.s[from];
        self.f[to] = self.f[from];
        self.s1[to] = self.s1[from];
        self.s2[to] = self.s2[from];
    }

    fn truncate(&mut self, n: usize) {
        self.s.truncate(n);
        self.f.truncate(n);
        self.s1.truncate(n);
        self.s2.truncate(n);
    }

    /// Moves the candidates at `j0 + q` whose bit `q` of `keep` is set (`q < lanes`) to `*w` onwards.
    #[inline(always)]
    fn compact(&mut self, j0: usize, lanes: usize, keep: u32, w: &mut usize) {
        if keep == (1u32 << lanes) - 1 && *w == j0 {
            *w += lanes;
            return;
        }
        for q in 0..lanes {
            if keep >> q & 1 == 1 {
                self.put(j0 + q, *w);
                *w += 1;
            }
        }
    }

    /// Moves the candidates from `from` on to `*w` onwards and drops the rest.
    #[inline(always)]
    fn keep_tail(&mut self, from: usize, mut w: usize) {
        for j in from..self.len() {
            self.put(j, w);
            w += 1;
        }
        self.truncate(w);
    }
}

/// Step t: t, `t as f64`, and the prefix sums at t.
#[derive(Clone, Copy)]
pub(crate) struct At {
    pub(crate) t: usize,
    // read by the SIMD kernels only
    #[cfg_attr(
        not(any(
            target_arch = "x86_64",
            target_arch = "aarch64",
            all(target_arch = "wasm32", target_feature = "simd128")
        )),
        allow(dead_code)
    )]
    pub(crate) tf: f64,
    pub(crate) s1: f64,
    pub(crate) s2: f64,
}

impl At {
    pub(crate) fn new(pre: &Prefix, t: usize) -> At {
        At {
            t,
            tf: t as f64,
            s1: pre.s1[t],
            s2: pre.s2[t],
        }
    }
}

/// The per-candidate results of DUST's tests (positions in the list before pruning), in whole blocks of 4: the mean
/// of s+1..t, the radius of the interval of means where s can still win, and per block a byte whose bit `q` says
/// that candidate `4b + q` passed the PELT rule and the newer-neighbour test, and bit `4 + q` that it fails the
/// older-neighbour test with c = 0 against the candidate just before it (never for the first candidate). The SIMD
/// kernels also keep, at `i + 1`, the mean and `√max0(q)` of each pair of neighbours `(i, i + 1)`.
#[derive(Default)]
pub(crate) struct DustScratch {
    pub(crate) ms: Vec<f64>,
    pub(crate) rad: Vec<f64>,
    pub(crate) bits: Vec<u8>,
    pub(crate) mp: Vec<f64>,
    pub(crate) wp: Vec<f64>,
}

/// `if x > 0 { x } else { 0 }`: see the module documentation.
#[inline(always)]
pub(crate) fn max0(x: f64) -> f64 {
    if x > 0.0 {
        x
    } else {
        0.0
    }
}

/// Residual sum of squares and mean of the `n` points after the prefix sums `(s1s, s2s)` up to `(s1t, s2t)`.
#[inline(always)]
pub(crate) fn cost(n: f64, s1s: f64, s2s: f64, s1t: f64, s2t: f64) -> (f64, f64) {
    let a = s1t - s1s;
    let m = a / n;
    (max0(s2t - s2s - a * m), m)
}

// ---------------------------------------------------------------- dispatch

/// The minimum over the first `m` candidates of `F(s) + beta + C(s, t) + seg[t - s]`, and its s; `(+∞, 0)` when no
/// candidate is below +∞. Every s must be at most t.
pub(crate) fn best(isa: Isa, c: &Cands, m: usize, at: &At, beta: f64, seg: &[f64]) -> (f64, u32) {
    match isa {
        Isa::Scalar => best_scalar(c, m, at, beta, seg),
        _ => crate::lanes::cp_best(isa, c, m, at, beta, seg),
    }
}

/// PELT's pruning at step t: keeps the first `m` candidates where `F(s) + C(s, t) + seg[t - s] + k <= ft` and every
/// candidate after them.
pub(crate) fn keep_pelt(isa: Isa, c: &mut Cands, m: usize, at: &At, seg: &[f64], k: f64, ft: f64) {
    match isa {
        Isa::Scalar => keep_pelt_scalar(c, m, at, seg, k, ft),
        _ => crate::lanes::cp_keep_pelt(isa, c, m, at, seg, k, ft),
    }
}

/// DUST's pruning at step t, with F(t) = `ft` (candidates in strictly increasing s, all below t).
pub(crate) fn keep_dust(
    isa: Isa,
    c: &mut Cands,
    at: &At,
    ft: f64,
    pen: Penalty,
    sc: &mut DustScratch,
) {
    let m = c.len();
    let blocks = m.div_ceil(4);
    if sc.bits.len() < blocks {
        sc.ms.resize(4 * blocks, 0.0);
        sc.rad.resize(4 * blocks, 0.0);
        sc.bits.resize(blocks, 0);
        sc.mp.resize(4 * blocks + 1, 0.0);
        sc.wp.resize(4 * blocks + 1, 0.0);
    }
    match isa {
        Isa::Scalar => dust_tests_scalar(c, at, ft, sc),
        _ => crate::lanes::cp_dust_tests(isa, c, at, ft, sc),
    }
    dust_decide(c, at, pen, sc);
}

// ---------------------------------------------------------------- scalar kernels

fn best_scalar(c: &Cands, m: usize, at: &At, beta: f64, seg: &[f64]) -> (f64, u32) {
    let (mut best, mut arg) = (f64::INFINITY, 0u32);
    for j in 0..m {
        let s = c.s[j];
        let n = (at.t - s as usize) as f64;
        let v = c.f[j] + beta + cost(n, c.s1[j], c.s2[j], at.s1, at.s2).0 + seg[at.t - s as usize];
        if v < best {
            best = v;
            arg = s;
        }
    }
    (best, arg)
}

fn keep_pelt_scalar(c: &mut Cands, m: usize, at: &At, seg: &[f64], k: f64, ft: f64) {
    let mut w = 0;
    for j in 0..m {
        let s = c.s[j] as usize;
        let n = (at.t - s) as f64;
        let rss = cost(n, c.s1[j], c.s2[j], at.s1, at.s2).0;
        if c.f[j] + rss + seg[at.t - s] + k <= ft {
            c.put(j, w);
            w += 1;
        }
    }
    c.keep_tail(m, w);
}

/// DUST's tests of each candidate s against t and its neighbours in the list (r = the candidate just after s,
/// p = the one just before):
/// - the PELT rule: s is out when `(F(t) − F(s) − V_s) / n_s < 0`; else `rad = √` of it;
/// - newer: s is out when `|m_s − m_sr| − rad > w_sr`, `w_sr = √max0((F(r) − F(s) − V_sr) / n_sr)`;
/// - older with c = 0: `q0 > 0 && |m_s − m_ps| + rad < √q0`, `q0 = (F(s) − F(p) − V_ps) / n_ps`. The pair (p, s) is
///   the pair (s, r) of p, so this is `|m_s − m_ps| + rad < w_ps` (when q0 <= 0 or is NaN, w_ps = 0 and the left
///   side is not below 0).
fn dust_tests_scalar(c: &Cands, at: &At, ft: f64, sc: &mut DustScratch) {
    let m = c.len();
    // the mean and w of the pair (i - 1, i); none before the first candidate
    let (mut m_ps, mut w_ps) = (0.0, 0.0);
    for i in 0..m {
        let n = (at.t - c.s[i] as usize) as f64;
        let (v_s, m_s) = cost(n, c.s1[i], c.s2[i], at.s1, at.s2);
        let r2 = (ft - c.f[i] - v_s) / n;
        let rad = r2.sqrt();
        let pelt_out = r2 < 0.0;
        let mut ok = !pelt_out;
        let may = (m_s - m_ps).abs() + rad < w_ps;
        if i + 1 < m {
            let nsr = (c.s[i + 1] - c.s[i]) as f64;
            let (v_sr, m_sr) = cost(nsr, c.s1[i], c.s2[i], c.s1[i + 1], c.s2[i + 1]);
            let q = (c.f[i + 1] - c.f[i] - v_sr) / nsr;
            let w = max0(q).sqrt();
            if (m_s - m_sr).abs() - rad > w {
                ok = false;
            }
            (m_ps, w_ps) = (m_sr, w);
        }
        sc.ms[i] = m_s;
        sc.rad[i] = rad;
        let (b, q) = (i / 4, i % 4);
        let bits = (u8::from(ok) << q) | (u8::from(may) << (4 + q));
        sc.bits[b] = if q == 0 { bits } else { sc.bits[b] | bits };
    }
}

/// The older-neighbour test of candidate position `i` against position `r` with c = 0 (see the module
/// documentation).
#[inline(always)]
fn older_bound(c: &Cands, r: usize, i: usize, ms: f64, rad: f64) -> bool {
    let nrs = (c.s[i] - c.s[r]) as f64;
    let (v_rs, m_rs) = cost(nrs, c.s1[r], c.s2[r], c.s1[i], c.s2[i]);
    let q0 = (c.f[i] - c.f[r] - v_rs) / nrs;
    q0 > 0.0 && (ms - m_rs).abs() + rad < q0.sqrt()
}

/// The older-neighbour test of the E1 port, for a candidate that fails it with c = 0.
fn older_exact(c: &Cands, r: usize, i: usize, t: usize, pen: Penalty, ms: f64, rad: f64) -> bool {
    match pen {
        // c = 0: the bound is the test
        Penalty::Bic => true,
        Penalty::Mbic => {
            let (s, rs) = (c.s[i] as usize, c.s[r] as usize);
            let cl = crate::ln(((t - rs) as f64) / ((t - s) as f64));
            let nrs = (s - rs) as f64;
            let (v_rs, m_rs) = cost(nrs, c.s1[r], c.s2[r], c.s1[i], c.s2[i]);
            let q = (c.f[i] - c.f[r] - cl - v_rs) / nrs;
            q > 0.0 && (ms - m_rs).abs() + rad < q.sqrt()
        }
    }
}

/// DUST's decisions in order: a candidate that passed the PELT rule and the newer-neighbour test is out when its
/// interval of means lies inside the interval where the nearest older kept candidate r beats it. When r is the
/// candidate just before it, the c = 0 test of the lanes is used, else it is taken here. A block of 4 that all
/// passed the lane tests and the c = 0 test against the candidate before each (or have no older kept candidate) is
/// kept whole. The kept candidates are compacted in place.
fn dust_decide(c: &mut Cands, at: &At, pen: Penalty, sc: &DustScratch) {
    let m = c.len();
    // w candidates kept so far; `prev`: the candidate just before the current one was kept (so it is r)
    let (mut w, mut prev) = (0usize, false);
    let mut j0 = 0;
    for &byte in &sc.bits[..m.div_ceil(4)] {
        let lanes = (m - j0).min(4);
        let all = (1u32 << lanes) - 1;
        let (ok, may) = (u32::from(byte) & all, u32::from(byte) >> 4 & all);
        if ok == all && may == 0 && (w == 0 || prev) {
            c.compact(j0, lanes, all, &mut w);
            prev = true;
        } else {
            for q in 0..lanes {
                let i = j0 + q;
                if ok >> q & 1 == 0 {
                    prev = false;
                    continue;
                }
                if w > 0 {
                    // the nearest older kept candidate, already moved to w - 1
                    let r = w - 1;
                    let (ms, rad) = (sc.ms[i], sc.rad[i]);
                    let bound = if prev {
                        may >> q & 1 == 1
                    } else {
                        older_bound(c, r, i, ms, rad)
                    };
                    if bound && older_exact(c, r, i, at.t, pen, ms, rad) {
                        prev = false;
                        continue;
                    }
                }
                c.put(i, w);
                w += 1;
                prev = true;
            }
        }
        j0 += 4;
    }
    c.truncate(w);
}

// ---------------------------------------------------------------- SIMD kernels

/// The kernels over [`Lanes4d`], called by the entry points of `crate::lanes` with an instruction set's token. Lane
/// `q` of a block holds the candidate at position `j0 + q`; a last, partial block repeats its last candidate in the
/// spare lanes, whose results are dropped (in [`best`], a repeat has the same value and position, so it changes
/// nothing).
#[cfg(any(
    target_arch = "x86_64",
    target_arch = "aarch64",
    all(target_arch = "wasm32", target_feature = "simd128")
))]
pub(crate) mod simd {
    use super::{At, Cands, DustScratch};
    use crate::lanes::Lanes4d;

    /// The step's values in every lane.
    #[derive(Clone, Copy)]
    struct Step<V> {
        t: V,
        s1: V,
        s2: V,
        zero: V,
    }

    #[inline(always)]
    fn step<L: Lanes4d>(l: L, at: &At) -> Step<L::V> {
        Step {
            t: l.splat(at.tf),
            s1: l.splat(at.s1),
            s2: l.splat(at.s2),
            zero: l.splat(0.0),
        }
    }

    /// Four candidates.
    struct Block<V> {
        s: [u32; 4],
        sf: V,
        f: V,
        s1: V,
        s2: V,
    }

    #[inline(always)]
    fn four<T: Copy>(x: &[T], j0: usize) -> &[T; 4] {
        x[j0..j0 + 4].try_into().expect("4 lanes")
    }

    #[inline(always)]
    fn pick<T: Copy>(x: &[T], i: &[usize; 4]) -> [T; 4] {
        [x[i[0]], x[i[1]], x[i[2]], x[i[3]]]
    }

    /// The candidates at positions `j0..j0 + 4`.
    #[inline(always)]
    fn block<L: Lanes4d>(l: L, c: &Cands, j0: usize) -> Block<L::V> {
        let s = *four(&c.s, j0);
        Block {
            s,
            sf: l.index(&s),
            f: l.load(four(&c.f, j0)),
            s1: l.load(four(&c.s1, j0)),
            s2: l.load(four(&c.s2, j0)),
        }
    }

    /// The candidates at positions `i`.
    #[inline(always)]
    fn picked<L: Lanes4d>(l: L, c: &Cands, i: &[usize; 4]) -> Block<L::V> {
        let s = pick(&c.s, i);
        Block {
            s,
            sf: l.index(&s),
            f: l.load(&pick(&c.f, i)),
            s1: l.load(&pick(&c.s1, i)),
            s2: l.load(&pick(&c.s2, i)),
        }
    }

    /// Positions `first + q`, capped at `last`.
    #[inline(always)]
    fn capped(first: usize, last: usize) -> [usize; 4] {
        [
            first.min(last),
            (first + 1).min(last),
            (first + 2).min(last),
            (first + 3).min(last),
        ]
    }

    /// Positions `j0 + q` for the full blocks; the last, partial one repeats its last candidate.
    #[inline(always)]
    fn block_at<L: Lanes4d>(l: L, c: &Cands, j0: usize, last: usize) -> Block<L::V> {
        if j0 + 3 <= last {
            block(l, c, j0)
        } else {
            picked(l, c, &capped(j0, last))
        }
    }

    /// `cost` of the module, in lanes: `(max0((s2t − s2s) − a·(a / n)), a / n)` with `a = s1t − s1s`.
    #[inline(always)]
    fn cost<L: Lanes4d>(
        l: L,
        zero: L::V,
        n: L::V,
        s1s: L::V,
        s2s: L::V,
        s1t: L::V,
        s2t: L::V,
    ) -> (L::V, L::V) {
        let a = l.sub(s1t, s1s);
        let m = l.div(a, n);
        (l.max(l.sub(l.sub(s2t, s2s), l.mul(a, m)), zero), m)
    }

    /// `seg[t - s]` of the four lanes.
    #[inline(always)]
    fn seg_of<L: Lanes4d>(l: L, seg: &[f64], t: usize, s: &[u32; 4]) -> L::V {
        let i = [
            t - s[0] as usize,
            t - s[1] as usize,
            t - s[2] as usize,
            t - s[3] as usize,
        ];
        l.load(&pick(seg, &i))
    }

    /// `F(s) + beta + C(s, t) + seg[t - s]`.
    #[inline(always)]
    fn value<L: Lanes4d>(
        l: L,
        k: &Step<L::V>,
        b: L::V,
        x: &Block<L::V>,
        seg: &[f64],
        t: usize,
    ) -> L::V {
        let n = l.sub(k.t, x.sf);
        let rss = cost(l, k.zero, n, x.s1, x.s2, k.s1, k.s2).0;
        l.add(l.add(l.add(x.f, b), rss), seg_of(l, seg, t, &x.s))
    }

    #[inline(always)]
    pub(crate) fn best<L: Lanes4d>(
        l: L,
        c: &Cands,
        m: usize,
        at: &At,
        beta: f64,
        seg: &[f64],
    ) -> (f64, u32) {
        let k = step(l, at);
        let (b, four) = (l.splat(beta), l.splat(4.0));
        let mut best = l.splat(f64::INFINITY);
        let mut pos = k.zero;
        let mut j = l.load(&[0.0, 1.0, 2.0, 3.0]);
        let full = m & !3;
        let mut j0 = 0;
        while j0 < full {
            let v = value(l, &k, b, &block(l, c, j0), seg, at.t);
            let lt = l.lt(v, best);
            best = l.select(lt, v, best);
            pos = l.select(lt, j, pos);
            j = l.add(j, four);
            j0 += 4;
        }
        if full < m {
            // the spare lanes hold the last candidate, at its own position
            let i = capped(full, m - 1);
            let v = value(l, &k, b, &picked(l, c, &i), seg, at.t);
            let lt = l.lt(v, best);
            best = l.select(lt, v, best);
            let j = l.load(&[i[0] as f64, i[1] as f64, i[2] as f64, i[3] as f64]);
            pos = l.select(lt, j, pos);
        }
        let (mut bv, mut bp) = ([0.0f64; 4], [0.0f64; 4]);
        l.store(best, &mut bv);
        l.store(pos, &mut bp);
        // a lane below +∞ took its first strict minimum; the lowest position wins among equal values
        let (mut v, mut p) = (f64::INFINITY, usize::MAX);
        for q in 0..4 {
            let (vq, pq) = (bv[q], bp[q] as usize);
            if vq < f64::INFINITY && (vq < v || (vq == v && pq < p)) {
                v = vq;
                p = pq;
            }
        }
        if p == usize::MAX {
            (f64::INFINITY, 0)
        } else {
            (v, c.s[p])
        }
    }

    #[inline(always)]
    pub(crate) fn keep_pelt<L: Lanes4d>(
        l: L,
        c: &mut Cands,
        m: usize,
        at: &At,
        seg: &[f64],
        k: f64,
        ft: f64,
    ) {
        let st = step(l, at);
        let (kv, ftv) = (l.splat(k), l.splat(ft));
        let mut w = 0;
        let mut j0 = 0;
        while j0 < m {
            let lanes = (m - j0).min(4);
            let x = block_at(l, c, j0, m - 1);
            let n = l.sub(st.t, x.sf);
            let rss = cost(l, st.zero, n, x.s1, x.s2, st.s1, st.s2).0;
            let lhs = l.add(l.add(l.add(x.f, rss), seg_of(l, seg, at.t, &x.s)), kv);
            let keep = l.bitmask(l.le(lhs, ftv)) & ((1u32 << lanes) - 1);
            c.compact(j0, lanes, keep, &mut w);
            j0 += 4;
        }
        c.keep_tail(m, w);
    }

    /// The tests of `dust_tests_scalar` of the module. A first pass takes each candidate against t and the pair
    /// (s, r) of each candidate, which is also the pair (p, s) of r: it keeps the pair at r's position, and a second
    /// pass takes the older-neighbour tests from there.
    #[inline(always)]
    pub(crate) fn dust_tests<L: Lanes4d>(l: L, c: &Cands, at: &At, ft: f64, sc: &mut DustScratch) {
        let m = c.len();
        if m == 0 {
            return;
        }
        let last = m - 1;
        let st = step(l, at);
        let ftv = l.splat(ft);
        let mut j0 = 0;
        while j0 < m {
            let lanes = (m - j0).min(4);
            let x = block_at(l, c, j0, last);
            // the newer neighbours (the last candidate has none: its lane is masked, and its pair is never read)
            let y = if j0 + 4 <= last {
                block(l, c, j0 + 1)
            } else {
                picked(l, c, &capped(j0 + 1, last))
            };
            let newer = if j0 + 4 < m {
                0b1111
            } else {
                (1u32 << (lanes - 1)) - 1
            };
            let n = l.sub(st.t, x.sf);
            let (v_s, m_s) = cost(l, st.zero, n, x.s1, x.s2, st.s1, st.s2);
            let r2 = l.div(l.sub(l.sub(ftv, x.f), v_s), n);
            let rad = l.sqrt(r2);
            let pelt_out = l.bitmask(l.lt(r2, st.zero));
            let nsr = l.sub(y.sf, x.sf);
            let (v_sr, m_sr) = cost(l, st.zero, nsr, x.s1, x.s2, y.s1, y.s2);
            let q = l.div(l.sub(l.sub(y.f, x.f), v_sr), nsr);
            let wv = l.sqrt(l.max(q, st.zero));
            let newer_out = l.bitmask(l.gt(l.sub(l.abs(l.sub(m_s, m_sr)), rad), wv)) & newer;
            let ok = !(pelt_out | newer_out) & 0b1111;
            l.store(m_s, (&mut sc.ms[j0..j0 + 4]).try_into().expect("4 lanes"));
            l.store(rad, (&mut sc.rad[j0..j0 + 4]).try_into().expect("4 lanes"));
            l.store(
                m_sr,
                (&mut sc.mp[j0 + 1..j0 + 5]).try_into().expect("4 lanes"),
            );
            l.store(
                wv,
                (&mut sc.wp[j0 + 1..j0 + 5]).try_into().expect("4 lanes"),
            );
            sc.bits[j0 / 4] = ok as u8;
            j0 += 4;
        }
        // the older neighbours: the first candidate has none (w = 0 at position 0, and the left side is not below 0)
        (sc.mp[0], sc.wp[0]) = (0.0, 0.0);
        let mut j0 = 0;
        while j0 < m {
            let m_s = l.load(four(&sc.ms, j0));
            let rad = l.load(four(&sc.rad, j0));
            let m_ps = l.load(four(&sc.mp, j0));
            let w_ps = l.load(four(&sc.wp, j0));
            let may = l.bitmask(l.lt(l.add(l.abs(l.sub(m_s, m_ps)), rad), w_ps));
            sc.bits[j0 / 4] |= (may << 4) as u8;
            j0 += 4;
        }
    }
}
