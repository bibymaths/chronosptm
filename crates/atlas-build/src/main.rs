//! `atlas-build precompute SNAPSHOT` and `atlas-build bench SNAPSHOT`; see `--help`.

use atlas_build::bench::{bench, BenchOptions};
use atlas_build::precompute::{precompute, Options};
use atlas_core::Isa;
use std::path::PathBuf;
use std::process::ExitCode;

const HELP: &str = "\
atlas-build: the similarity files of a ChronosPTM atlas snapshot (atlas/FORMAT.md, similarity/)

usage:
  atlas-build precompute SNAPSHOT [--resolution 64] [--grid 32] [--k 20] [--min-overlap 0.5]
                                  [--threads N] [--isa auto|scalar|avx2|neon]
      reads SNAPSHOT/similarity/input.json and writes index.json, rows-NNNN.f32, topk.i32
      and topk.f32 next to it
  atlas-build bench SNAPSHOT [--isa auto|scalar|avx2|neon] [--queries 64] [--resolution 64]
                             [--grid 32] [--min-overlap 0.5] [--frechet MINUTES]
      times the distance kernel (and Frechet with --frechet) on one thread per instruction
      set (every available one unless --isa is given) and prints one JSON line each
  atlas-build --version
";

fn parse<T: std::str::FromStr>(flag: &str, v: &str) -> Result<T, String> {
    v.parse().map_err(|_| format!("{flag}: cannot read {v:?}"))
}

fn isa_of(v: &str) -> Result<Option<Isa>, String> {
    if v == "auto" {
        return Ok(None);
    }
    match Isa::from_name(v) {
        Some(i) if i.is_available() => Ok(Some(i)),
        Some(i) => Err(format!("--isa {}: not available on this machine", i.name())),
        None => Err(format!("--isa {v:?}: expected auto, scalar, avx2 or neon")),
    }
}

/// `(snapshot, [(flag, value)])` from `SNAPSHOT --flag value --flag=value ...`.
fn split(args: &[String], flags: &[&str]) -> Result<(PathBuf, Vec<(String, String)>), String> {
    let mut snapshot = None;
    let mut out = Vec::new();
    let mut it = args.iter();
    while let Some(a) = it.next() {
        if let Some(flag) = a.strip_prefix("--") {
            let (name, value) = match flag.split_once('=') {
                Some((n, v)) => (n.to_string(), v.to_string()),
                None => {
                    let v = it.next().ok_or_else(|| format!("--{flag} needs a value"))?;
                    (flag.to_string(), v.clone())
                }
            };
            if !flags.contains(&name.as_str()) {
                return Err(format!("unknown option --{name}"));
            }
            out.push((name, value));
        } else if snapshot.is_none() {
            snapshot = Some(PathBuf::from(a));
        } else {
            return Err(format!("unexpected argument {a:?}"));
        }
    }
    Ok((snapshot.ok_or("missing SNAPSHOT")?, out))
}

fn run(args: &[String]) -> Result<(), String> {
    match args.first().map(String::as_str) {
        Some("precompute") => {
            let flags = ["resolution", "grid", "k", "min-overlap", "threads", "isa"];
            let (snapshot, kv) = split(&args[1..], &flags)?;
            let mut o = Options::default();
            for (k, v) in kv {
                match k.as_str() {
                    "resolution" => o.resolution = parse(&k, &v)?,
                    "grid" => o.grid = parse(&k, &v)?,
                    "k" => o.k = parse(&k, &v)?,
                    "min-overlap" => o.min_overlap = parse(&k, &v)?,
                    "threads" => o.threads = Some(parse(&k, &v)?),
                    "isa" => o.isa = isa_of(&v)?.unwrap_or_else(Isa::detect_best),
                    _ => unreachable!(),
                }
            }
            let s = precompute(&snapshot, &o).map_err(|e| e.to_string())?;
            eprintln!(
                "atlas-build precompute: {} rows in {} pools, left out {} flat, {} single time, {} not \
                 increasing; {} files; isa {}; {:.2} s",
                s.rows,
                s.pools,
                s.left_out.flat,
                s.left_out.single_time,
                s.left_out.not_increasing,
                s.files.len(),
                s.isa.name(),
                s.seconds
            );
            Ok(())
        }
        Some("bench") => {
            let flags = [
                "isa",
                "queries",
                "resolution",
                "grid",
                "min-overlap",
                "frechet",
            ];
            let (snapshot, kv) = split(&args[1..], &flags)?;
            let mut o = BenchOptions {
                resolution: 64,
                grid: 32,
                min_overlap: 0.5,
                queries: 64,
                isa: None,
                frechet: None,
            };
            for (k, v) in kv {
                match k.as_str() {
                    "isa" => o.isa = isa_of(&v)?,
                    "queries" => o.queries = parse(&k, &v)?,
                    "resolution" => o.resolution = parse(&k, &v)?,
                    "grid" => o.grid = parse(&k, &v)?,
                    "min-overlap" => o.min_overlap = parse(&k, &v)?,
                    "frechet" => o.frechet = Some(parse(&k, &v)?),
                    _ => unreachable!(),
                }
            }
            for line in bench(&snapshot, &o).map_err(|e| e.to_string())? {
                println!(
                    "{}",
                    serde_json::to_string(&line).map_err(|e| e.to_string())?
                );
            }
            Ok(())
        }
        Some("--version") | Some("-V") => {
            println!(
                "atlas-build {} (atlas-core {}, rustc {}; isa {})",
                atlas_build::VERSION,
                atlas_core::VERSION,
                atlas_build::RUSTC,
                Isa::available()
                    .iter()
                    .map(|i| i.name())
                    .collect::<Vec<_>>()
                    .join(", ")
            );
            Ok(())
        }
        Some("--help") | Some("-h") | None => {
            print!("{HELP}");
            Ok(())
        }
        Some(other) => Err(format!("unknown command {other:?}; see --help")),
    }
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match run(&args) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("atlas-build: {e}");
            ExitCode::FAILURE
        }
    }
}
