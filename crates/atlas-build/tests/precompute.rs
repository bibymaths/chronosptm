//! `atlas-build precompute` on an invented input (every number below is made up): the same bytes on every run,
//! thread count and instruction set; top-k equal to a brute force over atlas-core's scalar distances; rows equal
//! to the scalar resampling; left-out curves counted; files split at the rows per file.

use atlas_build::precompute::{precompute, Options};
use atlas_core::{CurveSet, Isa, Params};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::process::Command;

struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    fn unit(&mut self) -> f64 {
        (self.next() >> 11) as f64 / (1u64 << 53) as f64
    }
    fn below(&mut self, n: usize) -> usize {
        (self.next() % n as u64) as usize
    }
}

/// Expected left-out counts of [`invented`].
const FLAT: usize = 7;
const SINGLE: usize = 5;
const NOT_INCREASING: usize = 4;

/// A few hundred invented curves: measured replicates of two value types with and without noise, derived and
/// model curves, copies (ties), and curves to leave out.
fn invented() -> Value {
    let mut rng = Rng(0xA71A5);
    let mut curves = Vec::new();
    let grids: [&[f64]; 4] = [
        &[0.0, 5.0, 15.0, 30.0, 60.0],
        &[0.0, 2.0, 10.0, 30.0, 120.0, 240.0],
        &[1.0, 3.0, 9.0, 27.0],
        &[0.5, 10.5, 20.5],
    ];
    let mut push = |id: String,
                    kind: &str,
                    vt: Option<&str>,
                    study: &str,
                    entity: &str,
                    cond: Value,
                    noise: Value,
                    times: Vec<f64>,
                    values: Vec<f64>| {
        curves.push(json!({"id": id, "kind": kind, "value_type": vt, "study_key": study, "entity_id": entity,
            "condition": cond, "replicate": null, "source": "export", "noise": noise,
            "times_min": times, "values": values}));
    };
    for s in 0..3 {
        let study = format!("invented-study-{s}");
        for e in 0..25 {
            let entity = format!("INV{e:04}-S-{}-phospho", 10 + e);
            for (ci, cond) in ["ctrl", "treated"].iter().enumerate() {
                for rep in 0..2 {
                    let g = grids[(s + e + ci) % 4];
                    let amp = rng.unit() * 3.0 - 1.5;
                    let values: Vec<f64> = g
                        .iter()
                        .map(|t| amp * (t / 30.0).min(2.0) + 0.3 * (rng.unit() - 0.5))
                        .collect();
                    let noise = if s == 1 {
                        Value::Null
                    } else {
                        json!(0.05 + 0.3 * rng.unit())
                    };
                    let vt = if e % 5 == 4 { "ratio" } else { "log2_fc" };
                    push(
                        format!("measured|{study}|{entity}|site|{cond}|{rep}"),
                        "measured",
                        Some(vt),
                        &study,
                        &entity,
                        json!(cond),
                        noise,
                        g.to_vec(),
                        values,
                    );
                }
            }
        }
    }
    // derived and model curves, with exact copies of each other's shape (ties)
    for e in 0..20 {
        let entity = format!("INV{e:04}-S-{}-phospho", 10 + e);
        let times: Vec<f64> = (0..8).map(|j| j as f64 * 7.5).collect();
        let base: Vec<f64> = times
            .iter()
            .map(|t| ((t + e as f64) / 20.0).sin())
            .collect();
        for copy in 0..2 {
            push(
                format!("derived|invented-source|{entity}|c{copy}"),
                "derived",
                Some("log2_fc"),
                "invented-study-0",
                &format!("{entity}-{copy}"),
                json!(null),
                json!(0.1),
                times.clone(),
                base.clone(),
            );
        }
        push(
            format!("model|invented-run|{entity}|protein|"),
            "model",
            Some("a.u. (protein)"),
            "invented-study-2",
            &entity,
            json!(null),
            json!(null),
            times.clone(),
            base.iter().map(|v| v * 2.0).collect(),
        );
    }
    for f in 0..FLAT {
        push(
            format!("measured|invented-study-0|FLAT{f}|site||"),
            "measured",
            Some("log2_fc"),
            "invented-study-0",
            &format!("FLAT{f}"),
            json!(null),
            json!(0.1),
            vec![0.0, 5.0, 10.0],
            vec![0.25; 3],
        );
    }
    for f in 0..SINGLE {
        push(
            format!("measured|invented-study-0|ONE{f}|site||"),
            "measured",
            Some("log2_fc"),
            "invented-study-0",
            &format!("ONE{f}"),
            json!(null),
            json!(null),
            vec![5.0],
            vec![1.0],
        );
    }
    let bad: [(&[f64], &[f64]); NOT_INCREASING] = [
        (&[0.0, 5.0, 5.0], &[0.0, 1.0, 2.0]),
        (&[10.0, 5.0], &[0.0, 1.0]),
        // distinct in float64, equal in float32
        (&[1.0, 1.000_000_000_1, 2.0], &[0.0, 1.0, 2.0]),
        (&[0.0, 30.0, 20.0, 40.0], &[1.0, 0.0, 1.0, 0.0]),
    ];
    for (f, (t, v)) in bad.iter().enumerate() {
        push(
            format!("measured|invented-study-0|BAD{f}|site||"),
            "measured",
            Some("log2_fc"),
            "invented-study-0",
            &format!("BAD{f}"),
            json!(null),
            json!(0.1),
            t.to_vec(),
            v.to_vec(),
        );
    }
    // shuffle: the row order must not depend on the input order
    for i in (1..curves.len()).rev() {
        let j = rng.below(i + 1);
        curves.swap(i, j);
    }
    json!({"format": "chronosptm-atlas-similarity-input/1", "curves": curves})
}

/// Invented series with a step, for the change-point step.
fn changepoints_input() -> Value {
    let times: Vec<f64> = (0..32).map(f64::from).collect();
    let series: Vec<Value> = (0..5)
        .map(|k| {
            let values: Vec<f64> = (0..32)
                .map(|i| if i < 8 + 3 * k { 1.0 } else { 4.0 } + 0.01 * f64::from(i % 3))
                .collect();
            json!({"sbml_id": format!("X_{k}"), "entity_id": null, "scenario": "fit", "times": times,
                   "values": values})
        })
        .collect();
    json!({"format": "chronosptm-atlas-changepoints-input/1",
           "runs": [{"run_id": "invented-run", "time_unit": "min", "series": series}]})
}

/// Invented pairs: 6 entities of 0 to 61 points, one in 7 missing on either side.
fn distances_input() -> Value {
    let entities: Vec<Value> = (0..6)
        .map(|k| {
            let n = [0, 1, 4, 13, 37, 61][k];
            let side = |i: usize, salt: usize| -> Value {
                if (i * 5 + k + salt) % 7 == 0 {
                    Value::Null
                } else {
                    json!(((i * 37 + k * 11 + salt) % 97) as f64 / 13.0 - 3.5)
                }
            };
            json!({"entity_id": format!("Q0000{k}"), "entity_kind": "protein",
                   "times": (0..n).map(|i| i as f64).collect::<Vec<_>>(),
                   "measured": (0..n).map(|i| side(i, 0)).collect::<Vec<_>>(),
                   "model": (0..n).map(|i| side(i, 3)).collect::<Vec<_>>(), "left_out": []})
        })
        .collect();
    json!({"format": "chronosptm-atlas-distances-input/1",
           "runs": [{"run_id": "invented-run", "study_key": "Invented2026", "left_out": [], "entities": entities}]})
}

/// Invented reaction rates of the engine folder (σ step): 5 pairs and a lone reaction at 41 times, near equilibrium
/// and far from it, sides at or below atol, a NaN.
fn engine_fluxes(engine: &Path) {
    let pairs: Vec<Value> = (0..5)
        .map(|k| json!({"node": format!("S{k}"), "forward": format!("rx_f{k}"), "reverse": format!("rx_r{k}")}))
        .collect();
    let knobs = json!({"reaction_pairs": pairs, "unpaired": ["rx_lone"]});
    std::fs::write(
        engine.join("knobs.json"),
        serde_json::to_vec(&knobs).unwrap(),
    )
    .unwrap();
    let mut columns = vec!["time".to_string()];
    for k in 0..5 {
        columns.extend([format!("rx_f{k}"), format!("rx_r{k}")]);
    }
    columns.push("rx_lone".into());
    let rows = 41;
    let mut values = Vec::new();
    for i in 0..rows {
        values.push(i as f64 * 6.0);
        for k in 0..5 {
            let f = 0.1 + ((i * 7 + k * 13) % 29) as f64 / 7.0;
            let r = match (i + k) % 9 {
                0 => 0.0,
                1 => 1e-9,
                2 => f64::NAN,
                3 | 4 => f * 1.0001,
                _ => f * (1.0 + ((i * 3 + k) % 11) as f64 / 3.0),
            };
            values.extend([f, r]);
        }
        values.push(0.5);
    }
    let units: Vec<&str> = columns
        .iter()
        .map(|c| if c == "time" { "min" } else { "1/min" })
        .collect();
    let fluxes = json!({"format": "chronosptm-atlas-fluxes/1", "file": "fitted-fluxes.f64", "columns": columns,
                        "units": units, "rows": rows, "atol": 1e-8, "rtol": 1e-8});
    std::fs::write(
        engine.join("fluxes.json"),
        serde_json::to_vec(&fluxes).unwrap(),
    )
    .unwrap();
    let bytes: Vec<u8> = values.iter().flat_map(|v| v.to_le_bytes()).collect();
    std::fs::write(engine.join("fitted-fluxes.f64"), bytes).unwrap();
}

fn fresh(name: &str, input: &Value) -> PathBuf {
    let dir = Path::new(env!("CARGO_TARGET_TMPDIR"))
        .join("atlas-build-tests")
        .join(name);
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(dir.join("similarity")).unwrap();
    std::fs::write(
        dir.join("similarity").join("input.json"),
        serde_json::to_vec_pretty(input).unwrap(),
    )
    .unwrap();
    std::fs::create_dir_all(dir.join("runs/invented-run/engine")).unwrap();
    engine_fluxes(&dir.join("runs/invented-run/engine"));
    std::fs::write(
        dir.join("runs/changepoints-input.json"),
        serde_json::to_vec(&changepoints_input()).unwrap(),
    )
    .unwrap();
    std::fs::write(
        dir.join("runs/distances-input.json"),
        serde_json::to_vec(&distances_input()).unwrap(),
    )
    .unwrap();
    dir
}

fn run(snapshot: &Path, extra: &[&str]) {
    let out = Command::new(env!("CARGO_BIN_EXE_atlas-build"))
        .arg("precompute")
        .arg(snapshot)
        .args(extra)
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "precompute {extra:?}: {}",
        String::from_utf8_lossy(&out.stderr)
    );
}

/// The output files of a snapshot, name -> bytes. index.json, changepoints.json, distances.json and sigma.json are
/// also listed with their `isa` removed, under `<name>~`.
fn outputs(snapshot: &Path) -> BTreeMap<String, Vec<u8>> {
    let mut m = BTreeMap::new();
    let similarity = std::fs::read_dir(snapshot.join("similarity")).unwrap();
    let paths = similarity.map(|e| e.unwrap().path()).chain([
        snapshot.join("runs/invented-run/engine/changepoints.json"),
        snapshot.join("runs/distances.json"),
        snapshot.join("runs/invented-run/engine/sigma.json"),
    ]);
    for path in paths {
        let name = path.file_name().unwrap().to_string_lossy().into_owned();
        if name == "input.json" {
            continue;
        }
        let bytes = std::fs::read(path).unwrap();
        if [
            "index.json",
            "changepoints.json",
            "distances.json",
            "sigma.json",
        ]
        .contains(&name.as_str())
        {
            let mut v: Value = serde_json::from_slice(&bytes).unwrap();
            v.as_object_mut().unwrap().remove("isa");
            m.insert(format!("{name}~"), serde_json::to_vec(&v).unwrap());
        }
        m.insert(name, bytes);
    }
    m
}

fn index(snapshot: &Path) -> Value {
    serde_json::from_slice(&std::fs::read(snapshot.join("similarity/index.json")).unwrap()).unwrap()
}

fn f32s(bytes: &[u8]) -> Vec<f32> {
    bytes
        .chunks_exact(4)
        .map(|b| f32::from_le_bytes(b.try_into().unwrap()))
        .collect()
}

#[test]
fn same_bytes_across_runs_threads_and_isas() {
    let input = invented();
    let a = fresh("det-a", &input);
    run(&a, &[]);
    let want = outputs(&a);
    assert!(
        want.contains_key("rows-0000.f32")
            && want.contains_key("topk.i32")
            && want.contains_key("topk.f32")
            && want.contains_key("changepoints.json")
            && want.contains_key("distances.json")
            && want.contains_key("sigma.json")
    );
    let mut variants: Vec<(&str, Vec<&str>)> = vec![
        ("det-b", vec![]),
        ("det-t1", vec!["--threads", "1"]),
        ("det-t8", vec!["--threads", "8"]),
        ("det-scalar", vec!["--isa", "scalar"]),
    ];
    for isa in Isa::available() {
        if isa != Isa::Scalar {
            variants.push((isa.name(), vec!["--isa", isa.name(), "--threads", "3"]));
        }
    }
    for (name, args) in &variants {
        let dir = fresh(&format!("det-{name}"), &input);
        run(&dir, args);
        let got = outputs(&dir);
        assert_eq!(
            got.keys().collect::<Vec<_>>(),
            want.keys().collect::<Vec<_>>(),
            "{name}"
        );
        for (file, bytes) in &want {
            if want.contains_key(&format!("{file}~")) && args.contains(&"--isa") {
                continue; // `isa` differs; `<file>~` (without it) is compared
            }
            assert!(got[file] == *bytes, "{name}: {file} differs");
        }
        let isa = index(&dir)["isa"].as_str().unwrap().to_string();
        let expect = args
            .iter()
            .position(|a| *a == "--isa")
            .map(|i| args[i + 1].to_string());
        assert_eq!(
            isa,
            expect.unwrap_or_else(|| Isa::detect_best().name().to_string()),
            "{name}"
        );
    }
    // the same snapshot again: the earlier files are replaced, not added to
    run(&a, &["--threads", "2"]);
    assert_eq!(outputs(&a), want);
}

#[test]
fn index_rows_and_topk_are_right() {
    let input = invented();
    let dir = fresh("brute", &input);
    run(&dir, &["--k", "7", "--resolution", "32", "--grid", "16"]);
    let ix = index(&dir);
    let (r, s, k) = (32usize, 16usize, 7usize);
    assert_eq!(ix["format"], "chronosptm-atlas-similarity/1");
    assert_eq!(
        (
            ix["resolution"].as_u64(),
            ix["grid"].as_u64(),
            ix["k"].as_u64()
        ),
        (Some(32), Some(16), Some(7))
    );
    assert_eq!(ix["min_overlap"], 0.5);
    assert_eq!(ix["row_bytes"], 128);
    assert_eq!(ix["rows_per_file"], 4096);
    let method = ix["method"].as_str().unwrap();
    assert!(method.starts_with("Linear interpolation of each curve onto 32 points over its own time range (minutes), \
                                compared on 16 points over the range both curves share (at least half of this"));
    assert_eq!(ix["versions"]["atlas-core"], atlas_core::VERSION);
    assert_eq!(ix["versions"]["atlas-build"], atlas_build::VERSION);
    assert!(ix["versions"]["rustc"].as_str().unwrap().starts_with("1."));
    assert_eq!(
        ix["left_out"],
        json!({"flat": FLAT, "single_time": SINGLE, "not_increasing": NOT_INCREASING})
    );

    let cols = &ix["curves"];
    let ids: Vec<&str> = cols["id"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_str().unwrap())
        .collect();
    let n = ids.len();
    assert_eq!(
        n,
        input["curves"].as_array().unwrap().len() - FLAT - SINGLE - NOT_INCREASING
    );
    for c in [
        "kind",
        "value_type",
        "study_key",
        "entity_id",
        "condition",
        "source",
        "t0",
        "t1",
        "noise",
        "n_points",
        "pool",
    ] {
        assert_eq!(cols[c].as_array().unwrap().len(), n, "column {c}");
    }
    assert!(!ids
        .iter()
        .any(|id| id.contains("FLAT") || id.contains("ONE") || id.contains("BAD")));

    // files: sizes and sha256
    let mut bytes = BTreeMap::new();
    for f in ix["files"].as_array().unwrap() {
        let path = f["path"].as_str().unwrap();
        let b = std::fs::read(dir.join(path)).unwrap();
        assert_eq!(f["bytes"].as_u64().unwrap() as usize, b.len(), "{path}");
        assert_eq!(
            f["sha256"].as_str().unwrap(),
            atlas_build::sha256_hex(&b),
            "{path}"
        );
        bytes.insert(path.to_string(), b);
    }
    assert_eq!(bytes.len(), 3);
    let rows = f32s(&bytes["similarity/rows-0000.f32"]);
    assert_eq!(rows.len(), n * r);
    let topi: Vec<i32> = bytes["similarity/topk.i32"]
        .chunks_exact(4)
        .map(|b| i32::from_le_bytes(b.try_into().unwrap()))
        .collect();
    let topd = f32s(&bytes["similarity/topk.f32"]);
    assert_eq!((topi.len(), topd.len()), (n * k, n * k));

    // pools: sorted keys, contiguous rows sorted by id, sizes
    let pools = ix["pools"].as_array().unwrap();
    let pool_col: Vec<usize> = cols["pool"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_u64().unwrap() as usize)
        .collect();
    let mut start = 0;
    let mut ranges = Vec::new();
    for (p, pool) in pools.iter().enumerate() {
        assert_eq!(pool["pool"].as_u64().unwrap() as usize, p);
        let len = pool["rows"].as_u64().unwrap() as usize;
        assert!(pool_col[start..start + len].iter().all(|&x| x == p));
        assert!(ids[start..start + len].windows(2).all(|w| w[0] < w[1]));
        for i in start..start + len {
            assert_eq!(cols["kind"][i], pool["kind"]);
            assert_eq!(cols["value_type"][i], pool["value_type"]);
            assert_eq!(
                !cols["noise"][i].is_null(),
                pool["scaled"].as_bool().unwrap()
            );
        }
        ranges.push((start, len, pool["scaled"].as_bool().unwrap()));
        start += len;
    }
    assert_eq!(start, n);
    assert!(pools.len() >= 5, "{} pools", pools.len());

    // rows: the scalar resampling of each input curve
    let by_id: BTreeMap<&str, &Value> = input["curves"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| (c["id"].as_str().unwrap(), c))
        .collect();
    let t0: Vec<f32> = cols["t0"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_f64().unwrap() as f32)
        .collect();
    let t1: Vec<f32> = cols["t1"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_f64().unwrap() as f32)
        .collect();
    let noise: Vec<f32> = cols["noise"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_f64().map(|x| x as f32).unwrap_or(f32::NAN))
        .collect();
    for (i, id) in ids.iter().enumerate() {
        let c = by_id[id];
        let times: Vec<f32> = c["times_min"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_f64().unwrap() as f32)
            .collect();
        let values: Vec<f32> = c["values"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_f64().unwrap() as f32)
            .collect();
        let mut row = vec![0.0; r];
        atlas_core::resample(&times, &values, r, Isa::Scalar, &mut row).unwrap();
        let got = &rows[i * r..(i + 1) * r];
        assert!(
            row.iter().zip(got).all(|(a, b)| a.to_bits() == b.to_bits()),
            "row {i} {id}"
        );
        assert_eq!(
            (t0[i].to_bits(), t1[i].to_bits()),
            (times[0].to_bits(), times[times.len() - 1].to_bits())
        );
        assert_eq!(cols["n_points"][i].as_u64().unwrap() as usize, times.len());
    }

    // top-k: brute force over the scalar distances of each pool, same (study, entity) left out
    let study = |i: usize| cols["study_key"][i].clone();
    let entity = |i: usize| cols["entity_id"][i].clone();
    let mut ties = 0;
    let mut filled = 0;
    for &(start, len, scaled) in &ranges {
        let set = CurveSet {
            r,
            rows: &rows[start * r..(start + len) * r],
            t0: &t0[start..start + len],
            t1: &t1[start..start + len],
            noise: &noise[start..start + len],
        };
        for q in start..start + len {
            let mut d = vec![0.0; len];
            let params = Params {
                s,
                min_overlap: 0.5,
                scaled,
            };
            atlas_core::distances(set.curve(q - start), &set, &params, Isa::Scalar, &mut d)
                .unwrap();
            let mut cand: Vec<(usize, f32)> = (0..len)
                .map(|j| (start + j, d[j]))
                .filter(|&(g, x)| !x.is_nan() && !(study(g) == study(q) && entity(g) == entity(q)))
                .collect();
            cand.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap().then(a.0.cmp(&b.0)));
            cand.truncate(k);
            ties += cand.windows(2).filter(|w| w[0].1 == w[1].1).count();
            for j in 0..k {
                let (gi, gd) = (topi[q * k + j], topd[q * k + j]);
                match cand.get(j) {
                    Some(&(row, x)) => {
                        assert_eq!(
                            (gi, gd.to_bits()),
                            (row as i32, x.to_bits()),
                            "query {q} neighbour {j}"
                        );
                        filled += 1;
                    }
                    None => assert_eq!(
                        (gi, gd.to_bits()),
                        (-1, f32::NAN.to_bits()),
                        "query {q} padding {j}"
                    ),
                }
            }
        }
    }
    assert!(ties > 0, "the invented input has ties");
    assert!(filled > 0 && filled < n * k, "{filled} of {} filled", n * k);
}

#[test]
fn rows_split_at_rows_per_file() {
    let input = invented();
    let one = fresh("split-one", &input);
    let many = fresh("split-many", &input);
    let mut o = Options {
        isa: Isa::Scalar,
        threads: Some(2),
        ..Options::default()
    };
    let a = precompute(&one, &o).unwrap();
    o.rows_per_file = 64;
    let b = precompute(&many, &o).unwrap();
    assert_eq!(a.rows, b.rows);
    let ix = index(&many);
    assert_eq!(ix["rows_per_file"], 64);
    let files = ix["files"].as_array().unwrap();
    let rows_files: Vec<&Value> = files
        .iter()
        .filter(|f| f["path"].as_str().unwrap().contains("rows-"))
        .collect();
    assert_eq!(rows_files.len(), a.rows.div_ceil(64));
    let mut joined = Vec::new();
    for (i, f) in rows_files.iter().enumerate() {
        assert_eq!(f["path"], format!("similarity/rows-{i:04}.f32"));
        let want_rows = if i + 1 < rows_files.len() {
            64
        } else {
            a.rows - 64 * i
        };
        assert_eq!(f["rows"].as_u64().unwrap() as usize, want_rows);
        joined.extend(std::fs::read(many.join(f["path"].as_str().unwrap())).unwrap());
    }
    assert!(joined == std::fs::read(one.join("similarity/rows-0000.f32")).unwrap());
    for name in ["topk.i32", "topk.f32"] {
        assert!(
            std::fs::read(one.join("similarity").join(name)).unwrap()
                == std::fs::read(many.join("similarity").join(name)).unwrap()
        );
    }
    // a later run with fewer files removes the extra ones
    o.rows_per_file = 4096;
    precompute(&many, &o).unwrap();
    assert!(!many.join("similarity/rows-0001.f32").exists());
}

type Edit = Box<dyn Fn(&mut Value)>;

#[test]
fn bad_input_is_refused() {
    let base = invented();
    let cases: Vec<(&str, Edit)> = vec![
        (
            "format",
            Box::new(|v: &mut Value| v["format"] = json!("other/1")),
        ),
        (
            "null value",
            Box::new(|v: &mut Value| v["curves"][0]["values"][0] = Value::Null),
        ),
        (
            "lengths",
            Box::new(|v: &mut Value| {
                v["curves"][0]["values"]
                    .as_array_mut()
                    .unwrap()
                    .push(json!(1.0))
            }),
        ),
        (
            "duplicate id",
            Box::new(|v: &mut Value| {
                let c = v["curves"][0].clone();
                v["curves"].as_array_mut().unwrap().push(c);
            }),
        ),
        (
            "negative noise",
            Box::new(|v: &mut Value| v["curves"][0]["noise"] = json!(-1.0)),
        ),
        (
            "huge time",
            Box::new(|v: &mut Value| v["curves"][0]["times_min"][0] = json!(1e300)),
        ),
    ];
    for (name, edit) in cases {
        let mut v = base.clone();
        edit(&mut v);
        let dir = fresh(&format!("bad-{}", name.replace(' ', "-")), &v);
        let err = precompute(&dir, &Options::default()).unwrap_err();
        assert!(!err.to_string().is_empty(), "{name}");
        assert!(
            !dir.join("similarity/index.json").exists(),
            "{name}: wrote index.json"
        );
    }
    for bad in [
        Options {
            k: 0,
            ..Options::default()
        },
        Options {
            min_overlap: 1.5,
            ..Options::default()
        },
        Options {
            resolution: 40,
            ..Options::default()
        },
        Options {
            grid: 8,
            ..Options::default()
        },
    ] {
        let dir = fresh("bad-options", &base);
        assert!(precompute(&dir, &bad).is_err());
    }
}

#[test]
fn bench_prints_one_line_per_isa() {
    let dir = fresh("bench", &invented());
    let out = Command::new(env!("CARGO_BIN_EXE_atlas-build"))
        .args([
            "bench",
            dir.to_str().unwrap(),
            "--queries",
            "6",
            "--frechet",
            "30",
        ])
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let lines: Vec<Value> = String::from_utf8(out.stdout)
        .unwrap()
        .lines()
        .map(|l| serde_json::from_str(l).unwrap())
        .collect();
    assert_eq!(lines.len(), 2 * Isa::available().len());
    for l in &lines {
        assert_eq!(l["same_bits"], true, "{l}");
        assert_eq!(l["queries"], 6);
        assert!(l["pairs_per_s"].as_f64().unwrap() > 0.0);
        assert!(!l["machine"].as_str().unwrap().is_empty());
    }
}

#[test]
fn bench_changepoints_prints_one_line_per_kernel_isa_and_length() {
    let out = Command::new(env!("CARGO_BIN_EXE_atlas-build"))
        .args([
            "bench",
            "changepoints",
            "--series",
            "3",
            "--lengths",
            "30,1001",
            "--penalty",
            "bic",
        ])
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let lines: Vec<Value> = String::from_utf8(out.stdout)
        .unwrap()
        .lines()
        .map(|l| serde_json::from_str(l).unwrap())
        .collect();
    // detect_batch, op and pelt at 30 points; detect_batch only above 1000
    let isas = Isa::available();
    assert_eq!(lines.len(), 4 * isas.len());
    for l in &lines {
        assert_eq!(l["same_bits"], true, "{l}");
        assert_eq!(l["series"], 3);
        assert_eq!(l["penalty"], "bic");
        assert!(l["us_per_series"].as_f64().unwrap() > 0.0);
        assert!(!l["machine"].as_str().unwrap().is_empty());
    }
    let kernels = |n: u64| {
        lines
            .iter()
            .filter(|l| l["n"] == n && l["isa"] == "scalar")
            .map(|l| l["kernel"].as_str().unwrap().to_string())
            .collect::<Vec<_>>()
    };
    assert_eq!(kernels(30), ["detect_batch", "op", "pelt"]);
    assert_eq!(kernels(1001), ["detect_batch"]);
    // the speed-up is against scalar, measured first
    assert!(lines
        .iter()
        .filter(|l| l["isa"] == "scalar")
        .all(|l| l["speedup"] == 1.0));

    for bad in [
        &["--series", "0"][..],
        &["--lengths", "30,x"],
        &["--penalty", "aic"],
        &["--frechet", "3"],
        &["30"],
    ] {
        let out = Command::new(env!("CARGO_BIN_EXE_atlas-build"))
            .args(["bench", "changepoints"])
            .args(bad)
            .output()
            .unwrap();
        assert!(!out.status.success(), "{bad:?}");
        assert!(out.stdout.is_empty(), "{bad:?}");
    }
}

#[test]
fn bench_force_prints_one_line_per_isa() {
    let out = Command::new(env!("CARGO_BIN_EXE_atlas-build"))
        .args(["bench", "force", "--nodes", "300", "--iterations", "4"])
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let lines: Vec<Value> = String::from_utf8(out.stdout)
        .unwrap()
        .lines()
        .map(|l| serde_json::from_str(l).unwrap())
        .collect();
    let isas = Isa::available();
    assert_eq!(lines.len(), isas.len());
    for (l, isa) in lines.iter().zip(&isas) {
        assert_eq!(l["kernel"], "force_layout");
        assert_eq!(l["isa"], isa.name());
        assert_eq!(l["same_bits"], true, "{l}");
        assert_eq!(
            (l["nodes"].as_u64(), l["iterations"].as_u64()),
            (Some(300), Some(4))
        );
        assert!(l["links"].as_u64().unwrap() > 300);
        assert!(l["ms_per_layout"].as_f64().unwrap() > 0.0);
        assert!(!l["machine"].as_str().unwrap().is_empty());
    }
    // the speed-up is against scalar, measured first
    assert_eq!(lines[0]["speedup"], 1.0);
    // livegraph's iterations for the size when none are given
    let out = Command::new(env!("CARGO_BIN_EXE_atlas-build"))
        .args(["bench", "force", "--nodes", "40", "--isa", "scalar"])
        .output()
        .unwrap();
    let line: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(line["iterations"], 220);
    for bad in [
        &["--nodes", "0"][..],
        &["--nodes", "x"],
        &["--iterations", "-1"],
        &["--series", "3"],
        &["40"],
    ] {
        let out = Command::new(env!("CARGO_BIN_EXE_atlas-build"))
            .args(["bench", "force"])
            .args(bad)
            .output()
            .unwrap();
        assert!(!out.status.success(), "{bad:?}");
        assert!(out.stdout.is_empty(), "{bad:?}");
    }
}

#[test]
fn bench_sigma_prints_one_line_per_isa_and_spread() {
    let out = Command::new(env!("CARGO_BIN_EXE_atlas-build"))
        .args(["bench", "sigma", "--pairs", "8", "--times", "50"])
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let lines: Vec<Value> = String::from_utf8(out.stdout)
        .unwrap()
        .lines()
        .map(|l| serde_json::from_str(l).unwrap())
        .collect();
    let isas = Isa::available();
    assert_eq!(lines.len(), 2 * isas.len());
    for (i, l) in lines.iter().enumerate() {
        assert_eq!(l["kernel"], "sigma_terms+sigma_total");
        assert_eq!(l["isa"], isas[i % isas.len()].name());
        assert_eq!(l["fluxes"], ["near", "far"][i / isas.len()]);
        assert_eq!(l["same_bits"], true, "{l}");
        assert_eq!(
            (l["pairs"].as_u64(), l["times"].as_u64()),
            (Some(8), Some(50))
        );
        assert!(l["terms_per_s"].as_f64().unwrap() > 0.0);
    }
    // the speed-up is against scalar, measured first
    assert_eq!(lines[0]["speedup"], 1.0);
    for bad in [
        &["--pairs", "0"][..],
        &["--times", "x"],
        &["--nodes", "3"],
        &["40"],
    ] {
        let out = Command::new(env!("CARGO_BIN_EXE_atlas-build"))
            .args(["bench", "sigma"])
            .args(bad)
            .output()
            .unwrap();
        assert!(!out.status.success(), "{bad:?}");
        assert!(out.stdout.is_empty(), "{bad:?}");
    }
}
