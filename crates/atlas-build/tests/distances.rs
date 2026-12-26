//! `atlas-build precompute`, the distance step, on an invented input (every number below is made up): the written
//! distances are atlas-core's `rss_batch` (scalar) of the gather's pairs, per entity and in total; a null on either
//! side is left out and not counted; the gather's left-out counts are copied; `isa` names the instruction set that
//! ran; no input means no step.

use atlas_core::{rss_batch, Isa};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Command;

fn left(reason: &str, count: u64) -> Value {
    json!({"reason": reason, "count": count})
}

/// Two runs: one with three entities (lengths 7, 4 and 0, nulls on both sides), one with none.
fn invented() -> Value {
    json!({"format": "chronosptm-atlas-distances-input/1", "runs": [
        {"run_id": "invented-run-a", "study_key": "Invented2026",
         "left_out": [left("the measured value is null (missing)", 2), left("the run’s value at this time is null", 1)],
         "entities": [
            {"entity_id": "Q00001-S-5-phospho", "entity_kind": "ptm_site",
             "times": [0.0, 5.0, 15.0, 30.0, 60.0, 90.0, 120.0],
             "measured": [0.0, 0.41, 0.93, 1.2, 0.8, null, 0.35],
             "model": [0.0, 0.5, 1.01, 1.1, null, 0.6, 0.3],
             "left_out": [left("the measured value is null (missing)", 1),
                          left("the run’s value at this time is null", 1)]},
            {"entity_id": "Q00001", "entity_kind": "protein", "times": [0.0, 30.0, 60.0, 120.0],
             "measured": [0.0, -0.2, -0.45, -0.7], "model": [0.0, -0.25, -0.4, -0.71], "left_out": []},
            {"entity_id": "Q00002", "entity_kind": "transcript", "times": [], "measured": [], "model": [],
             "left_out": [left("the measured value is null (missing)", 1)]}]},
        {"run_id": "invented-run-b", "study_key": "Invented2026",
         "left_out": [left("the run has no fitted value at this entity, condition and measured time", 12)],
         "entities": []},
    ]})
}

fn fresh(name: &str, input: Option<&Value>) -> PathBuf {
    let dir = Path::new(env!("CARGO_TARGET_TMPDIR"))
        .join("atlas-build-distances")
        .join(name);
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(dir.join("similarity")).unwrap();
    std::fs::create_dir_all(dir.join("runs")).unwrap();
    let similarity = json!({"format": "chronosptm-atlas-similarity-input/1", "curves": []});
    std::fs::write(
        dir.join("similarity/input.json"),
        serde_json::to_vec(&similarity).unwrap(),
    )
    .unwrap();
    if let Some(input) = input {
        std::fs::write(
            dir.join("runs/distances-input.json"),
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

fn written(snapshot: &Path) -> Value {
    serde_json::from_slice(&std::fs::read(snapshot.join("runs/distances.json")).unwrap()).unwrap()
}

fn values(v: &Value) -> Vec<f64> {
    (v.as_array().unwrap().iter())
        .map(|x| x.as_f64().unwrap_or(f64::NAN))
        .collect()
}

/// atlas-core's scalar kernel on one series: (rss, n).
fn kernel(measured: &[f64], model: &[f64]) -> (f64, u32) {
    let (mut rss, mut n) = ([0.0], [0u32]);
    rss_batch(
        measured,
        model,
        1,
        measured.len(),
        Isa::Scalar,
        &mut rss,
        &mut n,
    )
    .unwrap();
    (rss[0], n[0])
}

#[test]
fn precompute_writes_distances_that_equal_rss_batch() {
    let input = invented();
    let dir = fresh("equal", Some(&input));
    let out = precompute(&dir, &[]);
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let got = written(&dir);
    assert_eq!(got["format"], "chronosptm-atlas-distances/1");
    assert_eq!(got["isa"], Isa::detect_best().name());
    let (runs, given) = (
        got["runs"].as_array().unwrap(),
        input["runs"].as_array().unwrap(),
    );
    assert_eq!(runs.len(), 2);
    let (mut all_m, mut all_s) = (Vec::new(), Vec::new());
    for (e, g) in runs[0]["entities"]
        .as_array()
        .unwrap()
        .iter()
        .zip(given[0]["entities"].as_array().unwrap())
    {
        assert_eq!(
            (&e["entity_id"], &e["entity_kind"], &e["left_out"]),
            (&g["entity_id"], &g["entity_kind"], &g["left_out"])
        );
        let (m, s) = (values(&g["measured"]), values(&g["model"]));
        let (rss, n) = kernel(&m, &s);
        assert_eq!(e["n"], n, "{}", e["entity_id"]);
        if n == 0 {
            assert_eq!(e["rss"], Value::Null, "{}", e["entity_id"]);
        } else {
            assert_eq!(
                e["rss"].as_f64().unwrap().to_bits(),
                rss.to_bits(),
                "{}",
                e["entity_id"]
            );
        }
        all_m.extend(m);
        all_s.extend(s);
    }
    // the total is the kernel's sum of all the run's pairs, as one series, in the order listed
    let (rss, n) = kernel(&all_m, &all_s);
    assert_eq!(n, 9);
    let total = &runs[0]["total"];
    assert_eq!(
        (total["rss"].as_f64().unwrap().to_bits(), &total["n"]),
        (rss.to_bits(), &json!(9))
    );
    assert_eq!(total["left_out"], given[0]["left_out"]);
    assert_eq!(
        (&runs[0]["run_id"], &runs[0]["study_key"]),
        (&given[0]["run_id"], &given[0]["study_key"])
    );
    // a run with nothing paired
    assert_eq!(
        runs[1],
        json!({"run_id": "invented-run-b", "study_key": "Invented2026",
               "total": {"rss": null, "n": 0, "left_out": given[1]["left_out"]}, "entities": []})
    );
}

#[test]
fn a_null_on_either_side_is_left_out_and_not_counted() {
    let dir = fresh("nulls", Some(&invented()));
    assert!(precompute(&dir, &[]).status.success());
    let site = &written(&dir)["runs"][0]["entities"][0];
    // 0.09² + 0.08² + 0.1² + 0.05² over the four points where both sides are numbers (and 0 at time 0)
    assert_eq!(site["n"], 5);
    let want = (0.41f64 - 0.5).powi(2)
        + (0.93f64 - 1.01).powi(2)
        + (1.2f64 - 1.1).powi(2)
        + (0.35f64 - 0.3).powi(2);
    assert!((site["rss"].as_f64().unwrap() - want).abs() < 1e-15);
    assert_eq!(
        written(&dir)["runs"][0]["entities"][2],
        json!({"entity_id": "Q00002", "entity_kind": "transcript", "rss": null, "n": 0,
               "left_out": [left("the measured value is null (missing)", 1)]})
    );
}

#[test]
fn every_isa_writes_the_same_distances() {
    let want = {
        let dir = fresh("isa-scalar", Some(&invented()));
        let out = precompute(&dir, &["--isa", "scalar"]);
        assert!(out.status.success());
        let got = written(&dir);
        assert_eq!(got["isa"], "scalar");
        std::fs::read(dir.join("runs/distances.json")).unwrap()
    };
    for isa in Isa::available() {
        let dir = fresh(&format!("isa-{}", isa.name()), Some(&invented()));
        assert!(precompute(&dir, &["--isa", isa.name()]).status.success());
        let got = std::fs::read(dir.join("runs/distances.json")).unwrap();
        let same = String::from_utf8(want.clone())
            .unwrap()
            .replace("\"isa\":\"scalar\"", &format!("\"isa\":\"{}\"", isa.name()));
        assert_eq!(String::from_utf8(got).unwrap(), same, "{isa}");
    }
}

#[test]
fn without_an_input_file_there_is_no_distance_step() {
    let dir = fresh("none", None);
    let out = precompute(&dir, &[]);
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(!dir.join("runs/distances.json").exists());
}

#[test]
fn an_input_of_another_format_or_of_unequal_sides_is_refused() {
    let dir = fresh("format", Some(&json!({"format": "other", "runs": []})));
    let out = precompute(&dir, &[]);
    assert!(!out.status.success());
    let err = String::from_utf8_lossy(&out.stderr);
    assert!(err.contains("distances-input.json"), "{err}");

    let mut uneven = invented();
    uneven["runs"][0]["entities"][1]["model"] = json!([0.0, 1.0]);
    let dir = fresh("uneven", Some(&uneven));
    let out = precompute(&dir, &[]);
    assert!(!out.status.success());
    let err = String::from_utf8_lossy(&out.stderr);
    assert!(
        err.contains("distances-input.json")
            && err.contains("Q00001")
            && err.contains("4 measured"),
        "{err}"
    );
    assert!(!dir.join("runs/distances.json").exists());
}
