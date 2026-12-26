//! The force layout of Zen mode: the iterations of livegraph's `relayout` (livegraph 1.0.0, MIT, Copyright (c) 2026
//! Aditya Mishra; `atlas/web/src/vendor/livegraph/viewer.js`, the function `relayout`), as a kernel. The viewer keeps
//! the seeding (each group's anchor on a golden-angle sphere, each node near its group's anchor), the camera and the
//! drawing; it hands the seeded positions here (`opts.layoutKernel`, its `CHANGES.md`) and draws what comes back.
//!
//! Positions and velocities are float64 structure-of-arrays ([`ForceState`]: x, y, z, vx, vy, vz). One iteration, with
//! `alpha = (1 − it / iters) · alpha0` falling over the iterations (`alpha0` is 1 for a full layout, 0.6 for a warm
//! one), is livegraph's three steps on the positions at the start of the iteration:
//!
//! 1. **Repulsion.** Every two nodes i ≠ j with `d² = dx² + dy² + dz² + 0.01` not above 90000 (livegraph's cut-off,
//!    `if (d2 > 90000) continue`) push each other apart: node i's velocity gains
//!    `alpha · Σ_j (x_i − x_j) · k_ij (r_i + r_j) / (d² · d)`, with `k_ij` 30 when both are movers and `90 · spread`
//!    otherwise. (livegraph's `s = k (r_a + r_b) / d² · alpha` along the unit vector `dx / d`, with alpha taken out
//!    of the sum.)
//! 2. **Springs**, in link order: with `d = |x_b − x_a|` (1 when 0), the rest length `want` is 200 between groups, else
//!    `26 + max(r_a, r_b) · 2.4` between a hub and a node that is not one, else `34 · spread`; the stiffness `k` is
//!    `0.008 / max(1, x_a, x_b)` between groups (`x_n` the number of links between groups that touch node n), else
//!    `0.06 / max(1, spread)`; `f = (d − want) / d · k · alpha`, and `v_a += dx · f · w_a`, `v_b −= dx · f · w_b`, with
//!    `w` 1 for a mover and 0.4 for any other node.
//! 3. **Pull, damping, positions**, in node order: `v += (anchor − x) · pull · alpha` toward the node's group's anchor,
//!    `pull` 0.03 for a hub and 0.018 for any other node; `v *= 0.6`; `x += v`.
//!
//! # The canonical order
//!
//! The scalar kernel is the definition. IEEE float64 add, sub, mul, div and sqrt, no fused multiply-add (no kernel is
//! compiled with `fma`, and Rust never contracts `a * b + c`), each expression evaluated left to right as written
//! above and in `repel_scalar`, `Prepared::springs` and `Prepared::pull_and_move`.
//!
//! **The grid.** Each iteration puts every node in a cubic cell of side 320 ([`CELL`]) by its position at the start of
//! the iteration: the cell `(⌊x / 320⌋, ⌊y / 320⌋, ⌊z / 320⌋)`, computed exactly as `⌊⌊v / 64⌋ / 5⌋` in shared
//! scalar code ([`cell`]). The nodes are numbered in cell order: by cell z, then cell y, then cell x, then by index;
//! call that number a node's place. The candidates of node i are the nodes of the 27 cells around its own (z, y and x
//! each −1, 0, +1), i left out, in increasing place: which visits the cells z, then y, then x, each −1, 0, +1, and the
//! nodes within a cell in index order. Cells are found in a sorted list of the cells that hold a node, walked with
//! nine pointers, one per row of cells (dz, dy), that only move forward (adding the same offset to cells keeps their
//! order): no hash map, and no dense grid over the bounding box, so a far outlier costs one cell.
//!
//! - For each node i, the terms of its candidates go into four accumulators per axis by the candidate's place mod 4,
//!   each from +0.0, in increasing place, and the four are combined as `(a0 + a1) + (a2 + a3)`; a candidate beyond the
//!   cut-off adds nothing. The term of j for i is `(x_i − x_j) · w` with `w = k (r_i + r_j) / (d² · √d²)`.
//! - Then the velocities gain the repulsion times alpha in node order; then the springs in link order; then the pulls,
//!   the damping and the positions in node order (positions are updated at the end of the iteration).
//! - `max(a, b)` is `if a > b { a } else { b }`; `sqrt` is IEEE's, so a length is `sqrt((dx² + dy²) + dz²)` where
//!   livegraph calls `Math.hypot`.
//! - Every NaN the outputs hold is written as `f64::NAN` (`0x7ff8_0000_0000_0000`): instruction sets differ in the NaN
//!   they produce, and wasm leaves it unspecified.
//!
//! **Why the grid drops no pair the rules need.** The repulsion is the only rule over pairs, and its cut-off is the
//! same whatever the roles: the mover/mover strength (30) and every other (`90 · spread`) only scale a pair inside it,
//! and hubs change only the springs and the pull. The springs go over the links and the pulls over the nodes, never
//! over the grid. A pair inside the cut-off is in neighbouring cells: the computed `d² ≤ 90000` implies
//! `fl(dx²) ≤ 90000` (a rounded sum of terms that are not negative is at least each term), so the computed
//! `|fl(x_i − x_j)| ≤ 300 (1 + 2⁻⁵³)`, and the true `|x_i − x_j| ≤ 300 (1 + 2⁻⁵³) / (1 − 2⁻⁵³) < 320`; two numbers
//! less than 320 apart have exact cells `⌊v / 320⌋` at most one apart. The cells are exact for every finite v but the
//! 32 smallest negative subnormals, because `v / 64` is a division by a power of two: exact unless it is subnormal,
//! and then still of the right floor unless it rounds to −0.0, which happens for |v| ≤ 2⁻¹⁰⁶⁹ and gives cell 0 for −1
//! (harmless, see [`cell`]; and see it for the saturation beyond ±2⁶⁹, where two different values are more than 300
//! apart anyway). An infinite difference is beyond the cut-off. Two nodes at the same infinity on one axis (invalid
//! input) differ by NaN there, so their `d²` is NaN, which is not beyond the cut-off; they share that axis's
//! (saturated) cell, and the grid counts the pair only when their cells on the other axes are neighbours, where the
//! plain sum over every pair counted it always. A NaN position (invalid input) is in cell 0 on that axis and repels,
//! with NaN, only its candidates, where the plain sum over every pair would spread its NaN to every node.
//!
//! **Each pair is computed once**, in the row of the node with the lower place: its term `t` for that node is added
//! there, and `t` is subtracted at once from the other node's accumulator (lower place) mod 4 (the cells are
//! neighbours both ways, and `d²` and `w` are the same). Where the coordinates differ, the other node's own term
//! `(x_j − x_i) · w` is `−t` to the bit (IEEE subtraction is antisymmetric); where they are equal, both differences
//! are +0.0 and the two terms are the same zero, not opposite ones, but adding a zero of either sign to an
//! accumulator gives the same bits, because an accumulator never holds −0.0 (below); a NaN is a NaN either way.
//! Those terms reach a node's accumulators in increasing place, all before its own row adds the candidates after it
//! in increasing order: the order above. (This is why the accumulator is chosen by the candidate's place, not by its
//! position among the node's own candidates: with the latter each pair inside the cut-off would have to be computed
//! twice, once for each node, and that is most of the work: in a Zen-shaped graph of 1500 nodes, the shape of
//! `atlas-build bench force`'s, about 380 000 of the 530 000 candidate pairs of an iteration are inside it.)
//!
//! The SIMD kernels (`simd::repel`) hold the four accumulators of an axis in 4 float64 lanes
//! (`Lanes4d` in `crate::lanes`: one `__m256d` on AVX2, two `float64x2_t` on NEON, two `v128` on simd128 and relaxed
//! SIMD), lane q for the places ≡ q (mod 4), so each lane runs its accumulator's sums in the scalar order, over the
//! runs of consecutive places that the 27 cells make (at most 9: the three cells x − 1, x, x + 1 of one z and y are
//! consecutive in cell order), and subtract a block's terms from the 4 candidates' held accumulators in one step. A
//! candidate beyond the cut-off, a place outside the run or not after the row, and the padding add +0.0 through a lane
//! mask where the scalar kernel adds nothing: the same bits, because an accumulator is never -0.0 (it starts at +0.0,
//! and a sum of two numbers is -0.0 only when both are), and `x + 0.0` and `x − 0.0` are `x` for every other x (NaN
//! stays NaN). A block whose every lane is beyond the cut-off or masked is skipped, which adds nothing too. The
//! cut-off is the ordered `d² > 90000`, false on NaN on every instruction set. Only the repulsion is in lanes; the
//! grid, the springs, the pulls and the combination of the accumulators are scalar code that every instruction set
//! shares. The relaxed-SIMD build differs from simd128 only in `select` (`i64x2.relaxed_laneselect`, on masks whose
//! lanes are all ones or all zeros, where it equals `v128.bitselect`); no relaxed arithmetic is used.
//!
//! This need not equal livegraph's own JavaScript loop bit for bit (that loop goes over every pair in index order,
//! adds each pair's push straight to both velocities, divides dx by d, multiplies by alpha inside the sum and calls
//! `Math.hypot`), nor the plain sum over every pair: it gives their forces within rounding, and equals itself on
//! every instruction set.
//!
//! Constants and rules carried over from `relayout` (lines of viewer.js as the zip has it; in the atlas's patched
//! file add 3 to lines 187–204 and 4 to lines 205–229): the iterations `round((warm ? 70 : 220) ·
//! min(1, 1500 / n))`, at least 1 (203, [`iterations`]); `spread = clamp(√(400 / n), 1, 2.4)` (204, [`spread`]);
//! alpha (206); the softening 0.01 and the cut-off 90000 (211–212); the repulsion strengths 30 and `90 · spread`
//! (213); the springs' rest lengths, stiffnesses and weights (220–222); the pulls 0.03 and 0.018 (225–226); the
//! damping 0.6 (227); the links between groups counted per node (196–197). The anchors on the golden-angle sphere
//! (190–195, [`anchors`]) and the seeding (198–202) stay in the viewer.

use crate::{check_isa, check_len, Error, Isa, Result};

/// A pair of nodes with `d² + 0.01` above this does not repel (viewer.js:212).
const CUTOFF2: f64 = 90000.0;
/// Added to every squared distance in the repulsion (viewer.js:211).
const SOFTENING: f64 = 0.01;
/// The repulsion strength of two movers (viewer.js:213).
const MOVER_REPULSION: f64 = 30.0;
/// The repulsion strength of any other pair, per unit of `spread` (viewer.js:213).
const REPULSION: f64 = 90.0;
/// The velocity a node keeps from one iteration to the next (viewer.js:227).
const DAMPING: f64 = 0.6;
/// The side of a cell of the grid, `64 · 5`: more than the distance two nodes inside the cut-off can be apart on an
/// axis (less than 300.0001; the module's documentation).
pub const CELL: f64 = 320.0;

/// A position's cell on one axis: `⌊v / 320⌋` exactly, but for the 32 smallest negative subnormals (below). `v / 64`
/// is exact (a division by a power of two) unless it is subnormal (|v| < 2⁻¹⁰¹⁶), and a rounded subnormal still has
/// the floor `⌊v / 64⌋` (0 when v is positive, −1 when it is negative) unless it rounds to −0.0; and
/// `⌊⌊v / 64⌋ / 5⌋ = ⌊v / 320⌋` for every real v (the floor of an integer's quotient). As an i64, the floor saturates
/// beyond ±2⁶³ (|v| ≥ 2⁶⁹, where two different floats are at least 2¹⁶ apart, so only equal values are inside the
/// cut-off, and equal values share a cell; ±∞ saturate too) and NaN is 0. The one inexact case, a negative v so small
/// that `v / 64` rounds to −0.0 (|v| ≤ 2⁻¹⁰⁶⁹: the 32 smallest negative subnormals, so `cell(−1.6e-322)` is 0 and
/// `cell(−3.16e-322)` is −1), gets cell 0 for −1: every node within 300 of it is in cell −1 or 0, neighbours of 0
/// both. A cell is at most `i64::MAX / 5` in size, so a neighbour's (±1) never overflows.
pub fn cell(v: f64) -> i64 {
    // ⌊q⌋ as an i64 without a call to libm's floor (x86-64 has no floor instruction before SSE4.1): `q as i64`
    // truncates toward zero and saturates (NaN 0), and is exact where it does not saturate (|q| ≥ 2⁵² is an integer
    // already); one less where that is above q is the floor. Saturated below, the floor saturates too.
    let q = v / 64.0;
    let t = q as i64;
    let floor = if t as f64 > q { t.saturating_sub(1) } else { t };
    floor.div_euclid(5)
}

/// What a node is to the layout: the role of its kind in livegraph (`kinds[kind].role`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[repr(u32)]
pub enum Role {
    /// Any other node (livegraph's `node`, and every role it gives no rule).
    Node = 0,
    /// A small satellite: two movers repel each other less, and a mover follows its springs fully.
    Mover = 1,
    /// A bright anchor: pulled harder toward its group's anchor; its springs to nodes that are not hubs are longer.
    Hub = 2,
}

impl Role {
    /// The role of a wasm ABI code: 0 node, 1 mover, 2 hub.
    pub fn from_code(code: u32) -> Option<Role> {
        match code {
            0 => Some(Role::Node),
            1 => Some(Role::Mover),
            2 => Some(Role::Hub),
            _ => None,
        }
    }
}

/// The positions and velocities of n nodes, structure of arrays, n each: read as the start, written with the result.
#[derive(Debug)]
pub struct ForceState<'a> {
    /// Positions.
    pub x: &'a mut [f64],
    pub y: &'a mut [f64],
    pub z: &'a mut [f64],
    /// Velocities (the viewer starts every layout from 0).
    pub vx: &'a mut [f64],
    pub vy: &'a mut [f64],
    pub vz: &'a mut [f64],
}

/// A link: a spring between nodes `a` and `b` (indices into the state). Laid out as two u32, as the wasm ABI passes
/// them.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[repr(C)]
pub struct ForceLink {
    /// The source node.
    pub a: u32,
    /// The target node.
    pub b: u32,
}

/// What the layout keeps fixed: each node's radius, role and group (n each), each group's anchor, and two numbers.
#[derive(Debug, Clone, Copy)]
pub struct ForceParams<'a> {
    /// Each node's radius (livegraph's `r`).
    pub r: &'a [f64],
    /// Each node's role.
    pub role: &'a [Role],
    /// Each node's group: an index into `anchors`.
    pub group: &'a [u32],
    /// Each group's anchor, the point its nodes are pulled toward: x, y, z.
    pub anchors: &'a [[f64; 3]],
    /// livegraph's `spread` ([`spread`]).
    pub spread: f64,
    /// alpha at the first iteration: 1 for a full layout, 0.6 for a warm one (nodes added while live).
    pub alpha: f64,
}

/// livegraph's `spread` for n nodes: `clamp(√(400 / n), 1, 2.4)`, n = 0 counted as 1 (viewer.js:204).
pub fn spread(n: usize) -> f64 {
    (400.0 / n.max(1) as f64).sqrt().clamp(1.0, 2.4)
}

/// livegraph's number of iterations for n nodes: `round((warm ? 70 : 220) · min(1, 1500 / n))`, at least 1, n = 0
/// counted as 1 (viewer.js:203).
pub fn iterations(n: usize, warm: bool) -> u32 {
    let base = if warm { 70.0 } else { 220.0 };
    ((base * (1500.0 / n.max(1) as f64).min(1.0)).round() as u32).max(1)
}

/// livegraph's anchors of `groups` groups (in their order) for a graph of n nodes, on a golden-angle sphere of radius
/// `130 + 18 · groups + 9 √n` (0 for one group), squashed to 0.82 in y (viewer.js:190–195). The viewer computes its
/// own; this is for tests and benchmarks. `cos` and `sin` are the platform's.
pub fn anchors(groups: usize, n: usize) -> Vec<[f64; 3]> {
    let nc = groups.max(1) as f64;
    let big = if groups <= 1 {
        0.0
    } else {
        130.0 + nc * 18.0 + (n as f64).sqrt() * 9.0
    };
    (0..groups)
        .map(|i| {
            let y = 1.0 - (2.0 * (i as f64 + 0.5)) / nc;
            let r = (1.0 - y * y).sqrt();
            let t = i as f64 * 2.39996 + 0.6;
            [t.cos() * r * big, y * big * 0.82, t.sin() * r * big]
        })
        .collect()
}

/// Lays out n nodes: `iters` iterations of livegraph's `relayout` (this module's documentation) from the positions
/// and velocities in `state`, which receives the result, every NaN as `f64::NAN`. The same bits on every instruction
/// set. `iters` = 0 changes nothing (but NaN payloads). n is `state.x.len()`; every other array of `state` and the
/// `r`, `role` and `group` of `params` must be as long; every group must have an anchor and every link's nodes must
/// exist. On an error nothing is written.
pub fn force_layout(
    state: &mut ForceState,
    links: &[ForceLink],
    params: &ForceParams,
    iters: u32,
    isa: Isa,
) -> Result<()> {
    let n = state.x.len();
    check_len("y", n, state.y.len())?;
    check_len("z", n, state.z.len())?;
    check_len("vx", n, state.vx.len())?;
    check_len("vy", n, state.vy.len())?;
    check_len("vz", n, state.vz.len())?;
    check_len("r", n, params.r.len())?;
    check_len("role", n, params.role.len())?;
    check_len("group", n, params.group.len())?;
    // nodes are indexed with u32 links and numbered in i32 lanes
    if n > i32::MAX as usize {
        return Err(Error::TooMany(n));
    }
    let groups = params.anchors.len();
    if let Some(&g) = params.group.iter().find(|&&g| g as usize >= groups) {
        return Err(Error::Index {
            what: "group",
            index: g as usize,
            len: groups,
        });
    }
    for l in links {
        for end in [l.a, l.b] {
            if end as usize >= n {
                return Err(Error::Index {
                    what: "link",
                    index: end as usize,
                    len: n,
                });
            }
        }
    }
    check_isa(isa)?;
    let mut p = Prepared::new(state, links, params);
    let (vx, vy, vz) = (&mut *state.vx, &mut *state.vy, &mut *state.vz);
    let mut grid = Repel::new(&p);
    let mut held = vec![0.0; 12 * grid.x.len()];
    for it in 0..iters {
        let alpha = (1.0 - it as f64 / iters as f64) * params.alpha;
        grid.fill(&p);
        held.fill(0.0);
        match isa {
            Isa::Scalar => repel_scalar(&grid, &mut held, alpha, vx, vy, vz),
            _ => crate::lanes::force_repel(isa, &grid, &mut held, alpha, vx, vy, vz),
        }
        p.springs(alpha, vx, vy, vz);
        p.pull_and_move(alpha, vx, vy, vz);
    }
    let canon = |v: f64| if v.is_nan() { f64::NAN } else { v };
    for (out, pos) in [
        (&mut *state.x, &p.x),
        (&mut *state.y, &p.y),
        (&mut *state.z, &p.z),
    ] {
        for (o, &v) in out.iter_mut().zip(pos) {
            *o = canon(v);
        }
    }
    for v in [vx, vy, vz] {
        for x in v.iter_mut() {
            *x = canon(*x);
        }
    }
    Ok(())
}

/// One spring, its rules applied: the nodes, rest length, stiffness and the two weights.
struct Spring {
    a: usize,
    b: usize,
    want: f64,
    k: f64,
    wa: f64,
    wb: f64,
}

/// What every iteration reads: the positions, each node's radius and role, the springs, and each node's pull and
/// anchor.
struct Prepared {
    n: usize,
    x: Vec<f64>,
    y: Vec<f64>,
    z: Vec<f64>,
    r: Vec<f64>,
    mover: Vec<bool>,
    /// The repulsion strength of a pair that is not two movers: `90 · spread`.
    other: f64,
    springs: Vec<Spring>,
    pull: Vec<f64>,
    anchor: Vec<[f64; 3]>,
}

/// `if a > b { a } else { b }`.
#[inline(always)]
fn max(a: f64, b: f64) -> f64 {
    if a > b {
        a
    } else {
        b
    }
}

impl Prepared {
    fn new(state: &ForceState, links: &[ForceLink], params: &ForceParams) -> Prepared {
        let n = state.x.len();
        let mover: Vec<bool> = params.role.iter().map(|&r| r == Role::Mover).collect();
        let hub = |i: usize| params.role[i] == Role::Hub;
        let cross = |l: &ForceLink| params.group[l.a as usize] != params.group[l.b as usize];
        // the links between groups that touch each node (viewer.js:196–197)
        let mut xdeg = vec![0u32; n];
        for l in links.iter().filter(|l| cross(l)) {
            xdeg[l.a as usize] += 1;
            xdeg[l.b as usize] += 1;
        }
        let springs = links
            .iter()
            .map(|l| {
                let (a, b) = (l.a as usize, l.b as usize);
                let (want, k) = if cross(l) {
                    (200.0, 0.008 / xdeg[a].max(xdeg[b]).max(1) as f64)
                } else if hub(a) != hub(b) {
                    (
                        26.0 + max(params.r[a], params.r[b]) * 2.4,
                        0.06 / max(1.0, params.spread),
                    )
                } else {
                    (34.0 * params.spread, 0.06 / max(1.0, params.spread))
                };
                let weight = |i: usize| if mover[i] { 1.0 } else { 0.4 };
                Spring {
                    a,
                    b,
                    want,
                    k,
                    wa: weight(a),
                    wb: weight(b),
                }
            })
            .collect();
        Prepared {
            n,
            x: state.x.to_vec(),
            y: state.y.to_vec(),
            z: state.z.to_vec(),
            r: params.r.to_vec(),
            other: REPULSION * params.spread,
            pull: (0..n).map(|i| if hub(i) { 0.03 } else { 0.018 }).collect(),
            anchor: params
                .group
                .iter()
                .map(|&g| params.anchors[g as usize])
                .collect(),
            mover,
            springs,
        }
    }

    /// The springs, in link order.
    fn springs(&self, alpha: f64, vx: &mut [f64], vy: &mut [f64], vz: &mut [f64]) {
        let (x, y, z) = (&self.x, &self.y, &self.z);
        for s in &self.springs {
            let (a, b) = (s.a, s.b);
            let dx = x[b] - x[a];
            let dy = y[b] - y[a];
            let dz = z[b] - z[a];
            let d = (dx * dx + dy * dy + dz * dz).sqrt();
            let d = if d > 0.0 { d } else { 1.0 };
            let f = (d - s.want) / d * s.k * alpha;
            vx[a] += dx * f * s.wa;
            vy[a] += dy * f * s.wa;
            vz[a] += dz * f * s.wa;
            vx[b] -= dx * f * s.wb;
            vy[b] -= dy * f * s.wb;
            vz[b] -= dz * f * s.wb;
        }
    }

    /// The pull toward each node's anchor, the damping and the positions, in node order.
    fn pull_and_move(&mut self, alpha: f64, vx: &mut [f64], vy: &mut [f64], vz: &mut [f64]) {
        for i in 0..self.n {
            let (pull, [ax, ay, az]) = (self.pull[i], self.anchor[i]);
            vx[i] += (ax - self.x[i]) * pull * alpha;
            vy[i] += (ay - self.y[i]) * pull * alpha;
            vz[i] += (az - self.z[i]) * pull * alpha;
            vx[i] *= DAMPING;
            vy[i] *= DAMPING;
            vz[i] *= DAMPING;
            self.x[i] += vx[i];
            self.y[i] += vy[i];
            self.z[i] += vz[i];
        }
    }
}

/// What the repulsion of one iteration reads, by place (the module's documentation): positions, radii and strengths
/// padded with +0.0 to a multiple of 4, each place's node, and the runs of places of each cell's 27 cells; refilled
/// every iteration in the buffers of the one before.
pub(crate) struct Repel {
    pub(crate) n: usize,
    pub(crate) x: Vec<f64>,
    pub(crate) y: Vec<f64>,
    pub(crate) z: Vec<f64>,
    pub(crate) r: Vec<f64>,
    /// The strength of the repulsion on a mover by the node at each place: 30 when it is a mover, `90 · spread` when
    /// not.
    k_mover: Vec<f64>,
    /// The strength of the repulsion on any other node by the node at each place: `90 · spread`.
    k_other: Vec<f64>,
    mover: Vec<bool>,
    /// The node at each place.
    pub(crate) order: Vec<u32>,
    /// The cell (its number in cell order) of each place.
    cell_of: Vec<u32>,
    /// Where each cell's runs start in `runs`, and their end.
    runs_at: Vec<u32>,
    /// Runs of places `[lo, hi)`, increasing and disjoint within a cell.
    runs: Vec<(u32, u32)>,
    /// Each node's cell and index, in cell order.
    keys: Vec<([i64; 3], u32)>,
    /// The cells that hold a node, in cell order, and the first place of each (and n at the end).
    cells: Vec<[i64; 3]>,
    start: Vec<u32>,
}

/// The rows of cells around a cell, in cell order: z, then y, each −1, 0, +1.
const ROWS: [(i64, i64); 9] = [
    (-1, -1),
    (-1, 0),
    (-1, 1),
    (0, -1),
    (0, 0),
    (0, 1),
    (1, -1),
    (1, 0),
    (1, 1),
];

impl Repel {
    fn new(p: &Prepared) -> Repel {
        let n = p.n;
        let padded = n.div_ceil(4) * 4;
        let mut k_other = vec![p.other; n];
        k_other.resize(padded, 0.0);
        Repel {
            n,
            x: vec![0.0; padded],
            y: vec![0.0; padded],
            z: vec![0.0; padded],
            r: vec![0.0; padded],
            k_mover: vec![0.0; padded],
            k_other,
            mover: vec![false; n],
            order: (0..n as u32).collect(),
            cell_of: Vec::with_capacity(n),
            runs_at: Vec::new(),
            runs: Vec::new(),
            keys: Vec::with_capacity(n),
            cells: Vec::new(),
            start: Vec::new(),
        }
    }

    /// The grid of the positions at the start of this iteration.
    fn fill(&mut self, p: &Prepared) {
        let n = self.n;
        // each node's cell, in the cell order of the iteration before, which is nearly this one's; the keys differ
        // (the index is one of them), so the sort gives the one order whatever it starts from
        self.keys.clear();
        self.keys.extend(self.order.iter().map(|&i| {
            let k = i as usize;
            ([cell(p.z[k]), cell(p.y[k]), cell(p.x[k])], i)
        }));
        self.keys.sort();
        self.cells.clear();
        self.start.clear();
        self.cell_of.clear();
        for (place, &(c, i)) in self.keys.iter().enumerate() {
            if self.cells.last() != Some(&c) {
                self.cells.push(c);
                self.start.push(place as u32);
            }
            self.cell_of.push((self.cells.len() - 1) as u32);
            self.order[place] = i;
        }
        self.start.push(n as u32);
        // each cell's runs: for each of its 9 rows, the cells x − 1 ..= x + 1, which are consecutive in cell order.
        // Adding the same offset to cells keeps their order, so the first cell of each row's run, and the first after
        // it, only move forward from one cell to the next. A run that starts where the one before it ends is joined
        // to it.
        self.runs.clear();
        self.runs_at.clear();
        let cells = &self.cells;
        let (mut lo, mut hi) = ([0usize; 9], [0usize; 9]);
        for &[cz, cy, cx] in cells {
            let first = self.runs.len();
            self.runs_at.push(first as u32);
            for (o, &(dz, dy)) in ROWS.iter().enumerate() {
                let (a, b) = ([cz + dz, cy + dy, cx - 1], [cz + dz, cy + dy, cx + 1]);
                while lo[o] < cells.len() && cells[lo[o]] < a {
                    lo[o] += 1;
                }
                hi[o] = hi[o].max(lo[o]);
                while hi[o] < cells.len() && cells[hi[o]] <= b {
                    hi[o] += 1;
                }
                if lo[o] < hi[o] {
                    let (plo, phi) = (self.start[lo[o]], self.start[hi[o]]);
                    let joins = self.runs.len() > first && self.runs[self.runs.len() - 1].1 == plo;
                    match self.runs.last_mut() {
                        Some(last) if joins => last.1 = phi,
                        _ => self.runs.push((plo, phi)),
                    }
                }
            }
        }
        self.runs_at.push(self.runs.len() as u32);
        for (place, &i) in self.order.iter().enumerate() {
            let k = i as usize;
            self.x[place] = p.x[k];
            self.y[place] = p.y[k];
            self.z[place] = p.z[k];
            self.r[place] = p.r[k];
            self.mover[place] = p.mover[k];
            self.k_mover[place] = if p.mover[k] { MOVER_REPULSION } else { p.other };
        }
    }

    /// The strengths of the repulsion on the node at `place` by the node at each place.
    #[inline(always)]
    pub(crate) fn k(&self, place: usize) -> &[f64] {
        if self.mover[place] {
            &self.k_mover
        } else {
            &self.k_other
        }
    }

    /// The runs of places of the 27 cells around the cell of `place`, in increasing order.
    #[inline(always)]
    pub(crate) fn runs(&self, place: usize) -> &[(u32, u32)] {
        let c = self.cell_of[place] as usize;
        &self.runs[self.runs_at[c] as usize..self.runs_at[c + 1] as usize]
    }
}

// `held`, the accumulators each place starts from, held over from the rows before it: per axis and per residue q of
// the earlier row's place, one value for each place (padded), `held[(3 · q + axis) · padded + place]`, all +0.0 at the
// start of an iteration.

/// `(a0 + a1) + (a2 + a3)`; shared by every instruction set.
#[inline(always)]
pub(crate) fn combine(a: [f64; 4]) -> f64 {
    (a[0] + a[1]) + (a[2] + a[3])
}

/// `v_i += rep_i · alpha` for one node and its three combined repulsions; shared by every instruction set.
#[inline(always)]
pub(crate) fn add_repulsion(
    i: usize,
    acc: [[f64; 4]; 3],
    alpha: f64,
    vx: &mut [f64],
    vy: &mut [f64],
    vz: &mut [f64],
) {
    vx[i] += combine(acc[0]) * alpha;
    vy[i] += combine(acc[1]) * alpha;
    vz[i] += combine(acc[2]) * alpha;
}

/// The scalar repulsion, the definition: for the node at each place, the terms of its candidates in increasing place
/// into accumulator `place % 4`.
///
/// Each pair is computed once, in the row of its lower place: the term of j in that row is `t`, and `t` is
/// subtracted from j's accumulator (row place) mod 4 at once. j's own term, `(x_j − x_i) · w`, is `−t` to the bit
/// where the coordinates differ; where they are equal both terms are the same zero, and subtracting `t` gives the
/// bits adding it would, because an accumulator never holds −0.0 (NaN stays NaN). Those terms reach j's accumulators
/// in increasing place, all before j's own row adds its candidates after it in increasing order: the order of the
/// definition.
fn repel_scalar(
    p: &Repel,
    held: &mut [f64],
    alpha: f64,
    vx: &mut [f64],
    vy: &mut [f64],
    vz: &mut [f64],
) {
    let (x, y, z, r) = (&p.x[..], &p.y[..], &p.z[..], &p.r[..]);
    let padded = x.len();
    for row in 0..p.n {
        let (xi, yi, zi, ri) = (x[row], y[row], z[row], r[row]);
        let k = p.k(row);
        let mut acc: [[f64; 4]; 3] = std::array::from_fn(|axis| {
            std::array::from_fn(|q| held[(3 * q + axis) * padded + row])
        });
        let qi = row % 4;
        for &(lo, hi) in p.runs(row) {
            for j in (lo as usize).max(row + 1)..hi as usize {
                let dx = xi - x[j];
                let dy = yi - y[j];
                let dz = zi - z[j];
                let d2 = dx * dx + dy * dy + dz * dz + SOFTENING;
                if d2 > CUTOFF2 {
                    continue;
                }
                let w = k[j] * (ri + r[j]) / (d2 * d2.sqrt());
                let q = j % 4;
                for (axis, d) in [dx, dy, dz].into_iter().enumerate() {
                    let t = d * w;
                    acc[axis][q] += t;
                    held[(3 * qi + axis) * padded + j] -= t;
                }
            }
        }
        add_repulsion(p.order[row] as usize, acc, alpha, vx, vy, vz);
    }
}

/// The repulsion over [`Lanes4d`](crate::lanes::Lanes4d), called by the entry points of `crate::lanes` with an
/// instruction set's token: lane q holds the accumulators of the places ≡ q (mod 4).
#[cfg(any(
    target_arch = "x86_64",
    target_arch = "aarch64",
    all(target_arch = "wasm32", target_feature = "simd128")
))]
pub(crate) mod simd {
    use super::{add_repulsion, Repel, CUTOFF2, SOFTENING};
    use crate::lanes::Lanes4d;

    #[inline(always)]
    fn four(x: &[f64], j: usize) -> &[f64; 4] {
        x[j..j + 4].try_into().expect("4 lanes")
    }

    /// The lane mask of `bits`: all ones in lane q where bit q is set, +0.0 where not.
    const MASKS: [[f64; 4]; 16] = {
        let mut m = [[0.0; 4]; 16];
        let mut bits = 0;
        while bits < 16 {
            let mut q = 0;
            while q < 4 {
                if bits >> q & 1 == 1 {
                    m[bits][q] = f64::from_bits(u64::MAX);
                }
                q += 1;
            }
            bits += 1;
        }
        m
    };

    /// Adds each node's repulsion, times alpha, to its velocity: the scalar kernel's order, the row of each place
    /// over the blocks of 4 places of its runs; the lanes before the run's first place after the row, and from the
    /// run's end on, add +0.0.
    #[inline(always)]
    pub(crate) fn repel<L: Lanes4d>(
        l: L,
        p: &Repel,
        held: &mut [f64],
        alpha: f64,
        vx: &mut [f64],
        vy: &mut [f64],
        vz: &mut [f64],
    ) {
        let padded = p.x.len();
        let (zero, cut, soft) = (l.splat(0.0), l.splat(CUTOFF2), l.splat(SOFTENING));
        for row in 0..p.n {
            let (xi, yi, zi, ri) = (
                l.splat(p.x[row]),
                l.splat(p.y[row]),
                l.splat(p.z[row]),
                l.splat(p.r[row]),
            );
            let k = p.k(row);
            let start = |axis: usize| {
                let a: [f64; 4] = std::array::from_fn(|q| held[(3 * q + axis) * padded + row]);
                l.load(&a)
            };
            let (mut ax, mut ay, mut az) = (start(0), start(1), start(2));
            let base = 3 * (row % 4) * padded;
            for &(lo, hi) in p.runs(row) {
                let (lo, hi) = ((lo as usize).max(row + 1), hi as usize);
                let mut block = lo / 4 * 4;
                while block < hi {
                    // the lanes of the run: from lo, before hi
                    let from = lo.saturating_sub(block).min(4);
                    let to = (hi - block).min(4);
                    let bits = ((1u32 << to) - 1) & !((1u32 << from) - 1);
                    let j = block;
                    block += 4;
                    let dx = l.sub(xi, l.load(four(&p.x, j)));
                    let dy = l.sub(yi, l.load(four(&p.y, j)));
                    let dz = l.sub(zi, l.load(four(&p.z, j)));
                    let d2 = l.add(
                        l.add(l.add(l.mul(dx, dx), l.mul(dy, dy)), l.mul(dz, dz)),
                        soft,
                    );
                    let far = l.gt(d2, cut);
                    if (l.bitmask(far) | !bits) & 0b1111 == 0b1111 {
                        continue;
                    }
                    let d = l.sqrt(d2);
                    let w = l.div(
                        l.mul(l.load(four(k, j)), l.add(ri, l.load(four(&p.r, j)))),
                        l.mul(d2, d),
                    );
                    let mut c = [
                        l.select(far, zero, l.mul(dx, w)),
                        l.select(far, zero, l.mul(dy, w)),
                        l.select(far, zero, l.mul(dz, w)),
                    ];
                    if bits != 0b1111 {
                        let on = l.load(&MASKS[bits as usize]);
                        for c in &mut c {
                            *c = l.select(on, *c, zero);
                        }
                    }
                    ax = l.add(ax, c[0]);
                    ay = l.add(ay, c[1]);
                    az = l.add(az, c[2]);
                    for (axis, c) in c.into_iter().enumerate() {
                        let at = base + axis * padded + j;
                        let h: &mut [f64; 4] = (&mut held[at..at + 4]).try_into().expect("4 lanes");
                        let v = l.sub(l.load(h), c);
                        l.store(v, h);
                    }
                }
            }
            let mut acc = [[0.0f64; 4]; 3];
            l.store(ax, &mut acc[0]);
            l.store(ay, &mut acc[1]);
            l.store(az, &mut acc[2]);
            add_repulsion(p.order[row] as usize, acc, alpha, vx, vy, vz);
        }
    }
}
