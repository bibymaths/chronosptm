//! `atlas-build precompute`: `similarity/index.json`, `rows-NNNN.f32`, `topk.i32`, `topk.f32`, then the change
//! points of the runs ([`crate::changepoints`]), their distance to the measured data ([`crate::distances`]) and the
//! entropy production rate σ of their models as fitted ([`crate::sigma`]).

use crate::changepoints::changepoints;
use crate::distances::distances_step;
use crate::input::{self, LeftOut, Prepared};
use crate::sigma::sigma_step;
use crate::{method_sentence, sha256_hex, BuildError, Result, ROWS_PER_FILE, RUSTC, VERSION};
use atlas_core::{Isa, Params};
use rayon::prelude::*;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::time::Instant;

/// `format` of `similarity/index.json`.
pub const INDEX_FORMAT: &str = "chronosptm-atlas-similarity/1";

/// Options of a precompute.
#[derive(Debug, Clone)]
pub struct Options {
    /// R, points per resampled row.
    pub resolution: usize,
    /// S, points of the shared grid.
    pub grid: usize,
    /// Neighbours per curve.
    pub k: usize,
    /// Least shared range, as a fraction of the query's range.
    pub min_overlap: f32,
    /// Worker threads; `None` for one per CPU.
    pub threads: Option<usize>,
    /// Instruction set of the kernels.
    pub isa: Isa,
    /// Rows per rows file ([`ROWS_PER_FILE`]; other values only in tests).
    pub rows_per_file: usize,
}

impl Default for Options {
    fn default() -> Self {
        Options {
            resolution: 64,
            grid: 32,
            k: 20,
            min_overlap: 0.5,
            threads: None,
            isa: Isa::detect_best(),
            rows_per_file: ROWS_PER_FILE,
        }
    }
}

/// What a precompute wrote.
#[derive(Debug, Clone)]
pub struct Summary {
    pub rows: usize,
    pub pools: usize,
    pub left_out: LeftOut,
    pub files: Vec<PathBuf>,
    pub isa: Isa,
    pub seconds: f64,
}

#[derive(Serialize)]
struct Versions {
    #[serde(rename = "atlas-core")]
    atlas_core: &'static str,
    #[serde(rename = "atlas-build")]
    atlas_build: &'static str,
    rustc: &'static str,
}

#[derive(Serialize)]
struct FileEntry {
    path: String,
    rows: usize,
    bytes: usize,
    sha256: String,
}

#[derive(Serialize)]
struct Curves<'a> {
    id: Vec<&'a str>,
    kind: Vec<&'a str>,
    value_type: Vec<Option<&'a str>>,
    study_key: Vec<Option<&'a str>>,
    entity_id: Vec<&'a str>,
    condition: Vec<&'a serde_json::Value>,
    source: Vec<Option<&'a str>>,
    t0: Vec<f32>,
    t1: Vec<f32>,
    noise: Vec<Option<f32>>,
    n_points: Vec<usize>,
    pool: Vec<u32>,
}

#[derive(Serialize)]
struct PoolEntry<'a> {
    pool: u32,
    kind: &'a str,
    value_type: Option<&'a str>,
    scaled: bool,
    rows: usize,
}

#[derive(Serialize)]
struct Index<'a> {
    format: &'static str,
    resolution: usize,
    grid: usize,
    k: usize,
    min_overlap: f32,
    method: String,
    versions: Versions,
    isa: &'static str,
    row_bytes: usize,
    rows_per_file: usize,
    files: Vec<FileEntry>,
    curves: Curves<'a>,
    pools: Vec<PoolEntry<'a>>,
    left_out: LeftOut,
}

/// Checks the options that the kernels do not check themselves.
pub fn check_options(o: &Options) -> Result<()> {
    atlas_core::check_resolution(o.resolution)?;
    atlas_core::check_grid(o.grid)?;
    if o.k == 0 || o.k > 10_000 {
        return Err(BuildError::Options(format!(
            "--k {} is not in 1..=10000",
            o.k
        )));
    }
    if !(o.min_overlap.is_finite() && (0.0..=1.0).contains(&o.min_overlap)) {
        return Err(BuildError::Options(format!(
            "--min-overlap {} is not in [0, 1]",
            o.min_overlap
        )));
    }
    if o.threads == Some(0) {
        return Err(BuildError::Options("--threads must be at least 1".into()));
    }
    if o.rows_per_file == 0 {
        return Err(BuildError::Options(
            "rows per file must be at least 1".into(),
        ));
    }
    if !o.isa.is_available() {
        return Err(BuildError::Kernel(atlas_core::Error::Unavailable(o.isa)));
    }
    Ok(())
}

/// Runs `f` on a pool of `threads` workers (one per CPU for `None`).
pub fn with_threads<T: Send>(threads: Option<usize>, f: impl FnOnce() -> T + Send) -> Result<T> {
    let mut b = rayon::ThreadPoolBuilder::new();
    if let Some(n) = threads {
        b = b.num_threads(n);
    }
    let pool = b
        .build()
        .map_err(|e| BuildError::Options(format!("thread pool: {e}")))?;
    Ok(pool.install(f))
}

/// The K nearest curves of every row: N × K global rows (-1 none) and distances (NaN none).
pub fn neighbours(p: &Prepared, o: &Options) -> Result<(Vec<i32>, Vec<f32>)> {
    let (n, k) = (p.curves.len(), o.k);
    let mut ids = vec![-1i32; n * k];
    let mut dist = vec![f32::NAN; n * k];
    let pool_of: Vec<usize> = p.curves.iter().map(|c| c.pool as usize).collect();
    let groups: Vec<u32> = p.curves.iter().map(|c| c.group).collect();
    ids.par_chunks_mut(k)
        .zip(dist.par_chunks_mut(k))
        .enumerate()
        .try_for_each_init(
            Vec::new,
            |buf: &mut Vec<f32>, (i, (ri, di))| -> Result<()> {
                let pool = &p.pools[pool_of[i]];
                let set = p.set(pool);
                buf.resize(pool.rows, 0.0);
                let params = Params {
                    s: o.grid,
                    min_overlap: o.min_overlap,
                    scaled: pool.scaled,
                };
                atlas_core::distances(p.curve(i), &set, &params, o.isa, buf)?;
                let g = &groups[pool.start..pool.start + pool.rows];
                let best = atlas_core::top_k(buf, k, |r| g[r as usize] == groups[i], o.isa)?;
                for (j, (row, d)) in best.into_iter().enumerate() {
                    ri[j] = (pool.start + row as usize) as i32;
                    di[j] = d;
                }
                Ok(())
            },
        )?;
    Ok((ids, dist))
}

fn write(path: &Path, bytes: &[u8]) -> Result<()> {
    std::fs::write(path, bytes).map_err(|e| BuildError::Io(path.to_path_buf(), e))
}

fn le_bytes_f32(v: &[f32]) -> Vec<u8> {
    v.iter().flat_map(|x| x.to_le_bytes()).collect()
}

/// Reads `SNAPSHOT/similarity/input.json` and writes the similarity files next to it, then the runs' change points,
/// distances and σ.
pub fn precompute(snapshot: &Path, o: &Options) -> Result<Summary> {
    check_options(o)?;
    let start = Instant::now();
    let curves = input::read(snapshot)?;
    if curves.len() > i32::MAX as usize {
        return Err(BuildError::Input(format!(
            "{} curves are more than int32 rows",
            curves.len()
        )));
    }
    let (prepared, (ids, dist)) = with_threads(o.threads, || -> Result<_> {
        let p = input::prepare(&curves, o.resolution, o.isa)?;
        let nb = neighbours(&p, o)?;
        Ok((p, nb))
    })??;

    let dir = snapshot.join("similarity");
    // rows files of an earlier precompute with more rows would be left behind
    let old = std::fs::read_dir(&dir).map_err(|e| BuildError::Io(dir.clone(), e))?;
    for e in old {
        let e = e.map_err(|e| BuildError::Io(dir.clone(), e))?;
        let name = e.file_name().to_string_lossy().into_owned();
        if name.starts_with("rows-") && name.ends_with(".f32") {
            std::fs::remove_file(e.path()).map_err(|err| BuildError::Io(e.path(), err))?;
        }
    }

    let r = o.resolution;
    let n = prepared.curves.len();
    let mut files = Vec::new();
    let mut written = Vec::new();
    for (fi, chunk) in prepared.rows.chunks(o.rows_per_file * r).enumerate() {
        let name = format!("rows-{fi:04}.f32");
        let bytes = le_bytes_f32(chunk);
        files.push(FileEntry {
            path: format!("similarity/{name}"),
            rows: chunk.len() / r,
            bytes: bytes.len(),
            sha256: sha256_hex(&bytes),
        });
        write(&dir.join(&name), &bytes)?;
        written.push(dir.join(&name));
    }
    let ib: Vec<u8> = ids.iter().flat_map(|x| x.to_le_bytes()).collect();
    let db = le_bytes_f32(&dist);
    for (name, bytes) in [("topk.i32", &ib), ("topk.f32", &db)] {
        files.push(FileEntry {
            path: format!("similarity/{name}"),
            rows: n,
            bytes: bytes.len(),
            sha256: sha256_hex(bytes),
        });
        write(&dir.join(name), bytes)?;
        written.push(dir.join(name));
    }

    let cs = &prepared.curves;
    let index = Index {
        format: INDEX_FORMAT,
        resolution: r,
        grid: o.grid,
        k: o.k,
        min_overlap: o.min_overlap,
        method: method_sentence(r, o.grid, o.min_overlap),
        versions: Versions {
            atlas_core: atlas_core::VERSION,
            atlas_build: VERSION,
            rustc: RUSTC,
        },
        isa: o.isa.name(),
        row_bytes: r * 4,
        rows_per_file: o.rows_per_file,
        files,
        curves: Curves {
            id: cs.iter().map(|c| c.id.as_str()).collect(),
            kind: cs.iter().map(|c| c.kind.as_str()).collect(),
            value_type: cs.iter().map(|c| c.value_type.as_deref()).collect(),
            study_key: cs.iter().map(|c| c.study_key.as_deref()).collect(),
            entity_id: cs.iter().map(|c| c.entity_id.as_str()).collect(),
            condition: cs.iter().map(|c| &c.condition).collect(),
            source: cs.iter().map(|c| c.source.as_deref()).collect(),
            t0: prepared.t0.clone(),
            t1: prepared.t1.clone(),
            noise: cs.iter().map(|c| c.noise).collect(),
            n_points: cs.iter().map(|c| c.times.len()).collect(),
            pool: cs.iter().map(|c| c.pool).collect(),
        },
        pools: prepared
            .pools
            .iter()
            .map(|p| PoolEntry {
                pool: p.pool,
                kind: &p.kind,
                value_type: p.value_type.as_deref(),
                scaled: p.scaled,
                rows: p.rows,
            })
            .collect(),
        left_out: prepared.left_out,
    };
    let mut json =
        serde_json::to_vec(&index).map_err(|e| BuildError::Options(format!("index.json: {e}")))?;
    json.push(b'\n');
    let path = dir.join("index.json");
    write(&path, &json)?;
    written.push(path);
    written.extend(changepoints(snapshot, o)?);
    written.extend(distances_step(snapshot, o)?);
    written.extend(sigma_step(snapshot, o)?);
    Ok(Summary {
        rows: n,
        pools: prepared.pools.len(),
        left_out: prepared.left_out,
        files: written,
        isa: o.isa,
        seconds: start.elapsed().as_secs_f64(),
    })
}
