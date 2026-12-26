//! `atlas-build precompute`, the σ step: for every run whose `engine/` holds the reaction rates of its parity
//! simulation (`fluxes.json` and `fitted-fluxes.f64`, written by the gather: atlas/build/engine.py), writes
//! `engine/sigma.json`, the entropy production rate σ of the model as fitted (`atlas/FORMAT.md`), with atlas-core's
//! `sigma_terms` and `sigma_total`, as the page runs them: per pair of opposite reactions of `knobs.json`
//! (`reaction_pairs`) and in total per time. The pairing and the fluxes are the gather's; this step only computes.
//!
//! Zen mode's Flow view reads it where the browser cannot run the engine, and while the engine warms up.

use crate::precompute::Options;
use crate::{BuildError, Result};
use atlas_core::{sigma_terms, sigma_total};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// `format` of `runs/<run_id>/engine/fluxes.json`.
pub const FLUXES_FORMAT: &str = "chronosptm-atlas-fluxes/1";
/// The fluxes file `fluxes.json` describes.
pub const FLUXES_FILE: &str = "fitted-fluxes.f64";
/// `format` of `runs/<run_id>/engine/sigma.json`.
pub const FORMAT: &str = "chronosptm-atlas-sigma/1";
/// The label of σ (also its kind in atlas.json).
pub const LABEL: &str = "σ, opposite reactions paired (computed by the atlas)";

#[derive(Deserialize)]
struct Fluxes {
    format: String,
    file: String,
    columns: Vec<String>,
    /// the unit of each column (model.json's), null where the model states none
    units: Vec<Option<String>>,
    rows: usize,
    atol: f64,
}

#[derive(Deserialize)]
struct Knobs {
    reaction_pairs: Vec<Pair>,
    unpaired: Vec<String>,
}

/// One pair of opposite reactions (knobs.json): the species the forward reaction produces, and the two reactions.
#[derive(Deserialize)]
struct Pair {
    node: Option<String>,
    forward: String,
    reverse: String,
}

#[derive(Serialize)]
struct Output<'a> {
    format: &'static str,
    label: &'static str,
    unit: Option<String>,
    isa: &'static str,
    atol: f64,
    fluxes: &'static str,
    t: Vec<Option<f64>>,
    total: Vec<Option<f64>>,
    bound: Vec<bool>,
    missing: Vec<u32>,
    n_pairs: usize,
    nodes: Vec<Node<'a>>,
    unpaired: &'a [String],
}

#[derive(Serialize)]
struct Node<'a> {
    node: Option<&'a str>,
    forward: &'a str,
    reverse: &'a str,
    value: Vec<Option<f64>>,
    bound: Vec<bool>,
}

/// A value, or null where it is not finite (which JSON cannot hold). The kernels write no infinity: a term or a total
/// that is not finite is missing, NaN (a term so is counted in `missing`), so null is exactly missing.
fn finite(v: f64) -> Option<f64> {
    v.is_finite().then_some(v)
}

/// σ's unit: k_B times the rate unit of the paired reactions (fluxes.json's `units`), `k_B/min` for `1/min` (and
/// `k_B·<unit>` for any other), when every paired reaction states the same one. None (the readout then says "in the
/// model's units") when two disagree, one states none (or the simulation did not report the reaction), or there is
/// no pair: a unit is never invented.
fn unit(fluxes: &Fluxes, pairs: &[Pair]) -> Option<String> {
    let of = |id: &str| -> Option<&str> {
        let c = fluxes.columns.iter().position(|c| c == id)?;
        fluxes.units[c].as_deref().filter(|u| !u.trim().is_empty())
    };
    let mut units = pairs.iter().flat_map(|p| [of(&p.forward), of(&p.reverse)]);
    let first = units.next()??;
    if !units.all(|u| u == Some(first)) {
        return None;
    }
    Some(match first.strip_prefix("1/") {
        Some(per) => format!("k_B/{per}"),
        None => format!("k_B·{first}"),
    })
}

fn read_json<T: for<'de> Deserialize<'de>>(path: &Path) -> Result<T> {
    let bytes = std::fs::read(path).map_err(|e| BuildError::Io(path.to_path_buf(), e))?;
    serde_json::from_slice(&bytes).map_err(|e| BuildError::Json(path.to_path_buf(), e))
}

/// σ of one run's engine folder, which holds `fluxes.json`.
fn sigma(engine: &Path, o: &Options) -> Result<Vec<u8>> {
    let fluxes_path = engine.join("fluxes.json");
    let fluxes: Fluxes = read_json(&fluxes_path)?;
    let at = |m: String| BuildError::Sigma(format!("{}: {m}", fluxes_path.display()));
    if fluxes.format != FLUXES_FORMAT {
        return Err(at(format!(
            "format is {:?}, expected {FLUXES_FORMAT:?}",
            fluxes.format
        )));
    }
    if fluxes.file != FLUXES_FILE {
        return Err(at(format!(
            "file is {:?}, expected {FLUXES_FILE:?}",
            fluxes.file
        )));
    }
    if fluxes.columns.first().map(String::as_str) != Some("time") {
        return Err(at("the first column is not time".into()));
    }
    if fluxes.units.len() != fluxes.columns.len() {
        return Err(at(format!(
            "{} units for {} columns",
            fluxes.units.len(),
            fluxes.columns.len()
        )));
    }
    let knobs: Knobs = read_json(&engine.join("knobs.json"))?;
    let data_path = engine.join(FLUXES_FILE);
    let bytes = std::fs::read(&data_path).map_err(|e| BuildError::Io(data_path.clone(), e))?;
    let (rows, width) = (fluxes.rows, fluxes.columns.len());
    if Some(bytes.len()) != rows.checked_mul(width).and_then(|c| c.checked_mul(8)) {
        return Err(BuildError::Sigma(format!(
            "{}: {} bytes, but fluxes.json states {rows} rows of {width} columns",
            data_path.display(),
            bytes.len()
        )));
    }
    let data: Vec<f64> = bytes
        .chunks_exact(8)
        .map(|b| f64::from_le_bytes(b.try_into().expect("8 bytes")))
        .collect();

    // the pairs as series, pair-major; a reaction the simulation did not report is missing (NaN) at every time
    let series = |id: &str| -> Vec<f64> {
        match fluxes.columns.iter().position(|c| c == id) {
            Some(c) => (0..rows).map(|r| data[r * width + c]).collect(),
            None => vec![f64::NAN; rows],
        }
    };
    let pairs = &knobs.reaction_pairs;
    let jf: Vec<f64> = pairs.iter().flat_map(|p| series(&p.forward)).collect();
    let jr: Vec<f64> = pairs.iter().flat_map(|p| series(&p.reverse)).collect();
    let (mut value, mut bound) = (vec![0.0; jf.len()], vec![0u8; jf.len()]);
    sigma_terms(&jf, &jr, fluxes.atol, o.isa, &mut value, &mut bound)?;
    let (mut total, mut any, mut missing) = (vec![0.0; rows], vec![0u8; rows], vec![0u32; rows]);
    sigma_total(
        &value,
        &bound,
        pairs.len(),
        rows,
        o.isa,
        &mut total,
        &mut any,
        &mut missing,
    )?;

    let n_pairs = pairs.len();
    let output = Output {
        format: FORMAT,
        label: LABEL,
        unit: unit(&fluxes, pairs),
        isa: o.isa.name(),
        atol: fluxes.atol,
        fluxes: FLUXES_FILE,
        t: (0..rows).map(|r| finite(data[r * width])).collect(),
        // a time whose every term is missing has no total (the kernel's NaN), nor has any time with no pair at all,
        // nor a time whose sum is too large to add up (the kernel's NaN, with fewer missing than pairs, flag false);
        // with some terms missing the total is a lower bound (the kernel's flag). A term that overflowed is missing,
        // and counted, as one whose rate is not finite (the kernel's rule).
        total: (total.iter())
            .map(|&t| if n_pairs == 0 { None } else { finite(t) })
            .collect(),
        bound: any.iter().map(|&b| b != 0).collect(),
        missing,
        n_pairs,
        nodes: (pairs.iter().enumerate())
            .map(|(p, pair)| Node {
                node: pair.node.as_deref(),
                forward: &pair.forward,
                reverse: &pair.reverse,
                value: value[p * rows..(p + 1) * rows]
                    .iter()
                    .map(|&v| finite(v))
                    .collect(),
                bound: bound[p * rows..(p + 1) * rows]
                    .iter()
                    .map(|&b| b != 0)
                    .collect(),
            })
            .collect(),
        unpaired: &knobs.unpaired,
    };
    let mut json =
        serde_json::to_vec(&output).map_err(|e| BuildError::Json(engine.join("sigma.json"), e))?;
    json.push(b'\n');
    Ok(json)
}

/// Writes `engine/sigma.json` for every run of the snapshot whose engine folder holds `fluxes.json`, in the order of
/// the run folders' names, and returns their paths; removes a `sigma.json` left from an earlier precompute where the
/// fluxes are gone (a model that no longer reproduces its run). Nothing when the snapshot has no `runs/`.
pub fn sigma_step(snapshot: &Path, o: &Options) -> Result<Vec<PathBuf>> {
    let runs = snapshot.join("runs");
    let entries = match std::fs::read_dir(&runs) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(BuildError::Io(runs, e)),
    };
    let mut engines = Vec::new();
    for e in entries {
        let e = e.map_err(|err| BuildError::Io(runs.clone(), err))?;
        let engine = e.path().join("engine");
        if engine.is_dir() {
            engines.push(engine);
        }
    }
    engines.sort();
    let mut written = Vec::new();
    for engine in engines {
        let path = engine.join("sigma.json");
        if !engine.join("fluxes.json").is_file() {
            match std::fs::remove_file(&path) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                    return Err(BuildError::Io(path, e))
                }
                _ => continue,
            }
        }
        let json = sigma(&engine, o)?;
        std::fs::write(&path, json).map_err(|e| BuildError::Io(path.clone(), e))?;
        written.push(path);
    }
    Ok(written)
}
