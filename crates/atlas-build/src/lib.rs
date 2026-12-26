//! `atlas-build`: the similarity files of an atlas snapshot (`atlas/FORMAT.md`, "similarity/"), the change points
//! of its runs' stored trajectories, the distance of each run to the measured data, the entropy production rate σ of
//! each run's model as fitted, and a benchmark of the kernels.
//! The kernels are `atlas-core`'s; this crate reads `similarity/input.json`, builds the pools, resamples, runs the
//! top-k search in parallel and writes the files.
//!
//! The output depends only on the input and the options: rows are ordered by pool and then by curve id, every
//! query is computed independently (so the thread count does not matter), and every instruction set gives the
//! same bits. Only the `isa` field of `index.json`, `changepoints.json`, `distances.json` and `sigma.json` names the
//! instruction set that ran.

pub mod bench;
pub mod changepoints;
pub mod distances;
pub mod input;
pub mod precompute;
pub mod sigma;

use std::fmt;
use std::path::PathBuf;

/// Version of this crate (`versions."atlas-build"`).
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
/// Version of the compiler that built it (`versions.rustc`).
pub const RUSTC: &str = env!("ATLAS_RUSTC_VERSION");
/// Rows per `rows-NNNN.f32` file.
pub const ROWS_PER_FILE: usize = 4096;

/// Why a build failed.
#[derive(Debug)]
pub enum BuildError {
    /// Reading or writing a file.
    Io(PathBuf, std::io::Error),
    /// An input file is not valid JSON of the expected shape.
    Json(PathBuf, serde_json::Error),
    /// `input.json` breaks a rule of `FORMAT.md`.
    Input(String),
    /// `changepoints-input.json` breaks a rule of `FORMAT.md`.
    Changepoints(String),
    /// `distances-input.json` breaks a rule of `FORMAT.md`.
    Distances(String),
    /// A run's `engine/fluxes.json` or `fitted-fluxes.f64` breaks a rule of `FORMAT.md`.
    Sigma(String),
    /// An option is out of range.
    Options(String),
    /// A kernel refused its inputs.
    Kernel(atlas_core::Error),
}

impl fmt::Display for BuildError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            BuildError::Io(p, e) => write!(f, "{}: {e}", p.display()),
            BuildError::Json(p, e) => write!(f, "{}: {e}", p.display()),
            BuildError::Input(m) => write!(f, "input.json: {m}"),
            BuildError::Changepoints(m) => write!(f, "changepoints-input.json: {m}"),
            BuildError::Distances(m) => write!(f, "distances-input.json: {m}"),
            BuildError::Sigma(m) => write!(f, "σ: {m}"),
            BuildError::Options(m) => write!(f, "{m}"),
            BuildError::Kernel(e) => write!(f, "kernel: {e}"),
        }
    }
}

impl std::error::Error for BuildError {}

impl From<atlas_core::Error> for BuildError {
    fn from(e: atlas_core::Error) -> Self {
        BuildError::Kernel(e)
    }
}

/// Result of a build.
pub type Result<T> = std::result::Result<T, BuildError>;

/// Lower-case hex sha256.
pub fn sha256_hex(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    let d = Sha256::digest(bytes);
    let mut s = String::with_capacity(64);
    for b in d {
        s.push_str(&format!("{b:02x}"));
    }
    s
}

/// The method sentence shown with every result, with R, S and the overlap filled in.
pub fn method_sentence(r: usize, s: usize, min_overlap: f32) -> String {
    let overlap = if min_overlap == 0.5 {
        "half".to_string()
    } else {
        format!("{min_overlap}")
    };
    format!(
        "Linear interpolation of each curve onto {r} points over its own time range (minutes), compared on {s} \
         points over the range both curves share (at least {overlap} of this curve's range), as the root mean \
         square difference, in noise units where both noises are known and unscaled otherwise. Similar means this \
         readout cannot tell the two apart; it does not mean the biology is the same."
    )
}
