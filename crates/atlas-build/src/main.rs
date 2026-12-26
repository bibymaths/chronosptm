//! `atlas-build precompute SNAPSHOT`, `atlas-build bench SNAPSHOT`, `atlas-build bench changepoints`,
//! `atlas-build bench force` and `atlas-build bench sigma`; see `--help`.

use atlas_build::bench::{
    bench, bench_changepoints, bench_force, bench_sigma, BenchOptions, ChangepointOptions,
    ForceOptions, SigmaOptions,
};
use atlas_build::precompute::{precompute, Options};
use atlas_core::changepoint::Penalty;
use atlas_core::Isa;
use std::path::PathBuf;
use std::process::ExitCode;

const HELP: &str = "\
atlas-build: the files a ChronosPTM atlas snapshot precomputes (atlas/FORMAT.md)

usage:
  atlas-build precompute SNAPSHOT [--resolution 64] [--grid 32] [--k 20] [--min-overlap 0.5]
                                  [--threads N] [--isa auto|scalar|avx2|neon]
      reads SNAPSHOT/similarity/input.json and writes index.json, rows-NNNN.f32, topk.i32
      and topk.f32 next to it; then, if there is SNAPSHOT/runs/changepoints-input.json, writes
      each run's engine/changepoints.json; if there is SNAPSHOT/runs/distances-input.json,
      writes SNAPSHOT/runs/distances.json; and for every run whose engine/ has fluxes.json,
      writes its engine/sigma.json
  atlas-build bench SNAPSHOT [--isa auto|scalar|avx2|neon] [--queries 64] [--resolution 64]
                             [--grid 32] [--min-overlap 0.5] [--frechet MINUTES]
      times the distance kernel (and Frechet with --frechet) on one thread per instruction
      set (every available one unless --isa is given) and prints one JSON line each
  atlas-build bench changepoints [--isa auto|scalar|avx2|neon] [--series 64]
                                 [--lengths 241,1000,10000] [--penalty mbic|bic]
      times the change-point detector (detect_batch; and the solvers op and pelt up to
      1000 points) on invented series, one thread per instruction set, one JSON line each
  atlas-build bench force [--isa auto|scalar|avx2|neon] [--nodes 1500] [--iterations N]
      times the force layout of Zen mode on an invented graph (livegraph's iterations for
      its size unless --iterations is given), one thread per instruction set, one JSON
      line each
  atlas-build bench sigma [--isa auto|scalar|avx2|neon] [--pairs 64] [--times 1000]
      times the sigma kernels (sigma_terms, sigma_total) on invented fluxes near equilibrium
      and far from it, one thread per instruction set, one JSON line each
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

/// `(flag, value)` pairs, in the order given.
type Flags = Vec<(String, String)>;

/// `([argument], [(flag, value)])` from `ARGUMENT... --flag value --flag=value ...`, with at most `most` arguments
/// that are not flags.
fn arguments(args: &[String], flags: &[&str], most: usize) -> Result<(Vec<String>, Flags), String> {
    let mut plain = Vec::new();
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
        } else if plain.len() < most {
            plain.push(a.clone());
        } else {
            return Err(format!("unexpected argument {a:?}"));
        }
    }
    Ok((plain, out))
}

/// `(snapshot, [(flag, value)])` from `SNAPSHOT --flag value --flag=value ...`.
fn split(args: &[String], flags: &[&str]) -> Result<(PathBuf, Flags), String> {
    let (plain, out) = arguments(args, flags, 1)?;
    let snapshot = plain.into_iter().next().ok_or("missing SNAPSHOT")?;
    Ok((PathBuf::from(snapshot), out))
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
        Some("bench") if args.get(1).map(String::as_str) == Some("changepoints") => {
            let (_, kv) = arguments(&args[2..], &["isa", "series", "lengths", "penalty"], 0)?;
            let mut o = ChangepointOptions::default();
            for (k, v) in kv {
                match k.as_str() {
                    "isa" => o.isa = isa_of(&v)?,
                    "series" => o.series = parse(&k, &v)?,
                    "lengths" => {
                        o.lengths = v
                            .split(',')
                            .map(|x| parse(&k, x.trim()))
                            .collect::<Result<_, _>>()?
                    }
                    "penalty" => {
                        o.penalty = match v.as_str() {
                            "mbic" => Penalty::Mbic,
                            "bic" => Penalty::Bic,
                            _ => return Err(format!("--penalty {v:?}: expected mbic or bic")),
                        }
                    }
                    _ => unreachable!(),
                }
            }
            for line in bench_changepoints(&o).map_err(|e| e.to_string())? {
                println!(
                    "{}",
                    serde_json::to_string(&line).map_err(|e| e.to_string())?
                );
            }
            Ok(())
        }
        Some("bench") if args.get(1).map(String::as_str) == Some("force") => {
            let (_, kv) = arguments(&args[2..], &["isa", "nodes", "iterations"], 0)?;
            let mut o = ForceOptions::default();
            for (k, v) in kv {
                match k.as_str() {
                    "isa" => o.isa = isa_of(&v)?,
                    "nodes" => o.nodes = parse(&k, &v)?,
                    "iterations" => o.iterations = Some(parse(&k, &v)?),
                    _ => unreachable!(),
                }
            }
            for line in bench_force(&o).map_err(|e| e.to_string())? {
                println!(
                    "{}",
                    serde_json::to_string(&line).map_err(|e| e.to_string())?
                );
            }
            Ok(())
        }
        Some("bench") if args.get(1).map(String::as_str) == Some("sigma") => {
            let (_, kv) = arguments(&args[2..], &["isa", "pairs", "times"], 0)?;
            let mut o = SigmaOptions::default();
            for (k, v) in kv {
                match k.as_str() {
                    "isa" => o.isa = isa_of(&v)?,
                    "pairs" => o.pairs = parse(&k, &v)?,
                    "times" => o.times = parse(&k, &v)?,
                    _ => unreachable!(),
                }
            }
            for line in bench_sigma(&o).map_err(|e| e.to_string())? {
                println!(
                    "{}",
                    serde_json::to_string(&line).map_err(|e| e.to_string())?
                );
            }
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
