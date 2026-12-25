//! `similarity/input.json`: reading, the curves left out, the pools, resampling.

use crate::{BuildError, Result};
use atlas_core::Isa;
use rayon::prelude::*;
use serde::Deserialize;
use std::collections::{BTreeMap, HashSet};
use std::path::Path;

/// `format` of `similarity/input.json`.
pub const INPUT_FORMAT: &str = "chronosptm-atlas-similarity-input/1";

#[derive(Deserialize)]
struct InputFile {
    format: String,
    curves: Vec<InputCurve>,
}

/// One curve of `input.json`. Times are minutes; `noise` is the noise SD or null.
#[derive(Deserialize, Debug, Clone)]
pub struct InputCurve {
    pub id: String,
    pub kind: String,
    #[serde(default)]
    pub value_type: Option<String>,
    #[serde(default)]
    pub study_key: Option<String>,
    pub entity_id: String,
    /// Written to the curve table as given (a string or null).
    #[serde(default)]
    pub condition: serde_json::Value,
    #[serde(default)]
    pub source: Option<String>,
    #[serde(default)]
    pub noise: Option<f64>,
    pub times_min: Vec<Option<f64>>,
    pub values: Vec<Option<f64>>,
}

/// Curves that are in no pool (`left_out` of `index.json`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, serde::Serialize)]
pub struct LeftOut {
    /// All knot values equal.
    pub flat: usize,
    /// One time only.
    pub single_time: usize,
    /// Times not strictly increasing (after conversion to float32).
    pub not_increasing: usize,
}

/// A curve in a pool, with its knots in float32.
#[derive(Debug, Clone)]
pub struct Kept {
    pub id: String,
    pub kind: String,
    pub value_type: Option<String>,
    pub study_key: Option<String>,
    pub entity_id: String,
    pub condition: serde_json::Value,
    pub source: Option<String>,
    pub noise: Option<f32>,
    pub times: Vec<f32>,
    pub values: Vec<f32>,
    pub pool: u32,
    /// Curves with the same (study, entity) share a group and are never each other's neighbours.
    pub group: u32,
}

/// A pool: (kind, value_type, scaled), its rows `start..start + rows`.
#[derive(Debug, Clone)]
pub struct Pool {
    pub pool: u32,
    pub kind: String,
    pub value_type: Option<String>,
    pub scaled: bool,
    pub start: usize,
    pub rows: usize,
}

/// The input resampled: curves in row order (by pool, then id), rows N × R.
#[derive(Debug, Clone)]
pub struct Prepared {
    pub curves: Vec<Kept>,
    pub pools: Vec<Pool>,
    pub left_out: LeftOut,
    pub r: usize,
    pub rows: Vec<f32>,
    pub t0: Vec<f32>,
    pub t1: Vec<f32>,
    /// NaN where unknown.
    pub noise: Vec<f32>,
}

/// Reads `SNAPSHOT/similarity/input.json`.
pub fn read(snapshot: &Path) -> Result<Vec<InputCurve>> {
    let path = snapshot.join("similarity").join("input.json");
    let bytes = std::fs::read(&path).map_err(|e| BuildError::Io(path.clone(), e))?;
    let file: InputFile =
        serde_json::from_slice(&bytes).map_err(|e| BuildError::Json(path.clone(), e))?;
    if file.format != INPUT_FORMAT {
        return Err(BuildError::Input(format!(
            "format is {:?}, expected {INPUT_FORMAT:?}",
            file.format
        )));
    }
    Ok(file.curves)
}

/// How a curve is classified.
enum Class {
    Kept(Vec<f32>, Vec<f32>, Option<f32>),
    SingleTime,
    NotIncreasing,
    Flat,
}

/// Checks one curve and converts it to float32. Left-out tests, in order: one time, times not strictly
/// increasing, all values equal.
fn classify(c: &InputCurve) -> Result<Class> {
    let bad = |what: &str| BuildError::Input(format!("curve {:?}: {what}", c.id));
    if c.times_min.len() != c.values.len() {
        return Err(bad(&format!(
            "{} times but {} values",
            c.times_min.len(),
            c.values.len()
        )));
    }
    if c.times_min.is_empty() {
        return Err(bad("no points"));
    }
    let f32_of = |x: Option<f64>, what: &str, j: usize| -> Result<f32> {
        let x = x.ok_or_else(|| {
            bad(&format!(
                "{what} {j} is null (missing values must not be in the input)"
            ))
        })?;
        let y = x as f32;
        if y.is_finite() {
            Ok(y)
        } else {
            Err(bad(&format!("{what} {j} ({x}) is not a finite float32")))
        }
    };
    let times = (c.times_min.iter().enumerate())
        .map(|(j, &x)| f32_of(x, "time", j))
        .collect::<Result<Vec<_>>>()?;
    let values = (c.values.iter().enumerate())
        .map(|(j, &x)| f32_of(x, "value", j))
        .collect::<Result<Vec<_>>>()?;
    let noise = match c.noise {
        None => None,
        Some(x) => {
            let y = x as f32;
            if !(y.is_finite() && y >= 0.0) {
                return Err(bad(&format!("noise {x} is not a finite float32 >= 0")));
            }
            Some(y)
        }
    };
    Ok(if times.len() == 1 {
        Class::SingleTime
    } else if !times.windows(2).all(|w| w[0] < w[1]) {
        Class::NotIncreasing
    } else if values.iter().all(|&v| v == values[0]) {
        Class::Flat
    } else {
        Class::Kept(times, values, noise)
    })
}

type PoolKey = (String, Option<String>, bool);

/// Leaves out the curves no pool takes, builds the pools (sorted by kind, value type, scaled) with their curves
/// sorted by id, and resamples every curve onto `r` points (in parallel, with `isa`).
pub fn prepare(input: &[InputCurve], r: usize, isa: Isa) -> Result<Prepared> {
    atlas_core::check_resolution(r)?;
    let mut seen = HashSet::new();
    for c in input {
        if !seen.insert(c.id.as_str()) {
            return Err(BuildError::Input(format!(
                "curve id {:?} occurs twice",
                c.id
            )));
        }
    }
    let classes = input.par_iter().map(classify).collect::<Result<Vec<_>>>()?;
    let mut left_out = LeftOut::default();
    let mut by_pool: BTreeMap<PoolKey, Vec<Kept>> = BTreeMap::new();
    for (c, class) in input.iter().zip(classes) {
        let (times, values, noise) = match class {
            Class::Kept(t, v, n) => (t, v, n),
            Class::SingleTime => {
                left_out.single_time += 1;
                continue;
            }
            Class::NotIncreasing => {
                left_out.not_increasing += 1;
                continue;
            }
            Class::Flat => {
                left_out.flat += 1;
                continue;
            }
        };
        let key = (c.kind.clone(), c.value_type.clone(), noise.is_some());
        by_pool.entry(key).or_default().push(Kept {
            id: c.id.clone(),
            kind: c.kind.clone(),
            value_type: c.value_type.clone(),
            study_key: c.study_key.clone(),
            entity_id: c.entity_id.clone(),
            condition: c.condition.clone(),
            source: c.source.clone(),
            noise,
            times,
            values,
            pool: 0,
            group: 0,
        });
    }
    let mut curves = Vec::new();
    let mut pools = Vec::new();
    for (p, ((kind, value_type, scaled), mut members)) in by_pool.into_iter().enumerate() {
        members.sort_by(|a, b| a.id.cmp(&b.id));
        pools.push(Pool {
            pool: p as u32,
            kind,
            value_type,
            scaled,
            start: curves.len(),
            rows: members.len(),
        });
        for mut m in members {
            m.pool = p as u32;
            curves.push(m);
        }
    }
    let mut groups: BTreeMap<(Option<String>, String), u32> = BTreeMap::new();
    for c in curves.iter_mut() {
        let next = groups.len() as u32;
        c.group = *groups
            .entry((c.study_key.clone(), c.entity_id.clone()))
            .or_insert(next);
    }
    let mut rows = vec![0.0f32; curves.len() * r];
    rows.par_chunks_mut(r)
        .zip(curves.par_iter())
        .try_for_each(|(row, c)| atlas_core::resample(&c.times, &c.values, r, isa, row))?;
    let t0 = curves.iter().map(|c| c.times[0]).collect();
    let t1 = curves.iter().map(|c| c.times[c.times.len() - 1]).collect();
    let noise = curves.iter().map(|c| c.noise.unwrap_or(f32::NAN)).collect();
    Ok(Prepared {
        curves,
        pools,
        left_out,
        r,
        rows,
        t0,
        t1,
        noise,
    })
}

impl Prepared {
    /// The curves of pool `p` as a candidate set.
    pub fn set(&self, p: &Pool) -> atlas_core::CurveSet<'_> {
        let (a, b) = (p.start, p.start + p.rows);
        atlas_core::CurveSet {
            r: self.r,
            rows: &self.rows[a * self.r..b * self.r],
            t0: &self.t0[a..b],
            t1: &self.t1[a..b],
            noise: &self.noise[a..b],
        }
    }

    /// Row `i` as a query.
    pub fn curve(&self, i: usize) -> atlas_core::Curve<'_> {
        atlas_core::Curve {
            row: &self.rows[i * self.r..(i + 1) * self.r],
            t0: self.t0[i],
            t1: self.t1[i],
            noise: self.noise[i],
        }
    }
}
