//! `atlas-build precompute`, the σ step, on an invented engine folder (every id and number below is made up): the
//! written terms and totals are atlas-core's `sigma_terms` and `sigma_total` (scalar) of the parity simulation's
//! fluxes, per pair of opposite reactions of knobs.json; null where a term is missing; a missing term makes the total a
//! lower bound, and a time of nothing but missing terms has no total (null); the unit is k_B times the rate unit every
//! paired reaction states in fluxes.json, else null; every instruction set writes the same bytes but for `isa`; no
//! fluxes means no σ (and an old sigma.json is removed); a fluxes file of another format or size is refused.

use atlas_core::{sigma_terms, sigma_total, Isa};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Command;

const ATOL: f64 = 1e-8;
const TIMES: [f64; 6] = [0.0, 0.5, 1.0, 5.0, 30.0, 120.0];
const COLUMNS: [&str; 7] = [
    "time",
    "rx_make_A",
    "rx_lose_A",
    "rx_a_to_b",
    "rx_b_to_a",
    "rx_lose_b",
    "rx_make_C",
];

/// The fluxes of the invented reactions at [`TIMES`], one row per time: a pair near equilibrium, a pair with one side
/// at or below atol (a bound), a lone decay, and a reaction whose reverse the simulation did not report; a NaN where
/// the simulation gave nothing.
fn fluxes() -> Vec<f64> {
    let mut v = Vec::new();
    for (i, &t) in TIMES.iter().enumerate() {
        let make_a = 0.8 + 0.1 * i as f64;
        let lose_a = make_a * (1.0 + 1e-3 * (i as f64 - 2.0));
        let a_to_b = [0.3, 0.2, 0.0, 1e-9, 0.05, f64::NAN][i];
        let b_to_a = 0.1 + 0.01 * i as f64;
        v.extend([t, make_a, lose_a, a_to_b, b_to_a, 0.02, 0.4]);
    }
    v
}

fn knobs() -> Value {
    json!({"time_unit": "min", "solver": {"atol": ATOL},
           "reaction_pairs": [
               {"node": "A", "forward": "rx_make_A", "reverse": "rx_lose_A"},
               {"node": "B", "forward": "rx_a_to_b", "reverse": "rx_b_to_a"},
               {"node": "C", "forward": "rx_make_C", "reverse": "rx_lose_C"}],
           "unpaired": ["rx_lose_b"]})
}

fn fluxes_json(rows: usize) -> Value {
    json!({"format": "chronosptm-atlas-fluxes/1", "kind": "simulated by the atlas (sbmlsim-core 0.106.0)",
           "file": "fitted-fluxes.f64", "dtype": "float64, little-endian", "columns": COLUMNS, "rows": rows,
           "units": ["min", "1/min", "1/min", "1/min", "1/min", "1/min", "1/min"], "atol": ATOL, "rtol": 1e-8})
}

/// A snapshot with one run whose engine/ holds `knobs`, and the fluxes when given.
fn fresh(name: &str, knobs: &Value, fluxes: Option<(&Value, &[f64])>) -> PathBuf {
    let dir = Path::new(env!("CARGO_TARGET_TMPDIR"))
        .join("atlas-build-sigma")
        .join(name);
    let _ = std::fs::remove_dir_all(&dir);
    let engine = dir.join("runs/invented-run/engine");
    std::fs::create_dir_all(&engine).unwrap();
    std::fs::create_dir_all(dir.join("similarity")).unwrap();
    let similarity = json!({"format": "chronosptm-atlas-similarity-input/1", "curves": []});
    std::fs::write(
        dir.join("similarity/input.json"),
        serde_json::to_vec(&similarity).unwrap(),
    )
    .unwrap();
    std::fs::write(
        engine.join("knobs.json"),
        serde_json::to_vec(knobs).unwrap(),
    )
    .unwrap();
    if let Some((description, values)) = fluxes {
        std::fs::write(
            engine.join("fluxes.json"),
            serde_json::to_vec(description).unwrap(),
        )
        .unwrap();
        let bytes: Vec<u8> = values.iter().flat_map(|v| v.to_le_bytes()).collect();
        std::fs::write(engine.join("fitted-fluxes.f64"), bytes).unwrap();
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

fn sigma_path(snapshot: &Path) -> PathBuf {
    snapshot.join("runs/invented-run/engine/sigma.json")
}

fn written(snapshot: &Path) -> Value {
    serde_json::from_slice(&std::fs::read(sigma_path(snapshot)).unwrap()).unwrap()
}

/// The written text: serde_json's own parser (without `float_roundtrip`) may read a long float back an ulp off, so the
/// exact numbers are compared as text, as `serde_json` writes them.
fn text(snapshot: &Path) -> String {
    String::from_utf8(std::fs::read(sigma_path(snapshot)).unwrap()).unwrap()
}

/// `"key":<value as serde_json writes it>` is in `raw`.
fn has(raw: &str, key: &str, value: &Value) -> bool {
    raw.contains(&format!(
        "\"{key}\":{}",
        serde_json::to_string(value).unwrap()
    ))
}

/// A JSON number, or NaN for null.
fn values(v: &Value) -> Vec<f64> {
    (v.as_array().unwrap().iter())
        .map(|x| x.as_f64().unwrap_or(f64::NAN))
        .collect()
}

/// A JSON number of a value, or null where it is NaN or not finite.
fn json_of(v: f64) -> Value {
    if v.is_finite() {
        json!(v)
    } else {
        Value::Null
    }
}

#[test]
fn precompute_writes_sigma_that_equals_the_kernels() {
    let dir = fresh("equal", &knobs(), Some((&fluxes_json(6), &fluxes())));
    let out = precompute(&dir, &[]);
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let got = written(&dir);
    assert_eq!(got["format"], "chronosptm-atlas-sigma/1");
    assert_eq!(
        got["label"],
        "σ, opposite reactions paired (computed by the atlas)"
    );
    // the simulation did not report rx_lose_C, so no rate unit is stated for it, and σ has none
    assert_eq!(got["unit"], Value::Null);
    assert_eq!(got["atol"], ATOL);
    assert_eq!(got["isa"], Isa::detect_best().name());
    assert_eq!(got["t"], json!(TIMES));
    assert_eq!(got["unpaired"], json!(["rx_lose_b"]));
    assert_eq!(got["n_pairs"], 3);

    // the kernels, scalar, on the pairs as series (pair-major), the reverse of C missing (NaN) throughout
    let f = fluxes();
    let col = |name: &str| COLUMNS.iter().position(|c| *c == name);
    let series = |name: &str| -> Vec<f64> {
        match col(name) {
            Some(c) => (0..TIMES.len()).map(|r| f[r * COLUMNS.len() + c]).collect(),
            None => vec![f64::NAN; TIMES.len()],
        }
    };
    let pairs = [
        ("rx_make_A", "rx_lose_A"),
        ("rx_a_to_b", "rx_b_to_a"),
        ("rx_make_C", "rx_lose_C"),
    ];
    let jf: Vec<f64> = pairs.iter().flat_map(|p| series(p.0)).collect();
    let jr: Vec<f64> = pairs.iter().flat_map(|p| series(p.1)).collect();
    let n = jf.len();
    let (mut v, mut b) = (vec![0.0; n], vec![0u8; n]);
    sigma_terms(&jf, &jr, ATOL, Isa::Scalar, &mut v, &mut b).unwrap();
    let nt = TIMES.len();
    let (mut t, mut tb, mut m) = (vec![0.0; nt], vec![0u8; nt], vec![0u32; nt]);
    sigma_total(&v, &b, 3, nt, Isa::Scalar, &mut t, &mut tb, &mut m).unwrap();

    let raw = text(&dir);
    let nodes = got["nodes"].as_array().unwrap();
    assert_eq!(nodes.len(), 3);
    for (p, node) in nodes.iter().enumerate() {
        assert_eq!(
            (&node["node"], &node["forward"], &node["reverse"]),
            (
                &json!(["A", "B", "C"][p]),
                &json!(pairs[p].0),
                &json!(pairs[p].1)
            )
        );
        let want: Vec<Value> = v[p * nt..(p + 1) * nt]
            .iter()
            .map(|&x| json_of(x))
            .collect();
        assert!(
            has(&raw, "value", &json!(want)),
            "pair {p}: {want:?} in {raw}"
        );
        let flags: Vec<bool> = b[p * nt..(p + 1) * nt].iter().map(|&x| x != 0).collect();
        assert_eq!(node["bound"], json!(flags), "pair {p}");
    }
    // the total of each time, the kernel's (null where it is NaN: every term missing)
    let want: Vec<Value> = t.iter().map(|&x| json_of(x)).collect();
    assert!(has(&raw, "total", &json!(want)), "{want:?} in {raw}");
    assert_eq!(
        got["bound"],
        json!(tb.iter().map(|&x| x != 0).collect::<Vec<_>>())
    );
    assert_eq!(got["missing"], json!(m));

    // what the invented fluxes hold: A exact and near 0 (near equilibrium), B a bound where a → b is at or below
    // atol (t = 1 and 5) and missing where it is NaN (t = 120), C missing throughout (its reverse is not reported)
    let a = values(&nodes[0]["value"]);
    assert!(
        a.iter().all(|x| x.is_finite() && *x >= 0.0 && *x < 1e-4),
        "{a:?}"
    );
    assert_eq!(
        nodes[1]["bound"],
        json!([false, false, true, true, false, false])
    );
    assert!(
        nodes[1]["value"][5].is_null()
            && nodes[2]["value"]
                .as_array()
                .unwrap()
                .iter()
                .all(Value::is_null)
    );
}

#[test]
fn a_missing_term_makes_the_total_a_lower_bound_all_missing_is_null() {
    // C is missing at every time; at t = 120 the forward rate of A is missing too, and B's is NaN: nothing to sum
    let mut f = fluxes();
    f[5 * COLUMNS.len() + 1] = f64::NAN;
    let dir = fresh("missing", &knobs(), Some((&fluxes_json(6), &f)));
    assert!(precompute(&dir, &[]).status.success());
    let got = written(&dir);
    assert_eq!(got["missing"], json!([1, 1, 1, 1, 1, 3]));
    // a missing term is never counted as zero: every term is at least 0, so the sum of the others is a lower bound
    assert_eq!(got["bound"], json!([true, true, true, true, true, false]));
    let total = got["total"].as_array().unwrap();
    assert!(
        total[..5]
            .iter()
            .all(|x| x.as_f64().is_some_and(|v| v > 0.0)),
        "{total:?}"
    );
    // every term missing: σ is missing (null), never 0
    assert!(total[5].is_null(), "{total:?}");
    assert!(got["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .all(|n| n["value"][5].is_null()));

    // nothing missing (the pair A alone): the totals are exact, not bounds
    let mut only_a = knobs();
    only_a["reaction_pairs"] =
        json!([{"node": "A", "forward": "rx_make_A", "reverse": "rx_lose_A"}]);
    let dir = fresh("missing-none", &only_a, Some((&fluxes_json(6), &fluxes())));
    assert!(precompute(&dir, &[]).status.success());
    let got = written(&dir);
    assert_eq!(got["missing"], json!([0, 0, 0, 0, 0, 0]));
    assert_eq!(
        got["bound"],
        json!([false, false, false, false, false, false])
    );
    assert!(got["total"]
        .as_array()
        .unwrap()
        .iter()
        .all(|x| x.as_f64().is_some_and(|v| v >= 0.0)));
}

#[test]
fn a_term_or_a_total_too_large_is_missing_and_counted_so() {
    // the pairs A and B, every rate reported, and two times of fluxes far apart (INVENTED numbers)
    let mut knobs = knobs();
    knobs["reaction_pairs"] = json!([
        {"node": "A", "forward": "rx_make_A", "reverse": "rx_lose_A"},
        {"node": "B", "forward": "rx_a_to_b", "reverse": "rx_b_to_a"}]);
    let w = COLUMNS.len();
    let mut f = fluxes();
    // t = 1: J⁺ = 1e308 against J⁻ = 1e-7 (both above atol), the ratio is ∞ and so would A's term be: missing, and
    // counted
    f[2 * w + 1] = 1e308;
    f[2 * w + 2] = 1e-7;
    // t = 5: two terms of about 1e308 each, (1e306 − J⁻) · ln(e¹⁰⁰): finite, but their sum is not
    let far = 1e306 * (-100.0f64).exp();
    (f[3 * w + 1], f[3 * w + 2], f[3 * w + 3], f[3 * w + 4]) = (1e306, far, 1e306, far);
    let dir = fresh("too-large", &knobs, Some((&fluxes_json(6), &f)));
    let out = precompute(&dir, &[]);
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let got = written(&dir);
    let nodes = got["nodes"].as_array().unwrap();
    // A's term at t = 1 is missing (null), never written as null with nothing counted
    assert!(nodes[0]["value"][2].is_null(), "{}", nodes[0]["value"]);
    assert_eq!(got["missing"][2], 1);
    // the total there is B's term alone, a lower bound
    assert_eq!(got["total"][2], nodes[1]["value"][2]);
    assert_eq!(got["bound"][2], true);
    // at t = 5 both terms are present and finite, nothing is missing, and the total is missing (too large to add up):
    // null, not a bound, with fewer missing than pairs
    for n in nodes {
        assert!(
            n["value"][3]
                .as_f64()
                .is_some_and(|v| v > 1e307 && v.is_finite()),
            "{}",
            n["value"]
        );
    }
    assert_eq!(
        (&got["total"][3], &got["bound"][3], &got["missing"][3]),
        (&Value::Null, &json!(false), &json!(0))
    );
    // no other time is touched
    assert_eq!(got["missing"], json!([0, 0, 1, 0, 0, 1]));
}

#[test]
fn the_unit_is_k_b_times_the_rate_unit_every_paired_reaction_states() {
    // the pairs A and B, every rate reported
    let mut knobs = knobs();
    knobs["reaction_pairs"] = json!([
        {"node": "A", "forward": "rx_make_A", "reverse": "rx_lose_A"},
        {"node": "B", "forward": "rx_a_to_b", "reverse": "rx_b_to_a"}]);
    let unit_with = |name: &str, units: Value| -> Value {
        let mut description = fluxes_json(6);
        description["units"] = units;
        let dir = fresh(name, &knobs, Some((&description, &fluxes())));
        let out = precompute(&dir, &[]);
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
        written(&dir)["unit"].clone()
    };
    let per_min = || json!(["min", "1/min", "1/min", "1/min", "1/min", "1/min", "1/min"]);
    // every paired reaction in 1/min: k_B/min (the unpaired rx_lose_b and rx_make_C do not count)
    assert_eq!(unit_with("unit-agree", per_min()), "k_B/min");
    let mut other = per_min();
    other[5] = json!("1/s");
    other[6] = Value::Null;
    assert_eq!(unit_with("unit-unpaired", other), "k_B/min");
    // in another unit that agrees: k_B times it
    let amount = json!(["min", "mmol/min", "mmol/min", "mmol/min", "mmol/min", null, null]);
    assert_eq!(unit_with("unit-amount", amount), "k_B·mmol/min");
    // two that disagree, or one not stated (null or empty): no unit
    let mut disagree = per_min();
    disagree[4] = json!("1/s");
    assert_eq!(unit_with("unit-disagree", disagree), Value::Null);
    let mut unstated = per_min();
    unstated[2] = Value::Null;
    assert_eq!(unit_with("unit-unstated", unstated), Value::Null);
    let mut empty = per_min();
    empty[1] = json!("");
    assert_eq!(unit_with("unit-empty", empty), Value::Null);
    // units that are not one per column are refused
    let mut description = fluxes_json(6);
    description["units"] = json!(["min", "1/min"]);
    let dir = fresh("unit-count", &knobs, Some((&description, &fluxes())));
    let out = precompute(&dir, &[]);
    assert!(!out.status.success());
    assert!(String::from_utf8_lossy(&out.stderr).contains("2 units for 7 columns"));
}

#[test]
fn every_isa_writes_the_same_sigma() {
    let want = {
        let dir = fresh("isa-scalar", &knobs(), Some((&fluxes_json(6), &fluxes())));
        assert!(precompute(&dir, &["--isa", "scalar"]).status.success());
        assert_eq!(written(&dir)["isa"], "scalar");
        String::from_utf8(std::fs::read(sigma_path(&dir)).unwrap()).unwrap()
    };
    for isa in Isa::available() {
        let dir = fresh(
            &format!("isa-{}", isa.name()),
            &knobs(),
            Some((&fluxes_json(6), &fluxes())),
        );
        assert!(precompute(&dir, &["--isa", isa.name()]).status.success());
        let got = String::from_utf8(std::fs::read(sigma_path(&dir)).unwrap()).unwrap();
        let same = want.replace("\"isa\":\"scalar\"", &format!("\"isa\":\"{}\"", isa.name()));
        assert_eq!(got, same, "{isa}");
    }
}

#[test]
fn without_fluxes_there_is_no_sigma() {
    let dir = fresh("none", &knobs(), None);
    // an earlier precompute's sigma.json, from fluxes since removed
    std::fs::write(sigma_path(&dir), b"{}").unwrap();
    let out = precompute(&dir, &[]);
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(!sigma_path(&dir).exists());
    // no pair: no term, every total null, and no unit
    let mut no_pairs = knobs();
    no_pairs["reaction_pairs"] = json!([]);
    let dir = fresh("no-pairs", &no_pairs, Some((&fluxes_json(6), &fluxes())));
    assert!(precompute(&dir, &[]).status.success());
    let got = written(&dir);
    assert_eq!(
        (
            got["n_pairs"].as_u64(),
            got["nodes"].as_array().map(Vec::len)
        ),
        (Some(0), Some(0))
    );
    assert_eq!(got["total"], json!([null, null, null, null, null, null]));
    assert_eq!(got["missing"], json!([0, 0, 0, 0, 0, 0]));
    assert_eq!(
        got["bound"],
        json!([false, false, false, false, false, false])
    );
    assert_eq!(got["unit"], Value::Null);
}

#[test]
fn fluxes_of_another_format_or_size_are_refused() {
    let mut other = fluxes_json(6);
    other["format"] = json!("other");
    let dir = fresh("format", &knobs(), Some((&other, &fluxes())));
    let out = precompute(&dir, &[]);
    assert!(!out.status.success());
    let err = String::from_utf8_lossy(&out.stderr);
    assert!(
        err.contains("fluxes.json") && err.contains("other"),
        "{err}"
    );
    assert!(!sigma_path(&dir).exists());

    // 7 rows stated, 6 in the file
    let dir = fresh("short", &knobs(), Some((&fluxes_json(7), &fluxes())));
    let out = precompute(&dir, &[]);
    assert!(!out.status.success());
    let err = String::from_utf8_lossy(&out.stderr);
    assert!(
        err.contains("fitted-fluxes.f64") && err.contains("7 rows"),
        "{err}"
    );

    // the first column must be time
    let mut moved = fluxes_json(6);
    moved["columns"][0] = json!("rx_first");
    let dir = fresh("no-time", &knobs(), Some((&moved, &fluxes())));
    let out = precompute(&dir, &[]);
    assert!(!out.status.success());
    assert!(String::from_utf8_lossy(&out.stderr).contains("time"));
}
