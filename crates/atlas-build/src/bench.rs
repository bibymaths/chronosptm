//! `atlas-build bench`: time the distance kernel (and optionally Fréchet) per instruction set on a snapshot.
//!
//! One thread. `queries` rows, evenly spaced over all rows, are each compared with every row of their pool; the
//! whole set is repeated until it took at least half a second. Every instruction set must give the bits of the
//! first one measured (scalar when all are measured).

use crate::input;
use crate::{BuildError, Result};
use atlas_core::{Isa, Params};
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
