//! `atlas-build precompute`, the change-point step, on an invented input (every number below is made up): the
//! written change points are those of atlas-core's scalar detector mapped to times, `isa` names the instruction
//! set that ran, a series that cannot be searched is listed with its reason, and no input means no step.

use atlas_core::changepoint::{detect_batch_isa, Change, Penalty, FLOOR};
use atlas_core::Isa;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Command;

/// Uneven times, so that an index written for a time shows.
fn times(n: usize) -> Vec<f64> {
    (0..n).map(|i| (i * i) as f64 / 2.0).collect()
}

/// Flat levels of 8 points each, with a small ripple.
fn steps(levels: &[f64]) -> Vec<f64> {
    (levels.iter())
        .flat_map(|&l| (0..8).map(move |i| l + 0.01 * (i % 3) as f64))
        .collect()
}

fn series(sbml_id: &str, scenario: &str, times: Vec<f64>, values: Value) -> Value {
    json!({"sbml_id": sbml_id, "entity_id": null, "scenario": scenario, "times": times, "values": values})
}

/// Two series of 16 points (one batch), one of 24, one with gaps and three that cannot be searched.
fn invented() -> Value {
    let up = steps(&[1.0, 4.0]);
    let pulse = steps(&[1.0, 5.0, 2.0]);
    // steps on both sides of the gaps, and two points between them that no detector runs on
    let finite = |v: Vec<f64>| v.into_iter().map(Some);
    let gappy: Vec<Option<f64>> = finite(up.clone())
        .chain([None])
        .chain(finite(vec![9.0, 20.0]))
        .chain([None, None])
        .chain(finite(steps(&[3.0, 0.5])))
        .collect();
    let mut repeated = times(16);
    repeated[5] = repeated[4];
    json!({"format": "chronosptm-atlas-changepoints-input/1", "runs": [
        {"run_id": "invented-run-a", "time_unit": "h", "series": [
            series("X_up", "fit", times(16), json!(up)),
            series("X_pulse", "fit", times(24), json!(pulse)),
            series("X_down", "other", times(16), json!(steps(&[3.0, 0.5]))),
            series("X_gappy", "fit", times(37), json!(gappy)),
            series("X_short", "fit", times(2), json!([0.0, 9.0])),
            series("X_holes", "fit", times(6), json!([1.0, null, 2.0, 9.0, null, null])),
            series("X_repeated", "fit", repeated, json!(up)),
        ]},
        {"run_id": "invented-run-b", "time_unit": null, "series": []},
    ]})
}

fn fresh(name: &str, input: Option<&Value>) -> PathBuf {
    let dir = Path::new(env!("CARGO_TARGET_TMPDIR"))
        .join("atlas-build-changepoints")
        .join(name);
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(dir.join("similarity")).unwrap();
    let similarity = json!({"format": "chronosptm-atlas-similarity-input/1", "curves": []});
    std::fs::write(
        dir.join("similarity/input.json"),
        serde_json::to_vec(&similarity).unwrap(),
    )
    .unwrap();
    for run in ["invented-run-a", "invented-run-b"] {
        std::fs::create_dir_all(dir.join("runs").join(run).join("engine")).unwrap();
    }
    if let Some(input) = input {
        std::fs::write(
            dir.join("runs/changepoints-input.json"),
            serde_json::to_vec(input).unwrap(),
        )
        .unwrap();
    }
    dir
}

fn precompute(snapshot: &Path, extra: &[&str]) -> std::process::Output {
    Command::new(env!("CARGO_BIN_EXE_atlas-build"))
        .arg("precompute")
        .arg(snapshot)
        .args(extra)
        .output()
        .unwrap()
}

fn written(snapshot: &Path, run: &str) -> Value {
    let path = snapshot
        .join("runs")
        .join(run)
        .join("engine/changepoints.json");
    serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap()
}

/// What atlas-core's scalar detector finds, as `[at_time, from_time, to_time]`.
fn detect(times: &[f64], values: &[f64]) -> Value {
    let (mut out, mut counts) = (Vec::<Change>::new(), Vec::new());
    detect_batch_isa(
        values,
        values.len(),
        Penalty::Mbic,
        FLOOR,
        Isa::Scalar,
        &mut out,
        &mut counts,
    )
    .unwrap();
    json!(out
        .iter()
        .map(|c| [times[c.at], times[c.from], times[c.to]])
        .collect::<Vec<_>>())
}

#[test]
fn precompute_writes_change_points_that_equal_detect() {
    let input = invented();
    let dir = fresh("equal", Some(&input));
    let out = precompute(&dir, &[]);
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );

    let got = written(&dir, "invented-run-a");
    assert_eq!(got["format"], "chronosptm-atlas-changepoints/1");
    assert_eq!(got["penalty"], "mbic");
    assert_eq!(got["floor"], 0.1);
    assert_eq!(got["time_unit"], "h");
    assert_eq!(got["isa"], Isa::detect_best().name());
    let listed = got["series"].as_array().unwrap();
    let given = input["runs"][0]["series"].as_array().unwrap();
    assert_eq!(listed.len(), given.len());
    for (s, g) in listed.iter().zip(given) {
        assert_eq!(
            (&s["sbml_id"], &s["scenario"]),
            (&g["sbml_id"], &g["scenario"])
        );
    }
    for i in 0..3 {
        let floats = |v: &Value| -> Vec<f64> {
            v.as_array()
                .unwrap()
                .iter()
                .map(|x| x.as_f64().unwrap())
                .collect()
        };
        let want = detect(&floats(&given[i]["times"]), &floats(&given[i]["values"]));
        assert!(!want.as_array().unwrap().is_empty(), "series {i} has steps");
        assert_eq!(listed[i]["changes"], want, "series {i}");
        assert!(listed[i].get("skipped").is_none(), "series {i}");
    }

    // a run with no series, and no unit is invented
    let empty = written(&dir, "invented-run-b");
    assert_eq!(empty["series"], json!([]));
    assert_eq!(empty["time_unit"], Value::Null);
}

#[test]
fn isa_names_the_instruction_set_asked_for() {
    let dir = fresh("scalar", Some(&invented()));
    let out = precompute(&dir, &["--isa", "scalar"]);
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert_eq!(written(&dir, "invented-run-a")["isa"], "scalar");
}

#[test]
fn each_finite_run_of_a_series_is_searched_on_its_own() {
    let dir = fresh("gaps", Some(&invented()));
    assert!(precompute(&dir, &[]).status.success());
    let got = &written(&dir, "invented-run-a")["series"][3];
    let t = times(37);
    let before = detect(&t[..16], &steps(&[1.0, 4.0]));
    let after = detect(&t[21..], &steps(&[3.0, 0.5]));
    let (before, after) = (before.as_array().unwrap(), after.as_array().unwrap());
    assert!(!before.is_empty() && !after.is_empty());
    let want: Vec<&Value> = before.iter().chain(after).collect();
    assert_eq!(
        *got,
        json!({"sbml_id": "X_gappy", "scenario": "fit", "changes": want, "gaps": 2})
    );
}

#[test]
fn a_series_that_cannot_be_searched_is_skipped_with_its_reason() {
    let dir = fresh("skipped", Some(&invented()));
    assert!(precompute(&dir, &[]).status.success());
    let got = written(&dir, "invented-run-a");
    assert_eq!(
        got["series"][4],
        json!({"sbml_id": "X_short", "scenario": "fit", "changes": [], "skipped": "fewer than 3 points"})
    );
    assert_eq!(
        got["series"][5],
        json!({"sbml_id": "X_holes", "scenario": "fit", "changes": [],
               "skipped": "no run of 3 or more finite points", "gaps": 2})
    );
    assert_eq!(
        got["series"][6],
        json!({"sbml_id": "X_repeated", "scenario": "fit", "changes": [],
               "skipped": "the times do not strictly increase"})
    );
}

#[test]
fn without_an_input_file_there_is_no_step() {
    let dir = fresh("none", None);
    let out = precompute(&dir, &[]);
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(!dir
        .join("runs/invented-run-a/engine/changepoints.json")
        .exists());
}

#[test]
fn an_input_of_another_format_is_refused() {
    let dir = fresh("format", Some(&json!({"format": "other", "runs": []})));
    let out = precompute(&dir, &[]);
    assert!(!out.status.success());
    let err = String::from_utf8_lossy(&out.stderr);
    assert!(err.contains("changepoints-input.json"), "{err}");
}
