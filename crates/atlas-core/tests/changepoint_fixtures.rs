//! `tests/fixtures/changepoints.json`: 20 INVENTED series and their change points from the scalar detector, the file
//! the page's unit test (`atlas/web/tests/unit/changepoints.test.ts`) compares the wasm modules with.
//!
//! This test fails if the file differs from what the detector gives now; write it again with
//! `ATLAS_WRITE_FIXTURES=1 cargo test -p atlas-core --test changepoint_fixtures`.
//!
//! The series are made with + - * / only, and the detector's logarithms are atlas-core's port of libm's `log`
//! (`atlas_core::ln`), so the file is the same on every platform.
#![cfg(not(target_arch = "wasm32"))]

use atlas_core::changepoint::{detect_batch_isa, Change, Penalty, FLOOR};
use atlas_core::Isa;
use std::fmt::Write;

/// Uniform in -0.5..0.5.
fn noise(seed: &mut u64) -> f64 {
    *seed = seed
        .wrapping_mul(6364136223846793005)
        .wrapping_add(1442695040888963407);
    ((*seed >> 11) as f64) / ((1u64 << 53) as f64) - 0.5
}

/// Levels `levels` in equal parts of `n` points, with noise of width `sd`.
fn steps(seed: &mut u64, n: usize, levels: &[f64], sd: f64) -> Vec<f64> {
    (0..n)
        .map(|i| levels[i * levels.len() / n] + sd * noise(seed))
        .collect()
}

/// From 0 to `height` between the indices `a` and `b`, linearly.
fn ramp(seed: &mut u64, n: usize, a: usize, b: usize, height: f64, sd: f64) -> Vec<f64> {
    (0..n)
        .map(|i| {
            let x = (i.clamp(a, b) - a) as f64 / (b - a) as f64;
            height * x + sd * noise(seed)
        })
        .collect()
}

fn series() -> Vec<(&'static str, Vec<f64>)> {
    let s = &mut 19u64;
    let mut with_nan = steps(s, 40, &[0.0, 2.0], 0.1);
    with_nan[7] = f64::NAN;
    vec![
        ("one step up", steps(s, 40, &[0.0, 1.0], 0.0)),
        ("one step down, noise", steps(s, 61, &[3.0, -1.0], 0.5)),
        ("two steps up", steps(s, 90, &[0.0, 1.0, 2.0], 0.1)),
        ("a pulse", steps(s, 75, &[0.0, 4.0, 0.0], 0.3)),
        (
            "five levels",
            steps(s, 120, &[0.0, 5.0, 1.0, 6.0, 2.0], 1.0),
        ),
        ("small step, much noise", steps(s, 100, &[0.0, 0.7], 2.0)),
        ("a late step", steps(s, 30, &[0.0, 0.0, 0.0, 0.0, 1.0], 0.2)),
        ("noise only", steps(s, 50, &[1.0], 1.0)),
        ("ramp", ramp(s, 80, 20, 60, 4.0, 0.0)),
        ("ramp, noise", ramp(s, 100, 30, 50, 3.0, 0.2)),
        ("steep ramp", ramp(s, 40, 18, 22, 2.0, 0.05)),
        ("ramp over the whole range", ramp(s, 60, 0, 59, 5.0, 0.0)),
        ("flat", vec![2.5; 50]),
        ("flat zero", vec![0.0; 40]),
        ("no points", vec![]),
        ("one point", vec![1.0]),
        ("two points", vec![0.0, 1.0]),
        ("three points", vec![0.0, 0.0, 9.0]),
        ("a NaN", with_nan),
        (
            "quantised",
            steps(s, 90, &[0.0, 1.0, 0.0], 1.0)
                .iter()
                .map(|v| (v * 2.0).round() / 2.0)
                .collect(),
        ),
    ]
}

/// The changes of one series as a JSON array of `[at, from, to]`.
fn changes(y: &[f64], pen: Penalty) -> String {
    let (mut out, mut counts) = (Vec::new(), Vec::new());
    detect_batch_isa(y, y.len(), pen, FLOOR, Isa::Scalar, &mut out, &mut counts).unwrap();
    let triple = |c: &Change| format!("[{},{},{}]", c.at, c.from, c.to);
    format!("[{}]", out.iter().map(triple).collect::<Vec<_>>().join(","))
}

fn fixture() -> String {
    let mut json = format!(
        "{{\n\"note\": \"INVENTED series; written by crates/atlas-core/tests/changepoint_fixtures.rs\",\n\"floor\": {FLOOR},\n\"series\": [\n"
    );
    let all = series();
    for (i, (name, y)) in all.iter().enumerate() {
        let values: Vec<String> = y
            .iter()
            .map(|v| {
                if v.is_nan() {
                    "null".into()
                } else {
                    v.to_string()
                }
            })
            .collect();
        let comma = if i + 1 < all.len() { "," } else { "" };
        writeln!(
            json,
            "{{\"name\": \"{name}\", \"y\": [{}], \"mbic\": {}, \"bic\": {}}}{comma}",
            values.join(","),
            changes(y, Penalty::Mbic),
            changes(y, Penalty::Bic),
        )
        .unwrap();
    }
    json.push_str("]\n}\n");
    json
}

#[test]
fn changepoint_fixtures_are_up_to_date() {
    let path =
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/changepoints.json");
    let want = fixture();
    if std::env::var_os("ATLAS_WRITE_FIXTURES").is_some() {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, &want).unwrap();
        return;
    }
    let have = std::fs::read_to_string(&path).unwrap_or_default();
    assert!(
        have.replace("\r\n", "\n") == want,
        "{} is out of date: run ATLAS_WRITE_FIXTURES=1 cargo test -p atlas-core --test changepoint_fixtures",
        path.display()
    );
}
