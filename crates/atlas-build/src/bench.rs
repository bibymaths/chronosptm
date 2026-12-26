//! `atlas-build bench`: time the distance kernel (and optionally Fréchet) per instruction set on a snapshot,
//! (`bench changepoints`) the change-point detector on invented series, (`bench force`) the force layout of Zen mode
//! on an invented graph, and (`bench sigma`) the σ kernels on invented fluxes.
//!
//! One thread. `queries` rows, evenly spaced over all rows, are each compared with every row of their pool; the
//! whole set is repeated until it took at least half a second. Every instruction set must give the bits of the
//! first one measured (scalar when all are measured).

use crate::input;
use crate::{BuildError, Result};
use atlas_core::changepoint::{self, Penalty};
use atlas_core::{force, ForceLink, ForceParams, ForceState, Isa, Params, Role};
use serde::Serialize;
use std::path::Path;
use std::time::Instant;

/// Options of a benchmark.
#[derive(Debug, Clone)]
pub struct BenchOptions {
    pub resolution: usize,
    pub grid: usize,
    pub min_overlap: f32,
    pub queries: usize,
    /// One instruction set, or every available one.
    pub isa: Option<Isa>,
    /// Also time Fréchet with this time scale (minutes).
    pub frechet: Option<f32>,
}

/// One line of output.
#[derive(Debug, Clone, Serialize)]
pub struct BenchLine {
    pub kernel: &'static str,
    pub isa: &'static str,
    pub rows: usize,
    pub queries: usize,
    pub pairs: usize,
    pub repeats: usize,
    pub seconds: f64,
    pub pairs_per_s: f64,
    pub same_bits: bool,
    pub resolution: usize,
    pub grid: usize,
    pub threads: usize,
    pub machine: String,
    pub cpu: Option<String>,
}

/// `uname -m`, or the compile-time architecture.
pub fn machine() -> String {
    std::process::Command::new("uname")
        .arg("-m")
        .output()
        .ok()
        .filter(|o| o.status.success())
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| std::env::consts::ARCH.to_string())
}

/// The CPU model from `/proc/cpuinfo` (`model name`, else `Model`/`Hardware`), or `sysctl` on macOS.
pub fn cpu_model() -> Option<String> {
    if let Ok(text) = std::fs::read_to_string("/proc/cpuinfo") {
        for key in ["model name", "Model", "Hardware"] {
            for line in text.lines() {
                if let Some((k, v)) = line.split_once(':') {
                    if k.trim() == key && !v.trim().is_empty() {
                        return Some(v.trim().to_string());
                    }
                }
            }
        }
    }
    std::process::Command::new("sysctl")
        .args(["-n", "machdep.cpu.brand_string"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

/// Runs the benchmark; one line per kernel and instruction set.
pub fn bench(snapshot: &Path, o: &BenchOptions) -> Result<Vec<BenchLine>> {
    atlas_core::check_resolution(o.resolution)?;
    atlas_core::check_grid(o.grid)?;
    if o.queries == 0 {
        return Err(BuildError::Options("--queries must be at least 1".into()));
    }
    let isas = match o.isa {
        Some(i) if !i.is_available() => {
            return Err(BuildError::Kernel(atlas_core::Error::Unavailable(i)))
        }
        Some(i) => vec![i],
        None => Isa::available(),
    };
    let curves = input::read(snapshot)?;
    let p = input::prepare(&curves, o.resolution, Isa::Scalar)?;
    let n = p.curves.len();
    if n == 0 {
        return Err(BuildError::Input("no curve is in a pool".into()));
    }
    let q = o.queries.min(n);
    let queries: Vec<usize> = (0..q).map(|j| j * n / q).collect();
    let pairs: usize = queries
        .iter()
        .map(|&i| p.pools[p.curves[i].pool as usize].rows)
        .sum();
    let (machine, cpu) = (machine(), cpu_model());
    let mut kernels: Vec<(&'static str, Option<f32>)> = vec![("distances", None)];
    if let Some(ts) = o.frechet {
        kernels.push(("frechet", Some(ts)));
    }
    let mut lines = Vec::new();
    for (kernel, ts) in kernels {
        let mut reference: Option<Vec<u32>> = None;
        for &isa in &isas {
            let run = |out: &mut Vec<u32>| -> Result<()> {
                let mut buf = Vec::new();
                for &i in &queries {
                    let pool = &p.pools[p.curves[i].pool as usize];
                    buf.resize(pool.rows, 0.0);
                    let params = Params {
                        s: o.grid,
                        min_overlap: o.min_overlap,
                        scaled: pool.scaled,
                    };
                    match ts {
                        None => {
                            atlas_core::distances(p.curve(i), &p.set(pool), &params, isa, &mut buf)?
                        }
                        Some(ts) => atlas_core::frechet_time(
                            p.curve(i),
                            &p.set(pool),
                            &params,
                            ts,
                            isa,
                            &mut buf,
                        )?,
                    }
                    out.extend(buf.iter().map(|x| x.to_bits()));
                }
                Ok(())
            };
            let mut bits = Vec::with_capacity(pairs);
            run(&mut bits)?;
            let same = match &reference {
                None => {
                    reference = Some(bits.clone());
                    true
                }
                Some(r) => *r == bits,
            };
            let mut repeats = 0;
            let t = Instant::now();
            while repeats == 0 || t.elapsed().as_secs_f64() < 0.5 {
                bits.clear();
                run(&mut bits)?;
                repeats += 1;
            }
            let seconds = t.elapsed().as_secs_f64();
            lines.push(BenchLine {
                kernel,
                isa: isa.name(),
                rows: n,
                queries: q,
                pairs,
                repeats,
                seconds,
                pairs_per_s: (pairs * repeats) as f64 / seconds,
                same_bits: same,
                resolution: o.resolution,
                grid: o.grid,
                threads: 1,
                machine: machine.clone(),
                cpu: cpu.clone(),
            });
        }
    }
    Ok(lines)
}

// ---------------------------------------------------------------- change points

/// Options of `atlas-build bench changepoints`.
#[derive(Debug, Clone)]
pub struct ChangepointOptions {
    /// The series lengths, one set of series each.
    pub lengths: Vec<usize>,
    /// Series per length.
    pub series: usize,
    pub penalty: Penalty,
    /// One instruction set, or every available one.
    pub isa: Option<Isa>,
}

impl Default for ChangepointOptions {
    fn default() -> Self {
        ChangepointOptions {
            lengths: vec![241, 1000, 10000],
            series: 64,
            penalty: Penalty::Mbic,
            isa: None,
        }
    }
}

/// One line of `atlas-build bench changepoints`.
#[derive(Debug, Clone, Serialize)]
pub struct ChangepointLine {
    /// `detect_batch` (DUST, the detector), or the solvers `op` and `pelt` (lengths up to 1000 only).
    pub kernel: &'static str,
    pub isa: &'static str,
    pub n: usize,
    pub series: usize,
    pub penalty: &'static str,
    pub repeats: usize,
    pub seconds: f64,
    pub us_per_series: f64,
    /// Scalar time over this time, when scalar was measured too.
    pub speedup: Option<f64>,
    /// Same changes (or optimal costs, change points and pruning counts) as the first instruction set measured.
    pub same_bits: bool,
    pub threads: usize,
    pub machine: String,
    pub cpu: Option<String>,
}

/// PhosKinTime's LCG, uniform in `[0, 1)`: `lcg` and `normal` are from the test module of `rust/cpdust/src/lib.rs`
/// (v0.8.0, 64c8f866…; BSD-3-Clause, © 2025 Abhinav Mishra; see THIRD_PARTY.md).
fn lcg(seed: &mut u64) -> f64 {
    *seed = seed
        .wrapping_mul(6364136223846793005)
        .wrapping_add(1442695040888963407);
    ((*seed >> 11) as f64) / ((1u64 << 53) as f64)
}

/// Box–Muller on [`lcg`].
fn normal(seed: &mut u64) -> f64 {
    let (u, v) = (lcg(seed).max(1e-300), lcg(seed));
    (-2.0 * u.ln()).sqrt() * (2.0 * std::f64::consts::PI * v).cos()
}

/// `series` invented series of `n` points, row-major, in turn: 0 to 3 steps with noise, a logistic rise with 1%
/// noise, and a rise and decay with 1% noise (the shapes of simulated trajectories).
pub fn changepoint_series(n: usize, series: usize) -> Vec<f64> {
    let mut seed = 0x5eed ^ n as u64;
    let mut ys = Vec::with_capacity(n * series);
    for i in 0..series {
        let x = |j: usize| j as f64 / n.max(2) as f64;
        match i % 3 {
            0 => {
                let steps = (i / 3) % 4;
                let mut level = 0.0;
                for j in 0..n {
                    if j > 0 && j % (n / (steps + 1)).max(1) == 0 {
                        level += 4.0 * normal(&mut seed);
                    }
                    ys.push(level + 0.3 * normal(&mut seed));
                }
            }
            1 => {
                let (centre, width) = (0.2 + 0.6 * lcg(&mut seed), 0.01 + 0.05 * lcg(&mut seed));
                for j in 0..n {
                    let v = 1.0 / (1.0 + (-(x(j) - centre) / width).exp());
                    ys.push(v + 0.01 * normal(&mut seed));
                }
            }
            _ => {
                let (rise, decay) = (0.01 + 0.05 * lcg(&mut seed), 0.1 + 0.3 * lcg(&mut seed));
                for j in 0..n {
                    let v = (1.0 - (-x(j) / rise).exp()) * (-x(j) / decay).exp();
                    ys.push(v + 0.01 * normal(&mut seed));
                }
            }
        }
    }
    ys
}

/// Times the change-point detector (and, for lengths up to 1000, the solvers `op` and `pelt`) on one thread per
/// instruction set (scalar first when all are measured), each repeated until it took at least half a second.
pub fn bench_changepoints(o: &ChangepointOptions) -> Result<Vec<ChangepointLine>> {
    if o.series == 0 || o.lengths.is_empty() {
        return Err(BuildError::Options(
            "--series and --lengths must not be empty".into(),
        ));
    }
    let isas = match o.isa {
        Some(i) if !i.is_available() => {
            return Err(BuildError::Kernel(atlas_core::Error::Unavailable(i)))
        }
        Some(i) => vec![i],
        None => Isa::available(),
    };
    let penalty = match o.penalty {
        Penalty::Mbic => "mbic",
        Penalty::Bic => "bic",
    };
    let (machine, cpu) = (machine(), cpu_model());
    let mut lines = Vec::new();
    for &n in &o.lengths {
        let ys = changepoint_series(n, o.series);
        let mut kernels = vec!["detect_batch"];
        if n <= 1000 {
            kernels.extend(["op", "pelt"]);
        }
        for kernel in kernels {
            // the output, as bits: changes and counts, or cost bits, change points and pruning counts
            let run = |isa: Isa| -> Result<Vec<u64>> {
                let mut bits = Vec::new();
                if kernel == "detect_batch" {
                    let (mut out, mut counts) = (Vec::new(), Vec::new());
                    changepoint::detect_batch_isa(
                        &ys,
                        n,
                        o.penalty,
                        changepoint::FLOOR,
                        isa,
                        &mut out,
                        &mut counts,
                    )?;
                    bits.extend(counts.iter().map(|&c| c as u64));
                    bits.extend(
                        out.iter()
                            .flat_map(|c| [c.at, c.from, c.to].map(|x| x as u64)),
                    );
                } else {
                    for y in ys.chunks(n) {
                        let r = if kernel == "op" {
                            changepoint::op_isa(y, o.penalty, 1, isa)?
                        } else {
                            changepoint::pelt_isa(y, o.penalty, 1, isa)?
                        };
                        bits.extend([r.cost.to_bits(), r.kept, r.changepoints.len() as u64]);
                        bits.extend(r.changepoints.iter().map(|&c| c as u64));
                    }
                }
                Ok(bits)
            };
            let mut reference: Option<(Vec<u64>, Option<f64>)> = None;
            for &isa in &isas {
                let bits = run(isa)?;
                let mut repeats = 0;
                let t = Instant::now();
                while repeats == 0 || t.elapsed().as_secs_f64() < 0.5 {
                    std::hint::black_box(run(isa)?);
                    repeats += 1;
                }
                let seconds = t.elapsed().as_secs_f64();
                let per = seconds / (repeats * o.series) as f64;
                let (same, speedup) = match &reference {
                    None => {
                        let scalar = (isa == Isa::Scalar).then_some(per);
                        reference = Some((bits, scalar));
                        (true, scalar.map(|_| 1.0))
                    }
                    Some((r, scalar)) => (*r == bits, scalar.map(|s| s / per)),
                };
                lines.push(ChangepointLine {
                    kernel,
                    isa: isa.name(),
                    n,
                    series: o.series,
                    penalty,
                    repeats,
                    seconds,
                    us_per_series: per * 1e6,
                    speedup,
                    same_bits: same,
                    threads: 1,
                    machine: machine.clone(),
                    cpu: cpu.clone(),
                });
            }
        }
    }
    Ok(lines)
}

// ---------------------------------------------------------------- force layout

/// Options of `atlas-build bench force`.
#[derive(Debug, Clone)]
pub struct ForceOptions {
    /// Nodes of the invented graph.
    pub nodes: usize,
    /// Iterations; livegraph's for a full layout of that many nodes when `None` (220 up to 1500 nodes).
    pub iterations: Option<u32>,
    /// One instruction set, or every available one.
    pub isa: Option<Isa>,
}

impl Default for ForceOptions {
    fn default() -> Self {
        ForceOptions {
            nodes: 1500,
            iterations: None,
            isa: None,
        }
    }
}

/// One line of `atlas-build bench force`.
#[derive(Debug, Clone, Serialize)]
pub struct ForceLine {
    /// `force_layout`.
    pub kernel: &'static str,
    pub isa: &'static str,
    pub nodes: usize,
    pub links: usize,
    pub groups: usize,
    pub iterations: u32,
    pub repeats: usize,
    pub seconds: f64,
    pub ms_per_layout: f64,
    /// Scalar time over this time, when scalar was measured too.
    pub speedup: Option<f64>,
    /// Same positions and velocities, bit for bit, as the first instruction set measured.
    pub same_bits: bool,
    pub threads: usize,
    pub machine: String,
    pub cpu: Option<String>,
}

/// An INVENTED graph shaped as Zen mode's, seeded as the livegraph viewer seeds one.
pub struct ForceGraph {
    /// x, y, z, vx, vy, vz.
    pub state: [Vec<f64>; 6],
    pub r: Vec<f64>,
    pub role: Vec<Role>,
    pub group: Vec<u32>,
    pub anchors: Vec<[f64; 3]>,
    pub links: Vec<ForceLink>,
}

/// `n` nodes in Zen mode's five groups, in the parts 1 : 8 : 1 : 2.5 : 2.5 of 15 (for 1500 nodes: 100 kinases as
/// hubs, 800 sites as movers, 100 TFs, 250 mRNAs and 250 proteins); each site linked to 1 or 2 kinases, each mRNA to 1
/// or 2 TFs and to a protein; every node near its group's anchor (± 90), velocities 0. Invented, seeded ([`lcg`]).
pub fn force_graph(n: usize) -> ForceGraph {
    let mut seed = 0x2e9 ^ n as u64;
    let parts = [1.0, 8.0, 1.0, 2.5];
    let mut sizes: Vec<usize> = parts
        .iter()
        .map(|p| (n as f64 * p / 15.0).round() as usize)
        .collect();
    let rest = n.saturating_sub(sizes.iter().sum());
    sizes.push(rest);
    // round may overshoot for tiny n: trim from the largest group
    while sizes.iter().sum::<usize>() > n {
        let big = (0..5).max_by_key(|&g| sizes[g]).unwrap();
        sizes[big] -= 1;
    }
    let start: Vec<usize> = (0..5).map(|g| sizes[..g].iter().sum()).collect();
    let group: Vec<u32> = (0..5u32)
        .flat_map(|g| std::iter::repeat_n(g, sizes[g as usize]))
        .collect();
    let role: Vec<Role> = group
        .iter()
        .map(|&g| match g {
            0 => Role::Hub,
            1 => Role::Mover,
            _ => Role::Node,
        })
        .collect();
    let r = role
        .iter()
        .map(|ro| match ro {
            Role::Hub => 7.0,
            Role::Mover => 2.0,
            Role::Node => 4.0,
        })
        .collect();
    let anchors = force::anchors(5, n);
    let pick = |g: usize, seed: &mut u64| start[g] + (lcg(seed) * sizes[g] as f64) as usize;
    let mut links = Vec::new();
    let mut link = |a: usize, b: usize| {
        links.push(ForceLink {
            a: a as u32,
            b: b as u32,
        })
    };
    if sizes[0] > 0 {
        for s in 0..sizes[1] {
            for _ in 0..1 + (lcg(&mut seed) < 0.5) as usize {
                link(pick(0, &mut seed), start[1] + s);
            }
        }
    }
    for m in 0..sizes[3] {
        if sizes[2] > 0 {
            for _ in 0..1 + (lcg(&mut seed) < 0.5) as usize {
                link(pick(2, &mut seed), start[3] + m);
            }
        }
        if sizes[4] > 0 {
            link(start[3] + m, start[4] + m % sizes[4]);
        }
    }
    let mut state: [Vec<f64>; 6] = Default::default();
    for &g in &group {
        for k in 0..3 {
            state[k].push(anchors[g as usize][k] + (lcg(&mut seed) - 0.5) * 180.0);
        }
    }
    for v in &mut state[3..] {
        v.resize(n, 0.0);
    }
    ForceGraph {
        state,
        r,
        role,
        group,
        anchors,
        links,
    }
}

/// Times the force layout of [`force_graph`] on one thread per instruction set (scalar first when all are
/// measured), each repeated until it took at least half a second.
pub fn bench_force(o: &ForceOptions) -> Result<Vec<ForceLine>> {
    if o.nodes == 0 {
        return Err(BuildError::Options("--nodes must be at least 1".into()));
    }
    let isas = match o.isa {
        Some(i) if !i.is_available() => {
            return Err(BuildError::Kernel(atlas_core::Error::Unavailable(i)))
        }
        Some(i) => vec![i],
        None => Isa::available(),
    };
    let g = force_graph(o.nodes);
    let iterations = o
        .iterations
        .unwrap_or_else(|| force::iterations(o.nodes, false));
    let params = ForceParams {
        r: &g.r,
        role: &g.role,
        group: &g.group,
        anchors: &g.anchors,
        spread: force::spread(o.nodes),
        alpha: 1.0,
    };
    let run = |isa: Isa| -> Result<Vec<u64>> {
        let mut s = g.state.clone();
        let [x, y, z, vx, vy, vz] = &mut s;
        let mut st = ForceState {
            x,
            y,
            z,
            vx,
            vy,
            vz,
        };
        atlas_core::force_layout(&mut st, &g.links, &params, iterations, isa)?;
        Ok(s.iter().flatten().map(|v| v.to_bits()).collect())
    };
    let (machine, cpu) = (machine(), cpu_model());
    let mut reference: Option<(Vec<u64>, Option<f64>)> = None;
    let mut lines = Vec::new();
    for &isa in &isas {
        let bits = run(isa)?;
        let mut repeats = 0;
        let t = Instant::now();
        while repeats == 0 || t.elapsed().as_secs_f64() < 0.5 {
            std::hint::black_box(run(isa)?);
            repeats += 1;
        }
        let seconds = t.elapsed().as_secs_f64();
        let per = seconds / repeats as f64;
        let (same, speedup) = match &reference {
            None => {
                let scalar = (isa == Isa::Scalar).then_some(per);
                reference = Some((bits, scalar));
                (true, scalar.map(|_| 1.0))
            }
            Some((r, scalar)) => (*r == bits, scalar.map(|s| s / per)),
        };
        lines.push(ForceLine {
            kernel: "force_layout",
            isa: isa.name(),
            nodes: o.nodes,
            links: g.links.len(),
            groups: g.anchors.len(),
            iterations,
            repeats,
            seconds,
            ms_per_layout: per * 1e3,
            speedup,
            same_bits: same,
            threads: 1,
            machine: machine.clone(),
            cpu: cpu.clone(),
        });
    }
    Ok(lines)
}

// ---------------------------------------------------------------- entropy production rate σ

/// Options of `atlas-build bench sigma`.
#[derive(Debug, Clone)]
pub struct SigmaOptions {
    /// Pairs of opposite reactions.
    pub pairs: usize,
    /// Times of each pair's series.
    pub times: usize,
    /// One instruction set, or every available one.
    pub isa: Option<Isa>,
}

impl Default for SigmaOptions {
    fn default() -> Self {
        SigmaOptions {
            pairs: 64,
            times: 1000,
            isa: None,
        }
    }
}

/// One line of `atlas-build bench sigma`.
#[derive(Debug, Clone, Serialize)]
pub struct SigmaLine {
    /// `sigma_terms+sigma_total`.
    pub kernel: &'static str,
    pub isa: &'static str,
    /// `near` (the reverse within 25 % of the forward) or `far` (a thousandth to a thousand times it).
    pub fluxes: &'static str,
    pub pairs: usize,
    pub times: usize,
    pub repeats: usize,
    pub seconds: f64,
    pub us_per_call: f64,
    pub terms_per_s: f64,
    /// Scalar time over this time, when scalar was measured too.
    pub speedup: Option<f64>,
    /// Same terms, flags and totals, bit for bit, as the first instruction set measured.
    pub same_bits: bool,
    pub threads: usize,
    pub machine: String,
    pub cpu: Option<String>,
}

/// INVENTED fluxes of `n` terms, as `check-atlas-wasm.mjs --bench` makes them: rates of 1e-4 to 1e2, a tenth of a
/// side 0; the reverse near the forward (`near`) or anywhere from a thousandth to a thousand times it.
pub fn sigma_fluxes(n: usize, near: bool) -> (Vec<f64>, Vec<f64>) {
    let mut seed = 0x51_9a ^ n as u64 ^ u64::from(near);
    let log_uniform =
        |lo: f64, hi: f64, seed: &mut u64| (lo.ln() + (hi.ln() - lo.ln()) * lcg(seed)).exp();
    let mut jf = Vec::with_capacity(n);
    let mut jr = Vec::with_capacity(n);
    for _ in 0..n {
        let f = if lcg(&mut seed) < 0.1 {
            0.0
        } else {
            log_uniform(1e-4, 1e2, &mut seed)
        };
        let r = if lcg(&mut seed) < 0.1 {
            0.0
        } else if near {
            f * (1.0 + (lcg(&mut seed) - 0.5) * 0.5)
        } else {
            f * log_uniform(1e-3, 1e3, &mut seed)
        };
        jf.push(f);
        jr.push(r);
    }
    (jf, jr)
}

/// Times `sigma_terms` then `sigma_total` of `pairs × times` INVENTED fluxes ([`sigma_fluxes`], near equilibrium and
/// far from it) per instruction set, on one thread, each repeated until it took at least half a second.
pub fn bench_sigma(o: &SigmaOptions) -> Result<Vec<SigmaLine>> {
    if o.pairs == 0 || o.times == 0 {
        return Err(BuildError::Options(
            "--pairs and --times must be at least 1".into(),
        ));
    }
    let isas = match o.isa {
        Some(i) if !i.is_available() => {
            return Err(BuildError::Kernel(atlas_core::Error::Unavailable(i)))
        }
        Some(i) => vec![i],
        None => Isa::available(),
    };
    let n = o
        .pairs
        .checked_mul(o.times)
        .ok_or_else(|| BuildError::Options("--pairs × --times is too large".into()))?;
    let (machine, cpu) = (machine(), cpu_model());
    let mut lines = Vec::new();
    for (name, near) in [("near", true), ("far", false)] {
        let (jf, jr) = sigma_fluxes(n, near);
        let (mut v, mut b) = (vec![0.0; n], vec![0u8; n]);
        let (mut t, mut tb, mut m) = (vec![0.0; o.times], vec![0u8; o.times], vec![0u32; o.times]);
        let mut run = |isa: Isa| -> Result<Vec<u64>> {
            atlas_core::sigma_terms(&jf, &jr, 1e-8, isa, &mut v, &mut b)?;
            atlas_core::sigma_total(&v, &b, o.pairs, o.times, isa, &mut t, &mut tb, &mut m)?;
            Ok((v.iter().chain(&t).map(|x| x.to_bits()))
                .chain(b.iter().chain(&tb).map(|&x| u64::from(x)))
                .chain(m.iter().map(|&x| u64::from(x)))
                .collect())
        };
        let mut reference: Option<(Vec<u64>, Option<f64>)> = None;
        for &isa in &isas {
            let bits = run(isa)?;
            let mut repeats = 0;
            let start = Instant::now();
            while repeats == 0 || start.elapsed().as_secs_f64() < 0.5 {
                std::hint::black_box(run(isa)?);
                repeats += 1;
            }
            let seconds = start.elapsed().as_secs_f64();
            let per = seconds / repeats as f64;
            let (same, speedup) = match &reference {
                None => {
                    let scalar = (isa == Isa::Scalar).then_some(per);
                    reference = Some((bits, scalar));
                    (true, scalar.map(|_| 1.0))
                }
                Some((r, scalar)) => (*r == bits, scalar.map(|s| s / per)),
            };
            lines.push(SigmaLine {
                kernel: "sigma_terms+sigma_total",
                isa: isa.name(),
                fluxes: name,
                pairs: o.pairs,
                times: o.times,
                repeats,
                seconds,
                us_per_call: per * 1e6,
                terms_per_s: n as f64 / per,
                speedup,
                same_bits: same,
                threads: 1,
                machine: machine.clone(),
                cpu: cpu.clone(),
            });
        }
    }
    Ok(lines)
}
