//! `atlas-build precompute`, the distance step: reads `runs/distances-input.json` (written by the gather: each run's
//! measured values paired with its stored fitted values by the site's residual rules, `atlas/FORMAT.md`) and writes
//! `runs/distances.json`, the residual sum of squares per entity and per run with atlas-core's `rss_batch`, as the
//! page runs it. The pairing and the left-out counts are the gather's; this step only sums.

use crate::precompute::Options;
use crate::{BuildError, Result};
use atlas_core::rss_batch;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// `format` of `runs/distances-input.json`.
pub const INPUT_FORMAT: &str = "chronosptm-atlas-distances-input/1";
/// `format` of `runs/distances.json`.
pub const FORMAT: &str = "chronosptm-atlas-distances/1";

#[derive(Deserialize)]
struct InputFile {
    format: String,
    runs: Vec<Run>,
}

#[derive(Deserialize)]
struct Run {
    run_id: String,
    study_key: String,
    left_out: Vec<LeftOut>,
    entities: Vec<Entity>,
}

/// One entity's paired points, in the measured order: equal lengths, a missing side null.
#[derive(Deserialize)]
struct Entity {
    entity_id: String,
    entity_kind: String,
    times: Vec<Option<f64>>,
    measured: Vec<Option<f64>>,
    model: Vec<Option<f64>>,
    left_out: Vec<LeftOut>,
}

/// How many values were left out for one reason (the gather's words).
#[derive(Deserialize, Serialize)]
struct LeftOut {
    reason: String,
    count: u64,
}

#[derive(Serialize)]
struct Output<'a> {
    format: &'static str,
    isa: &'static str,
    runs: Vec<RunDistance<'a>>,
}

#[derive(Serialize)]
struct RunDistance<'a> {
    run_id: &'a str,
    study_key: &'a str,
    total: Total<'a>,
    entities: Vec<EntityDistance<'a>>,
}

#[derive(Serialize)]
struct Total<'a> {
    rss: Option<f64>,
    n: u32,
    left_out: &'a [LeftOut],
}

#[derive(Serialize)]
struct EntityDistance<'a> {
    entity_id: &'a str,
    entity_kind: &'a str,
    rss: Option<f64>,
    n: u32,
    left_out: &'a [LeftOut],
}

/// A sum, or null when nothing was summed (or the sum is not finite, which JSON cannot hold).
fn sum(rss: f64, n: u32) -> Option<f64> {
    (n > 0 && rss.is_finite()).then_some(rss)
}

/// A side of the pairs as the kernel reads it: null is NaN (missing).
fn side(values: &[Option<f64>]) -> impl Iterator<Item = f64> + '_ {
    values.iter().map(|v| v.unwrap_or(f64::NAN))
}

/// The distances of one run: its entities as one batch (each padded with NaN to the longest), and its total as one
/// series of all its pairs in the order listed.
fn distances<'a>(run: &'a Run, o: &Options) -> Result<RunDistance<'a>> {
    for e in &run.entities {
        if e.measured.len() != e.model.len() || e.times.len() != e.measured.len() {
            return Err(BuildError::Distances(format!(
                "run {:?}, entity {:?} ({}): {} times, {} measured and {} model values",
                run.run_id,
                e.entity_id,
                e.entity_kind,
                e.times.len(),
                e.measured.len(),
                e.model.len()
            )));
        }
    }
    let width = run
        .entities
        .iter()
        .map(|e| e.measured.len())
        .max()
        .unwrap_or(0);
    let rows = run.entities.len();
    let (mut m, mut s) = (vec![f64::NAN; rows * width], vec![f64::NAN; rows * width]);
    for (i, e) in run.entities.iter().enumerate() {
        let at = i * width;
        for (cell, v) in m[at..].iter_mut().zip(side(&e.measured)) {
            *cell = v;
        }
        for (cell, v) in s[at..].iter_mut().zip(side(&e.model)) {
            *cell = v;
        }
    }
    let (mut rss, mut n) = (vec![0.0; rows], vec![0u32; rows]);
    rss_batch(&m, &s, rows, width, o.isa, &mut rss, &mut n)?;

    let all_m: Vec<f64> = run
        .entities
        .iter()
        .flat_map(|e| side(&e.measured))
        .collect();
    let all_s: Vec<f64> = run.entities.iter().flat_map(|e| side(&e.model)).collect();
    let (mut total, mut count) = ([0.0], [0u32]);
    rss_batch(
        &all_m,
        &all_s,
        1,
        all_m.len(),
        o.isa,
        &mut total,
        &mut count,
    )?;

    Ok(RunDistance {
        run_id: &run.run_id,
        study_key: &run.study_key,
        total: Total {
            rss: sum(total[0], count[0]),
            n: count[0],
            left_out: &run.left_out,
        },
        entities: (run.entities.iter().zip(rss).zip(n))
            .map(|((e, rss), n)| EntityDistance {
                entity_id: &e.entity_id,
                entity_kind: &e.entity_kind,
                rss: sum(rss, n),
                n,
                left_out: &e.left_out,
            })
            .collect(),
    })
}

/// Writes `runs/distances.json` and returns its path; nothing when the snapshot has no input file (one gathered
/// without this step).
pub fn distances_step(snapshot: &Path, o: &Options) -> Result<Vec<PathBuf>> {
    let runs = snapshot.join("runs");
    let path = runs.join("distances-input.json");
    let bytes = match std::fs::read(&path) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(BuildError::Io(path, e)),
    };
    let input: InputFile =
        serde_json::from_slice(&bytes).map_err(|e| BuildError::Json(path.clone(), e))?;
    if input.format != INPUT_FORMAT {
        return Err(BuildError::Distances(format!(
            "format is {:?}, expected {INPUT_FORMAT:?}",
            input.format
        )));
    }
    let output = Output {
        format: FORMAT,
        isa: o.isa.name(),
        runs: (input.runs.iter())
            .map(|run| distances(run, o))
            .collect::<Result<_>>()?,
    };
    let path = runs.join("distances.json");
    let mut json = serde_json::to_vec(&output).map_err(|e| BuildError::Json(path.clone(), e))?;
    json.push(b'\n');
    std::fs::write(&path, json).map_err(|e| BuildError::Io(path.clone(), e))?;
    Ok(vec![path])
}
