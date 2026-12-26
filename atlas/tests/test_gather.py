"""The gather (python -m atlas.build gather) and the seal, on invented inputs only (invented.py)."""
from __future__ import annotations

import hashlib
import json
import math
import shutil
import zipfile
from collections import defaultdict
from pathlib import Path

import pyarrow.parquet as pq
import pytest

import invented
from atlas.build.__main__ import main
from atlas.build.common import GatherError, clean, write_json
from atlas.build.gather import changepoints_input, distances_input, gather
from atlas.build.release import pack
from atlas.build.seal import kind_of, seal
from atlas.build.verify import verify


@pytest.fixture(scope="session")
def inputs(tmp_path_factory):
    return invented.make(tmp_path_factory.mktemp("invented"))


def config_with(config: Path, tmp: Path, name: str, drop: tuple[str, ...] = (), **replace) -> Path:
    """A copy of the invented gather configuration writing to tmp/name, without the sections in drop."""
    import tomllib

    text = config.read_text().replace('out = "snapshot"', f'out = "{tmp / name}"')
    for old, new in replace.items():
        text = text.replace(old, new)
    if drop:
        cfg = tomllib.loads(text)
        kept = []
        for block in text.split("\n["):
            head = block.split("]", 1)[0].strip("[")
            if head not in drop:
                kept.append(block)
        text = "\n[".join(kept)
        assert all(d not in tomllib.loads(text) for d in drop) and cfg
    out = tmp / f"{name}.toml"
    out.write_text(text)
    return out


@pytest.fixture(scope="session")
def snapshot(inputs, tmp_path_factory):
    tmp = tmp_path_factory.mktemp("snap")
    return gather(config_with(inputs, tmp, "snapshot"))


def atlas(snapshot: Path) -> dict:
    return json.loads((snapshot / "atlas.json").read_text())


def rows(path: Path) -> list[dict]:
    return pq.read_table(path).to_pylist()


def test_nothing_that_is_not_public_reaches_the_snapshot(snapshot):
    for path in snapshot.rglob("*"):
        if path.is_file():
            data = path.read_bytes()
            for name in invented.NON_PUBLIC_NAMES:
                assert name.encode() not in data, f"{name} in {path.relative_to(snapshot)}"
    assert {s["study_key"] for s in rows(snapshot / "export" / "studies.parquet")} == {invented.OPEN,
                                                                                      invented.SECOND}
    assert {r["run_id"] for r in json.loads((snapshot / "runs" / "runs.json").read_text())["runs"]} == {
        "run-open-1", "run-open-2"}
    assert [n["key"] for n in json.loads((snapshot / "network" / "sources.json").read_text())["networks"]] == [
        "network-open"]
    assert [r["key"] for r in json.loads((snapshot / "forge" / "releases.json").read_text())["releases"]] == [
        "forge-open"]


def test_what_was_left_out_is_counted_with_its_reason(snapshot):
    left = {(x["section"], x["reason"]): x["count"] for x in atlas(snapshot)["left_out"]}
    assert left[("runs", "a run whose licence record does not allow publishing the bundle "
                         "(pktmodels.licence.may_publish_bundle)")] == 1
    assert left[("runs", "a run fitted to a study that ChronosPTM's public export does not hold")] == 1
    assert left[("derived", "a ptmcurve gallery page whose licence ptmcurve's release does not state")] == 1
    assert left[("derived", "a ptmcurve gallery page: an invented reason to leave it out")] == 1
    assert left[("forge", "a ChronosForge release linked to no public study")] == 1
    assert sum(n for (section, _), n in left.items() if section == "export") == 2
    assert sum(n for (section, _), n in left.items() if section == "network") == 1


def test_every_join_failure_is_listed(snapshot):
    joins = {(j["section"], j["item"]) for j in atlas(snapshot)["joins"]}
    for run in ("run-open-1", "run-open-2"):                                          # T10001 is not in the study
        assert ("runs", f"{run}: protein T10001") in joins and ("runs", f"{run}: rna T10001") in joins
    trajectories = rows(snapshot / "runs" / "trajectories.parquet")
    unjoined = {(t["layer"], t["protein"]) for t in trajectories if t["entity_id"] is None}
    assert unjoined == {("protein", "T10001"), ("rna", "T10001")}                     # kept, with a null id
    assert {t["entity_id"] for t in trajectories} >= {"P10001-S-5-phospho", "P10001", "P10002-Y-3-phospho"}


def test_the_three_kinds_stay_apart(snapshot):
    curves = json.loads((snapshot / "similarity" / "input.json").read_text())["curves"]
    kinds = {c["kind"] for c in curves}
    assert kinds == {"measured", "derived", "model"}
    assert all(c["id"].startswith(c["kind"] + "|") for c in curves)
    measured = [c for c in curves if c["kind"] == "measured"]
    assert {c["replicate"] for c in measured} == {"r1", "r2"}           # every replicate, none averaged
    assert all(c["noise"] is None for c in curves if c["kind"] == "model")
    assert "value_obs" not in pq.read_schema(snapshot / "runs" / "trajectories.parquet").names


def test_times_are_in_minutes_and_missing_stays_null(snapshot):
    measurements = rows(snapshot / "export" / "measurements.parquet")
    assert {m["time_unit"] for m in measurements} == {"minutes"}
    assert all(m["sigma"] is None or m["sigma"] >= 0 for m in measurements)
    trajectories = rows(snapshot / "runs" / "trajectories.parquet")
    assert trajectories and all(t["time_min"] is not None and t["time_min"] >= 0 for t in trajectories)


def test_the_same_inputs_give_the_same_bytes(inputs, tmp_path):
    a = gather(config_with(inputs, tmp_path, "a"))
    b = gather(config_with(inputs, tmp_path, "b"))
    files_a = sorted(p.relative_to(a).as_posix() for p in a.rglob("*") if p.is_file())
    assert files_a == sorted(p.relative_to(b).as_posix() for p in b.rglob("*") if p.is_file())
    for name in files_a:
        assert (a / name).read_bytes() == (b / name).read_bytes(), name


def test_a_changed_input_is_refused_and_nothing_is_written(inputs, tmp_path):
    export = Path(next(line.split('"')[1] for line in inputs.read_text().splitlines() if line.startswith("path")))
    copy = tmp_path / "export"
    shutil.copytree(export, copy)
    table = copy / "measurements.parquet"
    table.write_bytes(table.read_bytes() + b"\0")
    config = config_with(inputs, tmp_path, "changed", **{f'path = "{export}"': f'path = "{copy}"'})
    with pytest.raises(GatherError, match="sha256"):
        gather(config)
    assert not (tmp_path / "changed").exists()


def test_a_missing_source_is_an_empty_section_with_a_sentence(inputs, tmp_path):
    config = config_with(inputs, tmp_path, "bare", drop=("models", "network", "forge", "ptmcurve",
                                                         "ptmcurve_gallery"))
    out = gather(config)
    sections = atlas(out)["sections"]
    assert sections["runs"]["runs"] == 0 and "No public run is registered" in sections["runs"]["note"]
    assert sections["network"]["networks"] == 0 and sections["network"]["note"]
    assert sections["forge"]["releases"] == 0 and sections["derived"]["sources"] == 0
    assert rows(out / "runs" / "trajectories.parquet") == []


def test_an_out_of_date_registry_index_keeps_its_runs_out_by_name(inputs, tmp_path):
    root = Path(next(line.split('"')[1] for line in inputs.read_text().splitlines() if line.startswith("root")))
    copy = tmp_path / "registry"
    shutil.copytree(root, copy)
    (copy / "index.json").write_text('{"format": "phoskintime-models-index/1", "runs": []}\n')
    out = gather(config_with(inputs, tmp_path, "stale", **{f'root = "{root}"': f'root = "{copy}"'}))
    assert json.loads((out / "runs" / "runs.json").read_text())["runs"] == []
    failed = {j["item"]: j["reason"] for j in atlas(out)["joins"] if j["section"] == "runs"}
    assert "out of date" in failed["run-open-1"] and "out of date" in failed["run-open-2"]
    assert all(name.encode() not in (out / "atlas.json").read_bytes() for name in invented.NON_PUBLIC_NAMES)


def test_a_non_empty_output_folder_is_refused(inputs, tmp_path):
    (tmp_path / "used").mkdir()
    (tmp_path / "used" / "x").write_text("x")
    with pytest.raises(GatherError, match="not empty"):
        gather(config_with(inputs, tmp_path, "used"))


def test_seal_lists_every_file_and_checks_the_limits(inputs, tmp_path):
    out = gather(config_with(inputs, tmp_path, "sealed"))
    report = seal(out)
    listed = {f["path"]: f for f in atlas(out)["files"]}
    on_disk = {p.relative_to(out).as_posix() for p in out.rglob("*") if p.is_file()} - {"atlas.json", "SHA256SUMS"}
    assert {"CITATION.cff", ".zenodo.json"} <= on_disk
    assert set(listed) == on_disk and report["files"] == len(on_disk)
    assert listed["export/measurements.parquet"]["kind"] == "measured"
    assert listed["runs/trajectories.parquet"]["kind"] == "model"
    assert listed["derived/curves.parquet"]["kind"] == "derived"
    first = (out / "atlas.json").read_bytes()
    seal(out)
    assert (out / "atlas.json").read_bytes() == first
    with pytest.raises(GatherError, match="over the limit"):
        seal(out, max_bytes=1000)
    assert seal(out, warn_bytes=1000)["warnings"]


def test_the_command(inputs, tmp_path, capsys):
    assert main(["gather", str(config_with(inputs, tmp_path, "cli"))]) == 0
    assert main(["seal", str(tmp_path / "cli")]) == 0
    assert main(["gather", str(config_with(inputs, tmp_path, "cli"))]) == 2      # not empty: refused
    assert "refused" in capsys.readouterr().err


def test_verify_finds_every_change_to_a_sealed_snapshot(inputs, tmp_path):
    out = gather(config_with(inputs, tmp_path, "checked"))
    assert verify(out) and "not sealed" in verify(out)[0]
    seal(out)
    assert verify(out) == []
    table = out / "network" / "edges.parquet"
    table.write_bytes(table.read_bytes()[:-1] + b"\0")
    assert any("edges.parquet" in p for p in verify(out))
    seal(out)
    (out / "extra.txt").write_text("x")
    assert verify(out) == ["extra.txt: on disk but not in atlas.json"]


def test_the_release_assets_cite_without_inventing(inputs, tmp_path):
    import yaml

    out = gather(config_with(inputs, tmp_path, "released"))
    seal(out)
    assets = pack(out, tmp_path / "assets")
    names = sorted(p.name for p in assets)
    assert names == ["CITATION.cff", "NOTES.md", "SHA256SUMS", "atlas-2026-01-01.tar.gz", "atlas.json", "zenodo.json"]
    cff = yaml.safe_load((tmp_path / "assets" / "CITATION.cff").read_text())
    assert cff["version"] == "atlas-2026-01-01" and cff["date-released"] == "2026-01-01"
    assert cff["authors"] == yaml.safe_load((Path(__file__).resolve().parents[2] / "CITATION.cff").read_text())[
        "authors"]
    assert "license" not in cff                         # several licences, not all SPDX ids: none is invented
    assert {i["value"] for i in cff["identifiers"]} == {"10.0000/invented-atlas", "10.0000/invented-atlas-2"}
    z = json.loads((tmp_path / "assets" / "zenodo.json").read_text())
    assert "license" not in z and "must be chosen on Zenodo" in z["notes"]
    # every input is invented, and each file says so first
    assert cff["title"].endswith("(invented data)") and cff["abstract"].startswith("Invented data:")
    assert z["title"].endswith("(invented data)") and z["description"].startswith("Invented data:")
    notes = (tmp_path / "assets" / "NOTES.md").read_text().splitlines()
    assert notes[2].startswith("**Invented data:")
    again = pack(out, tmp_path / "again")
    for a, b in zip(assets, again, strict=True):
        assert a.read_bytes() == b.read_bytes(), a.name


def test_invented_is_written_and_must_be_true_or_false(inputs, snapshot, tmp_path):
    assert atlas(snapshot)["invented"] is True
    real = gather(config_with(inputs, tmp_path, "real", **{"invented = true\n": ""}))
    assert atlas(real)["invented"] is False
    seal(real)
    assets = pack(real, tmp_path / "real-assets")
    from atlas.build.release import INVENTED

    text = "".join(p.read_text() for p in assets if p.suffix in (".md", ".cff", ".json"))
    assert INVENTED not in text and "(invented data)" not in text
    with pytest.raises(GatherError, match="invented is 'yes'"):
        gather(config_with(inputs, tmp_path, "word", **{"invented = true": 'invented = "yes"'}))


def test_a_snapshot_name_must_be_a_dated_atlas_release(inputs, tmp_path):
    config = config_with(inputs, tmp_path, "badname", **{'snapshot = "atlas-2026-01-01"': 'snapshot = "latest"'})
    with pytest.raises(GatherError, match="atlas-YYYY-MM-DD"):
        gather(config)


def test_a_home_folder_never_reaches_a_sealed_snapshot(inputs, tmp_path):
    out = gather(config_with(inputs, tmp_path, "home"))
    releases = json.loads((out / "forge" / "releases.json").read_text())["releases"]
    assert "~/raw/samplesheet.tsv" in releases[0]["steps"][0]["commands"][0]      # the record's home path, shortened
    seal(out)
    card = out / "runs" / "run-open-1" / "RUN_CARD.json"
    card.write_text(card.read_text().replace('"chronosptm"', '"/home/someone/chronosptm"', 1))
    with pytest.raises(GatherError, match="RUN_CARD.json"):
        seal(out)


def test_gather_writes_no_companion_tables(inputs, snapshot):
    # a registry may keep a run's KinOpt and TFOpt bundles next to it (the invented one does, for run-open-1): the
    # gather reads none of them, so no table of theirs, no bundle and no "companions" field reaches the snapshot
    import tomllib

    registry = Path(tomllib.loads(inputs.read_text())["models"]["root"])
    assert {p.name for p in registry.rglob("*") if p.name.endswith((".kinopt.zip", ".tfopt.zip"))} == {
        "example.kinopt.zip", "synthetic-study.tfopt.zip"}
    for name in ("kinopt_contributions.parquet", "tfopt_weights.parquet", "tfopt_contributions.parquet"):
        assert not (snapshot / "runs" / name).exists(), name
    assert [p for p in snapshot.rglob("*") if p.name.endswith((".kinopt.zip", ".tfopt.zip"))] == []
    runs = json.loads((snapshot / "runs" / "runs.json").read_text())["runs"]
    assert runs and all("companions" not in r for r in runs)
    assert set(atlas(snapshot)["sections"]["runs"]) == {"runs", "trajectories", "note"}
    assert [j for j in atlas(snapshot)["joins"] if ".kinopt.zip" in j["item"] or ".tfopt.zip" in j["item"]] == []
    files = {f["path"] for f in atlas(seal_copy(snapshot))["files"]}
    assert not {f for f in files if "kinopt" in f or "tfopt" in f}


def test_atlas_json_names_only_the_viewer_the_site_reads(snapshot):
    # the Model card names phoskintime-vis (the run's bundle opens there); no other viewer is offered by the site
    assert set(atlas(snapshot)["viewers"]) == {"phoskintime_vis"}


def seal_copy(snapshot: Path) -> Path:
    copy = snapshot.with_name(snapshot.name + "-sealed")
    if not copy.exists():
        shutil.copytree(snapshot, copy)
        seal(copy)
    return copy


def test_a_study_citation_is_its_attribution(snapshot):
    studies = {s["study_key"]: s for s in rows(snapshot / "export" / "studies.parquet")}
    assert studies[invented.OPEN]["citation"] is None
    licences = {lic["key"]: lic for lic in atlas(snapshot)["licences"] if lic["scope"] == "study"}
    assert licences[invented.SECOND]["attribution"] == studies[invented.SECOND]["citation"]


def test_a_model_curve_has_one_prediction_per_time(snapshot):
    trajectories = rows(snapshot / "runs" / "trajectories.parquet")
    keys = [(t["run_id"], t["layer"], t["protein"], t["psite"], t["condition"], t["workflow"], t["scenario"],
             t["sample_id"], t["time_min"]) for t in trajectories]
    assert len(keys) == len(set(keys))
    curves = json.loads((snapshot / "similarity" / "input.json").read_text())["curves"]
    for c in curves:
        assert all(a < b for a, b in zip(c["times_min"], c["times_min"][1:], strict=False)), c["id"]
    assert sum(c["kind"] == "model" for c in curves) == 14


def pkt_member(name: str) -> bytes:
    with zipfile.ZipFile(invented.PKT_BUNDLE) as z:
        return z.read(f"by_reference.pkt/{name}")


def problem_files(problem: dict) -> set[str]:
    """Every file a PEtab problem.yaml (format 1 or 2) names."""
    if str(problem["format_version"]).startswith("2"):
        return {*problem["parameter_files"], *problem["measurement_files"], *problem["observable_files"],
                *(m["location"] for m in problem["model_files"].values())}
    return {problem["parameter_file"], *(f for p in problem["problems"] for key, files in p.items() for f in files)}


def test_run_model_files(snapshot):
    import yaml

    runs = {r["run_id"]: r for r in json.loads((snapshot / "runs" / "runs.json").read_text())["runs"]}
    for run_id, run in runs.items():
        assert run["model"] == f"runs/{run_id}/model.xml"
        model = (snapshot / run["model"]).read_bytes()
        assert model == pkt_member("provenance/model/model.xml")
        assert hashlib.sha256(model).hexdigest().startswith("026f73c8a0a2")
        for version in ("v1", "v2"):
            path = run[f"petab_{version}"]
            assert path == f"runs/{run_id}/petab/{version}/problem.yaml"
            folder = (snapshot / path).parent
            named = problem_files(yaml.safe_load((snapshot / path).read_text()))
            assert "model.xml" in named
            for name in named | {"problem.yaml"}:
                assert (folder / name).read_bytes() == pkt_member(f"petab/{version}/{name}"), name
    listed = {f["path"]: f for f in atlas(seal_copy(snapshot))["files"]}
    model = listed["runs/run-open-1/model.xml"]
    assert model["kind"] == "model (fitted SBML)" and model["sha256"].startswith("026f73c8a0a2")
    assert listed["runs/run-open-1/petab/v1/problem.yaml"]["kind"] == "PEtab problem"
    assert listed["runs/run-open-1/petab/v2/measurements.tsv"]["kind"] == "PEtab problem"
    assert verify(seal_copy(snapshot)) == []


ENGINE_FILES = ["fitted-fluxes.f64", "fluxes.json", "knobs.json", "lifted.xml", "model.json", "model.wasm",
                "parity.json"]


def test_run_engine_files(snapshot):
    runs = {r["run_id"]: r for r in json.loads((snapshot / "runs" / "runs.json").read_text())["runs"]}
    for run_id, run in runs.items():
        assert run["engine"] == f"runs/{run_id}/engine"
        assert sorted(p.name for p in (snapshot / run["engine"]).iterdir()) == ENGINE_FILES
        parity = json.loads((snapshot / run["engine"] / "parity.json").read_text())
        assert parity["reproduces"] is True and parity["engine"] == "sbmlsim-core 0.106.0"
        knobs = json.loads((snapshot / run["engine"] / "knobs.json").read_text())
        # the gather joins each state to the study's entities, as runs/trajectories.parquet does
        joined = {s["sbml_id"]: s["entity_id"] for s in knobs["species"]}
        assert joined["X_P10001_S_5"] == "P10001-S-5-phospho" and joined["Ptotal_P10001"] == "P10001"
        assert joined["Ptotal_T10001"] is None and joined["Kt_K10001"] is None
    listed = {f["path"]: f["kind"] for f in atlas(seal_copy(snapshot))["files"]}
    assert listed["runs/run-open-1/engine/lifted.xml"] == "model (fitted SBML with the atlas's experiment parameters)"
    assert listed["runs/run-open-1/engine/model.wasm"] == "model (compiled by the atlas, sbmlsim-core 0.106.0)"
    assert listed["runs/run-open-1/engine/model.json"] == "model (compiled by the atlas, sbmlsim-core 0.106.0)"
    assert listed["runs/run-open-1/engine/knobs.json"] == "metadata"
    assert listed["runs/run-open-1/engine/parity.json"] == "computed by the atlas (parity of the engine)"
    assert listed["runs/run-open-1/engine/fitted-fluxes.f64"] == "simulated by the atlas (sbmlsim-core 0.106.0)"
    assert listed["runs/run-open-1/engine/fluxes.json"] == "simulated by the atlas (sbmlsim-core 0.106.0)"
    assert verify(seal_copy(snapshot)) == []


def test_runs_json_lists_each_models_entities(snapshot):
    # model_entities: the ids of the genes and kinases of the run's model (engine/knobs.json), sorted, each once. They
    # are the Explorer's own entities: the model an entity opens (an old link, Home's search) is read from runs.json
    runs = json.loads((snapshot / "runs" / "runs.json").read_text())["runs"]
    assert runs
    for run in runs:
        knobs = json.loads((snapshot / run["engine"] / "knobs.json").read_text())
        assert run["model_entities"] == sorted({x["id"] for x in knobs["genes"] + knobs["kinases"]})
        assert run["model_entities"] == ["K10001", "P10001", "P10002", "T10001"]
        # entities stays the join to the export: the model's TF gene and its kinase are not measured
        assert run["entities"] == ["P10001", "P10001-S-5-phospho", "P10001-T-9-phospho", "P10002",
                                   "P10002-Y-3-phospho"]


def test_a_run_without_an_engine_has_no_model_entities(inputs, tmp_path, monkeypatch):
    from atlas.build import engine

    def fail(*args, **kwargs):
        raise RuntimeError("an invented failure of the engine")

    monkeypatch.setattr(engine, "build", fail)
    out = gather(config_with(inputs, tmp_path, "no-engine"))
    runs = json.loads((out / "runs" / "runs.json").read_text())["runs"]
    assert [r["run_id"] for r in runs] == ["run-open-1", "run-open-2"]
    for run in runs:
        assert run["engine"] is None and run["model_entities"] == []


def test_without_node_the_gather_still_finishes(inputs, tmp_path, monkeypatch, capsys):
    from atlas.build import engine

    real = shutil.which
    monkeypatch.setattr(engine.shutil, "which", lambda name, *a, **k: None if name == "node" else real(name, *a, **k))
    out = gather(config_with(inputs, tmp_path, "no-node"))
    err = capsys.readouterr().err
    assert [line for line in err.splitlines() if line.startswith("warning:")] == [
        ("warning: no compiled model: Node.js was not found, and the gather compiles each run's model with "
         "sbmlsim-core in Node (docs/atlas/building.md)")]   # once, for both runs
    assert "Traceback" not in err
    for run in json.loads((out / "runs" / "runs.json").read_text())["runs"]:
        assert sorted(p.name for p in (out / run["engine"]).iterdir()) == ["knobs.json", "lifted.xml", "parity.json"]
        parity = json.loads((out / run["engine"] / "parity.json").read_text())
        assert parity["reproduces"] is False and parity["reason"].startswith("Node.js was not found")


def test_run_model_files_licence(snapshot):
    # run-closed-1 holds the same bundle, but its licence record does not allow publishing it
    assert sorted(p.name for p in (snapshot / "runs").iterdir() if p.is_dir()) == ["run-open-1", "run-open-2"]


def registry_with(inputs: Path, tmp: Path, run_id: str, member: str) -> Path:
    """A copy of the invented registry whose run run_id has one more member in its bundle."""
    from pktmodels import register as R

    root = Path(next(line.split('"')[1] for line in inputs.read_text().splitlines() if line.startswith("root")))
    copy = tmp / "registry"
    shutil.copytree(root, copy)
    folder = copy / "models" / invented.OPEN / run_id
    with zipfile.ZipFile(folder / invented.PKT_BUNDLE.name, "a") as z:
        z.writestr(member, "x")
    card = json.loads((folder / "RUN_CARD.json").read_text())
    card["bundle"]["sha256"] = invented.sha256(folder / invented.PKT_BUNDLE.name)
    (folder / "RUN_CARD.json").write_text(json.dumps(card, indent=2, sort_keys=True) + "\n")
    R.update_index(copy)
    return copy


@pytest.mark.parametrize("member", ["by_reference.pkt/petab/v1/../../x", "/petab/v1/x",
                                    "by_reference.pkt/petab/v1//etc/x", "/home/someone/x", "C:\\Users\\someone\\x"])
def test_run_model_files_zip_slip(inputs, tmp_path, member):
    root = Path(next(line.split('"')[1] for line in inputs.read_text().splitlines() if line.startswith("root")))
    copy = registry_with(inputs, tmp_path, "run-open-2", member)
    out = gather(config_with(inputs, tmp_path, "slip", **{f'root = "{root}"': f'root = "{copy}"'}))
    assert [r["run_id"] for r in json.loads((out / "runs" / "runs.json").read_text())["runs"]] == ["run-open-1"]
    assert not (out / "runs" / "run-open-2").exists()
    assert not [p for p in tmp_path.rglob("x") if p.is_file()]
    reasons = [j["reason"] for j in atlas(out)["joins"] if j["item"] == "run-open-2"]
    assert len(reasons) == 1 and "'..' or an absolute path" in reasons[0]
    seal(out)                                   # the refusal stays a recorded reason: it does not block the release
    assert verify(out) == []
    assert member not in reasons[0] and "someone" not in (out / "atlas.json").read_text()


def changepoints_input_of(snapshot: Path) -> dict:
    return json.loads((snapshot / "runs" / "changepoints-input.json").read_text())


def test_the_changepoint_input_lists_the_published_runs_states_as_stored(snapshot):
    got = changepoints_input_of(snapshot)
    assert got["format"] == "chronosptm-atlas-changepoints-input/1"
    assert [r["run_id"] for r in got["runs"]] == ["run-open-1", "run-open-2"]
    stored = rows(snapshot / "runs" / "trajectories.parquet")
    for run in got["runs"]:
        knobs = json.loads((snapshot / "runs" / run["run_id"] / "engine" / "knobs.json").read_text())
        assert run["time_unit"] == knobs["time_unit"] == "min"
        # no stored trajectory is a kinase's or R_T10001's (T10001's mRNA is prescribed: TFD_T10001), so those two have
        # no series; the others keep the order of knobs.json
        ids = [s["sbml_id"] for s in run["series"]]
        assert ids == [s["sbml_id"] for s in knobs["species"] if s["sbml_id"] not in ("Kt_K10001", "R_T10001")]
        site = run["series"][ids.index("X_P10001_S_5")]
        want = sorted((t["time_min"], t["value_pred"]) for t in stored
                      if (t["run_id"], t["layer"], t["protein"], t["psite"]) == (run["run_id"], "phospho", "P10001",
                                                                                 "S_5"))
        assert (site["entity_id"], site["scenario"]) == ("P10001-S-5-phospho", "fit")
        assert list(zip(site["times"], site["values"], strict=True)) == want and len(want) == 9
    listed = {f["path"]: f["kind"] for f in atlas(seal_copy(snapshot))["files"]}
    assert listed["runs/changepoints-input.json"] == ("computed by the atlas (change-point input from the stored "
                                                      "trajectories)")


def test_the_changepoint_input_keeps_null_and_the_runs_own_time(tmp_path):
    knobs = {"time_unit": "h", "species": [{"sbml_id": "X_A_S_1", "entity_id": None, "kind": "site"}]}
    write_json(tmp_path / "runs" / "with" / "engine" / "knobs.json", knobs)
    row = {"run_id": "with", "layer": "phospho", "protein": "A", "psite": "S_1", "role": "observed",
           "condition": None, "scenario": "fit", "sample_id": "best", "value_pred": None, "time_min": 120.0}
    other = [{**row, "sample_id": "1", "value_pred": 7.0}, {**row, "condition": "c", "value_pred": 7.0}]
    runs = {"runs": [{"run_id": "with"}, {"run_id": "without-engine"}],
            "trajectories": [row, {**row, "value_pred": 1.5, "time_min": 60.0}, *other,
                             {**row, "run_id": "without-engine"}],
            "times": [2.0, 1.0, 2.0, 2.0, 2.0]}
    assert changepoints_input(tmp_path, runs)["runs"] == [{"run_id": "with", "time_unit": "h", "series": [
        {"sbml_id": "X_A_S_1", "entity_id": None, "scenario": "fit", "times": [1.0, 2.0], "values": [1.5, None]}]}]


def test_seal_names_the_change_points_of_a_run():
    assert kind_of("runs/r/engine/changepoints.json") == "computed by the atlas (change points, cpdust)"


# ------------------------------------------------------------------ distance to measured (runs/distances-input.json)
def _m(**o) -> dict:
    return {"study_key": "S", "entity_id": "X-S-1-phospho", "entity_kind": "ptm_site", "condition": None,
            "replicate": "r1", "time": 0.0, "time_unit": "minutes", "value": 0.5, "value_type": "log2_fc", **o}


def _t(**o) -> dict:
    return {"run_id": "A", "study_key": "S", "entity_id": "X-S-1-phospho", "layer": "phospho", "condition": None,
            "time_min": 0.0, "value_pred": 2.0, "unit": "fold change", "scenario": "fit", "sample_id": "best",
            "role": "observed", **o}


NO_VALUE = "the run has no fitted value at this entity, condition and measured time"
SCALE = ("the measured value type (intensity) and the model unit (fold change) are not a pair the atlas knows how to "
         "compare")


def test_the_distance_input_pairs_and_leaves_out_by_the_residuals_ts_rules():
    measured = [
        _m(time=0.0, value=0.5),                      # paired: log2(2) = 1
        _m(time=5.0, value=None),                     # measured missing
        _m(time=10.0, time_unit="h"),                 # not minutes
        _m(time=15.0),                                # no fitted value at 15 (only an unobserved state there)
        _m(time=30.0),                                # the run's value is null: a pair with the model side null
        _m(time=60.0),                                # two values at one time
        _m(time=90.0, value=1.0),                     # a fold change of 0 has no log2: model side null
        _m(entity_id="P1", entity_kind="protein"),    # the run's protein baseline is 5, the study's 0
        _m(entity_id="G1", entity_kind="transcript", value_type="intensity"),  # no known scale
        _m(entity_id="Q-T-2-phospho"),                # an entity the run does not hold: in the total only
        _m(study_key="other"),                        # another study: not counted at all
        _m(time=0.0, replicate="r2", value=-0.5),     # the second replicate, paired
    ]
    traj = [
        _t(time_min=0.0, value_pred=2.0), _t(time_min=30.0, value_pred=None),
        _t(time_min=60.0, value_pred=1.0), _t(time_min=60.0, value_pred=1.5), _t(time_min=90.0, value_pred=0.0),
        _t(value_pred=7.0, sample_id="2"),            # not the best sample
        _t(value_pred=7.0, scenario="knockout"),      # not the fit
        _t(time_min=15.0, value_pred=7.0, role="unobserved"),
        _t(entity_id="P1", layer="protein"), _t(entity_id="G1", layer="rna"),
        _t(run_id="B", time_min=15.0),                # another run
    ]
    runs = [{"run_id": "A", "study_key": "S", "layers": [{"id": "protein", "fold_change_baseline": {"time": 5.0}},
                                                         {"id": "phospho", "fold_change_baseline": {"time": 0.0}}]}]
    got = distances_input(measured, [{"study_key": "S", "baseline_time": 0.0}], runs, traj)
    baseline = "the run’s fold change is relative to time 5, the study’s log2 fold change to time 0"
    site_out = [{"reason": r, "count": 1} for r in sorted([
        "the measured value is null (missing)", "the measured time unit is h, not minutes", NO_VALUE,
        "the run’s value at this time is null", "the run stores more than one value at this time (not compared)",
        "the model value is ≤ 0, so it has no log2"])]
    total = sorted([*site_out, {"reason": baseline, "count": 1}, {"reason": SCALE, "count": 1}],
                   key=lambda x: x["reason"])
    total[[x["reason"] for x in total].index(NO_VALUE)] = {"reason": NO_VALUE, "count": 2}
    assert got == {"format": "chronosptm-atlas-distances-input/1", "runs": [{
        "run_id": "A", "study_key": "S", "left_out": total, "entities": [
            {"entity_id": "G1", "entity_kind": "transcript", "times": [], "measured": [], "model": [],
             "left_out": [{"reason": SCALE, "count": 1}]},
            {"entity_id": "P1", "entity_kind": "protein", "times": [], "measured": [], "model": [],
             "left_out": [{"reason": baseline, "count": 1}]},
            {"entity_id": "X-S-1-phospho", "entity_kind": "ptm_site", "times": [0.0, 30.0, 90.0, 0.0],
             "measured": [0.5, 0.5, 1.0, -0.5], "model": [1.0, None, None, 1.0], "left_out": site_out}]}]}


def test_the_distance_input_compares_the_same_quantity_as_stored_and_skips_unstated_baselines():
    measured = [_m(value_type="fold change", value=1.5), _m(time=5.0, value=2.0)]
    traj = [_t(value_pred=1.25), _t(time_min=5.0, value_pred=4.0)]
    # no study baseline: the log2 comparison is made under its assumption, not refused
    runs = [{"run_id": "A", "study_key": "S", "layers": [{"id": "phospho", "fold_change_baseline": {"time": 3.0}}]}]
    got = distances_input(measured, [{"study_key": "S", "baseline_time": None}], runs, traj)["runs"][0]
    assert got["entities"][0]["measured"] == [1.5, 2.0] and got["entities"][0]["model"] == [1.25, 2.0]
    assert got["left_out"] == []
    # a run without trajectories holds no entity, and every measured value is counted as left out
    empty = distances_input(measured, [], [{"run_id": "Z", "study_key": "S"}], traj)["runs"][0]
    assert empty == {"run_id": "Z", "study_key": "S", "entities": [],
                     "left_out": [{"reason": NO_VALUE, "count": 2}]}


def test_a_baseline_is_written_as_javascript_writes_the_number():
    from atlas.build.residuals import js_number

    cases = {0.0: "0", -0.0: "0", 5.0: "5", 1.5: "1.5", 1e21: "1e+21", 1e-7: "1e-7", 1.2e-7: "1.2e-7", 1e-6: "0.000001",
             123456789012345680000.0: "123456789012345680000", 2.0 ** 53: "9007199254740992", -0.25: "-0.25",
             float("nan"): "NaN", float("inf"): "Infinity", 1.7976931348623157e308: "1.7976931348623157e+308",
             5e-324: "5e-324", 100.0: "100", 0.1 + 0.2: "0.30000000000000004"}
    assert {x: js_number(x) for x in cases} == cases
    assert js_number(0) == "0" and js_number(60) == "60"


def test_the_distance_input_of_the_snapshot_pairs_every_measured_value_it_can(snapshot):
    got = json.loads((snapshot / "runs" / "distances-input.json").read_text())
    assert got["format"] == "chronosptm-atlas-distances-input/1"
    assert [(r["run_id"], r["study_key"]) for r in got["runs"]] == [("run-open-1", invented.OPEN),
                                                                     ("run-open-2", invented.OPEN)]
    stored = rows(snapshot / "runs" / "trajectories.parquet")
    measured = [m for m in rows(snapshot / "export" / "measurements.parquet") if m["study_key"] == invented.OPEN]
    kind = {"phospho": "ptm_site", "protein": "protein", "rna": "transcript"}
    for run in got["runs"]:
        # independent: every measured value against every stored row
        want = defaultdict(list)
        for m in measured:
            if m["value"] is None:
                continue
            hits = {t["value_pred"] for t in stored if t["run_id"] == run["run_id"] and t["role"] == "observed"
                    and t["scenario"] == "fit" and kind.get(t["layer"]) == m["entity_kind"]
                    and t["entity_id"] == m["entity_id"] and t["time_min"] == m["time"] and t["value_pred"] is not None}
            if len(hits) == 1 and min(hits) > 0:
                want[m["entity_id"], m["entity_kind"]].append((m["value"], math.log2(min(hits))))
        have = {(e["entity_id"], e["entity_kind"]): [(a, b) for a, b in zip(e["measured"], e["model"], strict=True)
                                                     if a is not None and b is not None] for e in run["entities"]}
        assert {k: v for k, v in have.items() if v} == dict(want) and len(want) > 3
        assert all(len(e["times"]) == len(e["measured"]) == len(e["model"]) for e in run["entities"])
        counted = sum(len(v) for v in want.values()) + sum(x["count"] for x in run["left_out"])
        assert counted == len(measured)
    listed = {f["path"]: f["kind"] for f in atlas(seal_copy(snapshot))["files"]}
    assert listed["runs/distances-input.json"] == ("computed by the atlas (distance input from the stored trajectories "
                                                   "and the measured values)")


def test_distances_json_is_sealed_and_listed(snapshot, tmp_path):
    out = tmp_path / "with-distances"
    shutil.copytree(snapshot, out)
    # what atlas-build precompute writes (invented numbers)
    write_json(out / "runs" / "distances.json", {"format": "chronosptm-atlas-distances/1", "isa": "scalar", "runs": [
        {"run_id": "run-open-1", "study_key": invented.OPEN, "total": {"rss": 1.5, "n": 3, "left_out": []},
         "entities": []}]})
    seal(out)
    listed = {f["path"]: f for f in atlas(out)["files"]}
    assert listed["runs/distances.json"]["kind"] == "computed by the atlas (distance to measured)"
    assert listed["runs/distances.json"]["sha256"] == hashlib.sha256((out / "runs" / "distances.json").read_bytes()
                                                                     ).hexdigest()
    assert verify(out) == []
    assert kind_of("runs/distances.json") == "computed by the atlas (distance to measured)"


def test_sigma_json_is_sealed_and_listed(snapshot, tmp_path):
    out = tmp_path / "with-sigma"
    shutil.copytree(snapshot, out)
    engine = out / "runs" / "run-open-1" / "engine"
    knobs = json.loads((engine / "knobs.json").read_text())
    fluxes = json.loads((engine / "fluxes.json").read_text())
    # the fluxes the precompute reads come from the parity simulation: every pair's two reactions are columns
    assert set(fluxes["columns"]) >= {r for p in knobs["reaction_pairs"] for r in (p["forward"], p["reverse"])}
    assert len(knobs["reaction_pairs"]) == 9 and fluxes["rows"] > 0
    # what atlas-build precompute writes (invented numbers)
    write_json(engine / "sigma.json", {"format": "chronosptm-atlas-sigma/1",
                                       "label": "σ, opposite reactions paired (computed by the atlas)",
                                       "unit": "k_B/min", "isa": "scalar", "atol": 1e-8,
                                       "fluxes": "fitted-fluxes.f64", "t": [0.0], "total": [0.25], "bound": [False],
                                       "missing": [0], "n_pairs": 0, "nodes": [], "unpaired": []})
    seal(out)
    listed = {f["path"]: f for f in atlas(out)["files"]}
    path = "runs/run-open-1/engine/sigma.json"
    assert listed[path]["kind"] == "σ, opposite reactions paired (computed by the atlas)"
    assert listed[path]["sha256"] == hashlib.sha256((engine / "sigma.json").read_bytes()).hexdigest()
    assert verify(out) == []
    assert kind_of(path) == "σ, opposite reactions paired (computed by the atlas)"


def _fixture_numbers(rows: list[dict], key: str) -> list[dict]:
    """The shared fixture's rows with "NaN", "Infinity" and "-Infinity" read as the numbers they stand for."""
    return [{**r, key: float(r[key]) if isinstance(r[key], str) else r[key]} for r in rows]


def test_the_shared_pairing_fixture_names_every_reason_and_lists_nothing_non_finite():
    # atlas/web/tests/unit/compute.test.ts checks residuals() against the same expectation
    fx = json.loads((Path(__file__).parent / "fixtures" / "residuals-pairing.json").read_text())
    got = distances_input(_fixture_numbers(fx["measured"], "value"), fx["studies"], fx["runs"],
                          _fixture_numbers(fx["trajectories"], "value_pred"))
    assert [r["run_id"] for r in got["runs"]] == list(fx["expected"])
    for run in got["runs"]:
        want = fx["expected"][run["run_id"]]
        assert {x["reason"]: x["count"] for x in run["left_out"]} == want["left_out"]
        assert [x["reason"] for x in run["left_out"]] == sorted(want["left_out"])
        assert [f"{e['entity_id']}\t{e['entity_kind']}" for e in run["entities"]] == want["entities"]
        for e in run["entities"]:
            pairs = [[e["entity_id"], e["entity_kind"], t, a, b]
                     for t, a, b in zip(e["times"], e["measured"], e["model"], strict=True) if b is not None]
            assert pairs == [p for p in want["points"] if p[:2] == [e["entity_id"], e["entity_kind"]]]
            # every listed number is finite: nothing changes when the file is written (JSON has no NaN or infinity)
            assert all(math.isfinite(x) for x in e["measured"] + e["times"])
            assert all(x is None or math.isfinite(x) for x in e["model"])
        assert clean(run) == run
        listed = sum(len(e["measured"]) for e in run["entities"])
        with_null_model = sum(want["left_out"].get(r, 0) for r in (
            "the run’s value at this time is null", "the run’s value at this time is not finite",
            "the model value is ≤ 0, so it has no log2"))
        assert listed == len(want["points"]) + with_null_model
