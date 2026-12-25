"""The gather (python -m atlas.build gather) and the seal, on invented inputs only (invented.py)."""
from __future__ import annotations

import json
import shutil
from pathlib import Path

import pyarrow.parquet as pq
import pytest

import invented
from atlas.build.__main__ import main
from atlas.build.common import GatherError
from atlas.build.gather import gather
from atlas.build.release import pack
from atlas.build.seal import seal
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
    assert ("runs", "run-open-1: example.kinopt.zip: Z9ZZS3-T-30-phospho") in joins   # KinOpt site not measured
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
    contributions = rows(snapshot / "runs" / "kinopt_contributions.parquet")
    assert {c["time_min"] for c in contributions} == {0.0, 1.0, 2.5, 5.0, 10.0, 20.0, 45.0, 90.0}
    assert {c["time_unit"] for c in contributions} == {"min"}
    unjoined = {c["site_id"] for c in contributions if c["entity_id"] is None}
    assert unjoined == {"Z9ZZS3-T-30-phospho"}                          # kept, with a null id, and listed
    measurements = rows(snapshot / "export" / "measurements.parquet")
    assert {m["time_unit"] for m in measurements} == {"minutes"}
    assert all(m["sigma"] is None or m["sigma"] >= 0 for m in measurements)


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
    again = pack(out, tmp_path / "again")
    for a, b in zip(assets, again, strict=True):
        assert a.read_bytes() == b.read_bytes(), a.name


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


def test_tfopt_weights_and_contributions_are_model_values_of_the_run(snapshot):
    weights = rows(snapshot / "runs" / "tfopt_weights.parquet")
    assert {(w["tf_id"], w["target_id"]) for w in weights} >= {("Z9ZZT1", "Z9ZZG1"), ("Z9ZZT2", "Z9ZZG2")}
    assert {w["target_id"] for w in weights if w["entity_id"] is None} == {"Z9ZZG4"}   # not a transcript of the study
    assert {w["entity_id"] for w in weights if w["entity_id"]} == {"Z9ZZG1", "Z9ZZG2", "Z9ZZG3"}
    contributions = rows(snapshot / "runs" / "tfopt_contributions.parquet")
    assert contributions and all(c["time_unit"] is None and c["time_min"] is None for c in contributions)
    joins = {(j["item"], j["reason"]) for j in atlas(snapshot)["joins"]}
    assert any(item == "run-open-1: synthetic-study.tfopt.zip" and "no time unit" in why for item, why in joins)
    assert any(item == "run-open-1: synthetic-study.tfopt.zip: Z9ZZG4" for item, _ in joins)
    files = {f["path"]: f["kind"] for f in atlas(seal_copy(snapshot))["files"]}
    assert files["runs/tfopt_weights.parquet"] == files["runs/tfopt_contributions.parquet"] == "model"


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
