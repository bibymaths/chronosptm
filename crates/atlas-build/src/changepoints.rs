//! `atlas-build precompute`, the change-point step: reads `runs/changepoints-input.json` (written by the gather) and
//! writes `runs/<run_id>/engine/changepoints.json` with atlas-core's detector, as the page runs it.

use crate::precompute::Options;
use crate::{BuildError, Result};
use atlas_core::changepoint::{detect_batch_isa, Change, Penalty, FLOOR};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

/// `format` of `runs/changepoints-input.json`.
pub const INPUT_FORMAT: &str = "chronosptm-atlas-changepoints-input/1";
/// `format` of `runs/<run_id>/engine/changepoints.json`.
pub const FORMAT: &str = "chronosptm-atlas-changepoints/1";

#[derive(Deserialize)]
struct InputFile {
    format: String,
    runs: Vec<Run>,
}

#[derive(Deserialize)]
struct Run {
    run_id: String,
    time_unit: Option<String>,
    series: Vec<Series>,
}

/// One state of the model in one scenario. Times are in the run's unit; a missing value is null.
#[derive(Deserialize)]
struct Series {
    sbml_id: String,
    scenario: String,
    times: Vec<f64>,
    values: Vec<Option<f64>>,
}

#[derive(Serialize)]
struct Output<'a> {
    format: &'static str,
    isa: &'static str,
    floor: f64,
    penalty: &'static str,
    time_unit: Option<&'a str>,
    series: Vec<Found<'a>>,
}

#[derive(Serialize)]
struct Found<'a> {
    sbml_id: &'a str,
    scenario: &'a str,
    /// `[at_time, from_time, to_time]` of each change.
    changes: Vec<[f64; 3]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    skipped: Option<&'static str>,
    /// Stretches of missing or non-finite values, which no change spans.
    #[serde(skip_serializing_if = "is_zero")]
    gaps: usize,
}

fn is_zero(n: &usize) -> bool {
    *n == 0
}

/// A run of consecutive finite values: the index of its first point and the values.
type FiniteRun = (usize, Vec<f64>);

/// Runs of one length: the (series, first index) of each, and their values one after another.
type Batch = (Vec<(usize, usize)>, Vec<f64>);

/// The runs of consecutive finite values of a series, each with the index of its first point, and the number of
/// stretches of missing or non-finite values between and around them.
fn finite_runs(values: &[Option<f64>]) -> (Vec<FiniteRun>, usize) {
    let mut runs: Vec<FiniteRun> = Vec::new();
    let (mut gaps, mut in_gap) = (0, false);
    for (i, v) in values.iter().enumerate() {
        match v.filter(|x| x.is_finite()) {
            Some(x) => {
                match runs.last_mut() {
                    Some((_, run)) if !in_gap => run.push(x),
                    _ => runs.push((i, vec![x])),
                }
                in_gap = false;
            }
            None => {
                gaps += usize::from(!in_gap);
                in_gap = true;
            }
        }
    }
    (runs, gaps)
}

/// The finite runs of a series long enough to search and its number of gaps, or why nothing of it can be searched.
fn searchable(s: &Series) -> (std::result::Result<Vec<FiniteRun>, &'static str>, usize) {
    let (mut runs, gaps) = finite_runs(&s.values);
    runs.retain(|(_, run)| run.len() >= 3);
    let found = if s.values.len() < 3 {
        Err("fewer than 3 points")
    } else if !s.times.windows(2).all(|w| w[0] < w[1]) {
        Err("the times do not strictly increase")
    } else if runs.is_empty() {
        Err("no run of 3 or more finite points")
    } else {
        Ok(runs)
    };
    (found, gaps)
}

/// The change points of every series of a run, in the input's order. Each finite run of a series is searched on
/// its own; runs of equal length are one batch.
fn search<'a>(run: &'a Run, o: &Options) -> Result<Vec<Found<'a>>> {
    let mut found = Vec::with_capacity(run.series.len());
    let mut batches: BTreeMap<usize, Batch> = BTreeMap::new(); // by length
    for (i, s) in run.series.iter().enumerate() {
        if s.times.len() != s.values.len() {
            return Err(BuildError::Changepoints(format!(
                "run {:?}, {:?}: {} times but {} values",
                run.run_id,
                s.sbml_id,
                s.times.len(),
                s.values.len()
            )));
        }
        let (searched, gaps) = searchable(s);
        let skipped = match searched {
            Ok(runs) => {
                for (first, values) in runs {
                    let (members, ys) = batches.entry(values.len()).or_default();
                    members.push((i, first));
                    ys.extend(values);
                }
                None
            }
            Err(why) => Some(why),
        };
        found.push(Found {
            sbml_id: &s.sbml_id,
            scenario: &s.scenario,
            changes: Vec::new(),
            skipped,
            gaps,
        });
    }
    let (mut out, mut counts) = (Vec::<Change>::new(), Vec::new());
    for (n, (members, ys)) in batches {
        detect_batch_isa(&ys, n, Penalty::Mbic, FLOOR, o.isa, &mut out, &mut counts)?;
        let mut rest = out.as_slice();
        for (&(i, first), &count) in members.iter().zip(&counts) {
            let (own, later) = rest.split_at(count as usize);
            rest = later;
            let t = &run.series[i].times[first..];
            (found[i].changes).extend(own.iter().map(|c| [t[c.at], t[c.from], t[c.to]]));
        }
    }
    // a series' runs can be in several batches: put its changes back in time order
    for f in &mut found {
        f.changes.sort_by(|a, b| a[0].total_cmp(&b[0]));
    }
    Ok(found)
}

/// Writes every run's `engine/changepoints.json` and returns their paths; nothing when the snapshot has no input
/// file (one gathered without this step).
pub fn changepoints(snapshot: &Path, o: &Options) -> Result<Vec<PathBuf>> {
    let runs = snapshot.join("runs");
    let path = runs.join("changepoints-input.json");
    let bytes = match std::fs::read(&path) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(BuildError::Io(path, e)),
    };
    let input: InputFile =
        serde_json::from_slice(&bytes).map_err(|e| BuildError::Json(path.clone(), e))?;
    if input.format != INPUT_FORMAT {
        return Err(BuildError::Changepoints(format!(
            "format is {:?}, expected {INPUT_FORMAT:?}",
            input.format
        )));
    }
    let mut written = Vec::new();
    for run in &input.runs {
        let output = Output {
            format: FORMAT,
            isa: o.isa.name(),
            floor: FLOOR,
            penalty: "mbic",
            time_unit: run.time_unit.as_deref(),
            series: search(run, o)?,
        };
        let path = runs.join(&run.run_id).join("engine/changepoints.json");
        let mut json =
            serde_json::to_vec(&output).map_err(|e| BuildError::Json(path.clone(), e))?;
        json.push(b'\n');
        std::fs::write(&path, json).map_err(|e| BuildError::Io(path.clone(), e))?;
        written.push(path);
    }
    Ok(written)
}
