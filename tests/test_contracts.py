"""The ecosystem contracts (API 1.2): canonical ids, self-describing values, replicates and layers served as such,
strict ingest, and the long table for ptmcurve. Every accession-like id, gene and value here is invented."""
import csv
import io
import json
import math
import os
import shutil
import subprocess

import pytest
from fastapi.testclient import TestClient

ECO = "Synthetic2026_eco"
PROTEIN_ONLY = "Synthetic2026_prot"
SECOND, SINGLE = "Synthetic2026_second", "Synthetic2026_single"
# Invented accessions in UniProt's syntax; SYN001 is not one, so it cannot be mapped.
A, B = "Q9ZZZ1", "Q9ZZZ2"
BASE = {"study_name": f"{ECO}: invented", "disease_doid": "Unknown", "condition": "invented",
        "column_mapping": {"t0": 0.0, "t1": 1.0, "t2": 2.0}, "value_type": "intensity", "time_unit": "hours",
        "license": "CC-BY-4.0", "doi": "10.0000/invented", "redistribute": True, "units": "invented units"}
HEAD = "UniProt,Gene,PTM,t0,t1,t2\n"


def sequence(**at):
    """An invented 30-residue sequence of alanines with the named residues placed: sequence(S=10)."""
    letters = ["A"] * 30
    for residue, position in at.items():
        letters[position - 1] = residue[0]
    return "".join(letters)


# The default mapping table of these tests: it confirms the sites they use
TABLE = ("uniprot\tentry_name\tgene\tsynonyms\tsequence\n"
         f"{A}\tGENEA_TEST\tGENEA\t\t{sequence(T=5, S=10, C=12, K=20)}\n"
         f"{B}\tGENEB_TEST\tGENEB\t\t{sequence(T=5, S=10)}\n")


@pytest.fixture
def db():
    from backend.database import Base, engine

    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)


@pytest.fixture
def ingest(db, tmp_path, monkeypatch):
    from data_pipeline import ingest as module

    monkeypatch.setenv("CHRONOSPTM_ASSETS", str(tmp_path))
    (tmp_path / "default-mapping.tsv").write_text(TABLE)
    monkeypatch.setenv("PTMWEAVE_MAPPING", str(tmp_path / "default-mapping.tsv"))

    def run(data, key=ECO, drop=(), **meta):
        folder = tmp_path / key
        folder.mkdir(exist_ok=True)
        merged = {k: v for k, v in (BASE | meta).items() if k not in drop}
        (folder / "metadata.json").write_text(json.dumps(merged))
        (folder / "data.csv").write_text(data)
        module.process_all_folders()
    return run


@pytest.fixture
def client(monkeypatch):
    from backend.main import app

    monkeypatch.delenv("CHRONOSPTM_MODE", raising=False)
    with TestClient(app) as c:
        yield c


def records(client, **params):
    response = client.get("/api/v1/records", params={"key": ECO, **params})
    assert response.status_code == 200, response.text
    return response.json()


def study(client):
    [found] = client.get("/api/v1/studies", params={"key": ECO}).json()
    return found


# ---------------------------------------------------------------- ids
def test_sites_carry_canonical_ids_and_readable_parts(ingest, client):
    ingest(HEAD + f"{A},GENEA,pS10,10,20,40\n{A},GENEA,acK20,10,20,40\n")
    got = {(r["site_id"], r["protein"], r["gene"], r["accession"], r["residue"], r["position"], r["ptm"])
           for r in records(client)}
    assert got == {(f"{A}-S-10-phospho", A, "GENEA", A, "S", 10, "phospho"),
                   (f"{A}-K-20-acetyl", A, "GENEA", A, "K", 20, "acetyl")}
    assert all((r["id_status"], r["unmapped_reason"], r["id_note"]) == ("ok", None, None) for r in records(client))


def test_rows_that_cannot_be_mapped_are_stored_with_the_reason(ingest, client, capsys):
    ingest(HEAD + "SYN001,GENEA,pS10,10,20,40\n" + f"{A},GENEB,Weird X9,10,20,40\n")
    assert "2 rows without a canonical id" in capsys.readouterr().out
    rows = records(client)
    assert {r["gene"] for r in rows} == {"GENEA", "GENEB"}
    assert all(r["site_id"] is None and r["unmapped_reason"] for r in rows)


def test_a_modification_ptmweave_knows_keeps_its_id(ingest, client):
    ingest(HEAD + f"{A},GENEA,Palmitoyl C12,10,20,40\n")
    assert {(r["site_id"], r["ptm"]) for r in records(client)} == {(f"{A}-C-12-palmitoyl", "palmitoyl")}


def test_a_mapping_table_checks_residue_and_gene(ingest, client, monkeypatch, tmp_path):
    table = tmp_path / "mapping.tsv"
    table.write_text("uniprot\tentry_name\tgene\tsynonyms\tsequence\n"
                     f"{A}\tGENEA_TEST\tGENEA\t\tMAAAAAAAAS\n{B}\tGENEB_TEST\tGENEB\t\tMAAAAAAAAT\n")
    monkeypatch.setenv("PTMWEAVE_MAPPING", str(table))
    (tmp_path / "packs").mkdir()
    ingest(HEAD + f"{A},GENEA,pS10,10,20,40\n{B},GENEB,pS10,10,20,40\n{A},GENEB,pS10,10,20,40\n"
           ",GENEA,pS10,10,20,40\n")
    by_gene = {(r["accession"], r["gene"], r["time"]): r for r in records(client)}
    assert by_gene[(A, "GENEA", 1.0)]["site_id"] == f"{A}-S-10-phospho"
    assert by_gene[(A, "GENEA", 1.0)]["id_note"] is None
    assert "does not match" in by_gene[(B, "GENEB", 1.0)]["unmapped_reason"]
    assert "names" in by_gene[(A, "GENEB", 1.0)]["unmapped_reason"]


# ---------------------------------------------------------------- self-describing values
def test_every_record_declares_unit_value_type_and_baseline(ingest, client):
    ingest(HEAD + f"{A},GENEA,pS10,10,20,40\n", time_unit="minutes")
    for r in records(client) + client.get("/api/v1/visualize", params={"key": ECO}).json():
        assert (r["time_unit"], r["value_type"], r["baseline_time"]) == ("minutes", "log2_fc", 0.0)
    s = study(client)
    assert (s["value_type"], s["input_value_type"], s["value_type_declared"], s["time_unit_declared"]) == (
        "log2_fc", "intensity", True, True)


def test_an_undeclared_pack_is_accepted_and_flagged(ingest, client, capsys):
    ingest(HEAD + f"{A},GENEA,pS10,10,20,40\n", drop=("value_type", "time_unit"))
    out = capsys.readouterr().out
    assert "value_type" in out and "time_unit" in out
    s = study(client)
    assert (s["input_value_type"], s["value_type_declared"], s["time_unit_declared"], s["time_unit"]) == (
        "intensity", False, False, "hours")


@pytest.mark.parametrize("value_type, cells, expected", [
    ("intensity", "10,20,40", {1.0: 1.0, 2.0: 2.0}),
    ("log2_intensity", "3,4,5", {1.0: 1.0, 2.0: 2.0}),
    ("linear_fc", "1,2,4", {1.0: 1.0, 2.0: 2.0}),
    ("log2_fc", "0,1,2", {1.0: 1.0, 2.0: 2.0}),
])
def test_declared_value_types_are_converted_as_declared(ingest, client, value_type, cells, expected):
    ingest(HEAD + f"{A},GENEA,pS10,{cells}\n", value_type=value_type, baseline_time=0.0)
    rows = client.get("/api/v1/visualize", params={"key": ECO}).json()
    assert {r["time_value"]: round(r["log2fc"], 12) for r in rows} == expected
    assert {r["value_type"] for r in rows} == {"log2_fc"}


def test_fold_changes_need_no_baseline_column_but_a_declared_time(ingest, client):
    ingest(f"UniProt,Gene,PTM,t1,t2\n{A},GENEA,pS10,2,4\n", value_type="linear_fc", baseline_time=0.0,
           column_mapping={"t1": 1.0, "t2": 2.0})
    rows = client.get("/api/v1/visualize", params={"key": ECO}).json()
    assert {r["time_value"]: r["log2fc"] for r in rows} == {1.0: 1.0, 2.0: 2.0}
    assert study(client)["baseline_time"] == 0.0


def test_log2_ratios_keep_every_time_and_have_no_baseline(ingest, client):
    ingest(HEAD + f"{A},GENEA,pS10,0.5,1,2\n", value_type="log2_ratio")
    rows = records(client)
    assert {r["time"]: r["value"] for r in rows} == {0.0: 0.5, 1.0: 1.0, 2.0: 2.0}
    assert {(r["value_type"], r["baseline_time"]) for r in rows} == {("log2_ratio", None)}


@pytest.mark.parametrize("extra, drop", [
    ({"value_type": "percent"}, ()),
    ({"value_type": "linear_fc"}, ()),                     # a fold change needs a declared baseline_time
    ({"surprise": 1}, ()),
])
def test_unknown_or_incomplete_declarations_store_nothing(ingest, client, capsys, extra, drop):
    ingest(HEAD + f"{A},GENEA,pS10,10,20,40\n", drop=drop, **extra)
    assert client.get("/api/v1/studies").json() == []
    assert "Nothing stored" in capsys.readouterr().out


def test_an_unknown_data_column_stores_nothing(ingest, client, capsys):
    ingest(f"UniProt,Gene,PTM,t0,t1,t2,extra\n{A},GENEA,pS10,10,20,40,1\n")
    assert client.get("/api/v1/studies").json() == []
    assert "extra" in capsys.readouterr().out


# ---------------------------------------------------------------- replicates
REPLICATES = {"column_mapping": {"a0": 0.0, "b0": 0.0, "a1": 1.0, "b1": 1.0},
              "replicate_mapping": {"a0": "r1", "b0": "r2", "a1": "r1", "b1": "r2"}}
REPLICATE_DATA = f"UniProt,Gene,PTM,a0,b0,a1,b1\n{A},GENEA,pS10,10,40,20,160\n"


def test_replicates_are_served_each_on_its_own_baseline(ingest, client):
    ingest(REPLICATE_DATA, **REPLICATES)
    rows = {(r["replicate"], r["time"]): (round(r["value"], 12), r["baseline_method"]) for r in records(client)}
    assert rows == {("r1", 0.0): (0.0, "paired"), ("r2", 0.0): (0.0, "paired"),
                    ("r1", 1.0): (1.0, "paired"), ("r2", 1.0): (2.0, "paired")}
    assert study(client)["replicates_kept"] is True


def test_unpaired_replicates_use_the_median_baseline_and_say_so(ingest, client):
    ingest(REPLICATE_DATA, column_mapping=REPLICATES["column_mapping"])
    rows = records(client)
    at1 = sorted(round(r["value"], 6) for r in rows if r["time"] == 1.0)
    base = math.log2(25)  # median of 10 and 40
    assert at1 == sorted(round(math.log2(v) - base, 6) for v in (20, 160))
    assert {r["baseline_method"] for r in rows} == {"median"}


def test_visualize_stays_one_median_value_per_site_and_time(ingest, client):
    ingest(REPLICATE_DATA, **REPLICATES)
    rows = client.get("/api/v1/visualize", params={"key": ECO}).json()
    assert [(r["time_value"], r["replicate"]) for r in rows] == [(1.0, None)]
    assert math.isclose(rows[0]["log2fc"], math.log2(90 / 25))


# ---------------------------------------------------------------- layers
LAYERS = ("UniProt,Gene,PTM,Entity,t0,t1,t2\n" f"{A},GENEA,pS10,ptm_site,10,20,40\n" f"{A},GENEA,,protein,5,10,10\n"
          f"{A},GENEA,,transcript,8,8,32\n")


def test_protein_and_transcript_series_are_stored_with_their_entity_kind(ingest, client):
    ingest(LAYERS)
    rows = records(client, entity="all")
    assert {(r["entity_kind"], r["site_id"], r["residue"], r["ptm"]) for r in rows} == {
        ("ptm_site", f"{A}-S-10-phospho", "S", "phospho"), ("protein", A, None, None), ("transcript", A, None, None)}
    assert {r["entity_kind"] for r in records(client)} == {"ptm_site"}
    assert {r["entity_kind"] for r in records(client, entity="transcript")} == {"transcript"}
    assert study(client)["layers"] == ["protein", "ptm_site", "transcript"]
    visual = client.get("/api/v1/visualize", params={"key": ECO}).json()
    assert {r["entity_kind"] for r in visual} == {"ptm_site"}


@pytest.mark.parametrize("data", [
    LAYERS.replace("protein,5", "lipid,5"),
    LAYERS.replace("GENEA,,protein", "GENEA,pS10,protein"),
    LAYERS.replace("pS10,ptm_site", ",ptm_site"),
])
def test_a_bad_entity_row_stores_nothing(ingest, client, data):
    ingest(data)
    assert client.get("/api/v1/studies").json() == []


# ---------------------------------------------------------------- imputation
def test_imputed_values_are_never_served_as_measured(ingest, client):
    ingest(HEAD + f"{A},GENEA,pS10,10,,40\n")
    assert [r["time"] for r in records(client) if not r["is_imputed"]] == [0.0, 2.0]
    assert all(not r["is_imputed"] for r in records(client))
    with_imputed = records(client, include_imputed=True)
    assert [(r["time"], r["is_imputed"], r["replicate"]) for r in with_imputed if r["is_imputed"]] == [(1.0, True, None)]
    assert study(client)["imputed_values"] == 1
    header, line = client.get("/api/v1/export", params={"key": ECO}).text.splitlines()
    name, at1, at2 = line.split(",")
    assert (header, name, at1, float(at2)) == ("protein_ptm,1.0,2.0", "GENEA_S10", "", pytest.approx(2.0))


# ---------------------------------------------------------------- ptmcurve export
def number(cell):
    return "" if cell == "" else round(float(cell), 12)


def export(client, **params):
    table = client.get("/api/v1/export/ptmcurve", params={"key": ECO, **params})
    meta = client.get("/api/v1/export/ptmcurve/metadata", params={"key": ECO, **params})
    assert table.status_code == meta.status_code == 200, (table.text, meta.text)
    return list(csv.DictReader(io.StringIO(table.text))), meta.json()


def test_long_table_has_every_series_and_leaves_gaps_empty(ingest, client):
    ingest(HEAD + f"{A},GENEA,pS10,10,,40\n" + "SYN001,GENEB,pT5,10,20,40\n")
    rows, meta = export(client)
    unmapped = "unmapped:SYN001:GENEB:Phosphorylation:T5"
    assert list(rows[0]) == ["site_id", "condition", "replicate", "time", "value", "sigma"]
    got = {(r["site_id"], r["time"]): (number(r["value"]), r["sigma"]) for r in rows}
    assert got == {(f"{A}-S-10-phospho", "1.0"): ("", ""), (f"{A}-S-10-phospho", "2.0"): (2.0, ""),
                   (unmapped, "1.0"): (1.0, ""), (unmapped, "2.0"): (2.0, "")}
    assert {(r["condition"], r["replicate"]) for r in rows} == {("default", "1")}
    assert meta["ptmcurve"] == {"value_type": "log2-fc", "time_unit": "h"}
    assert (meta["license"], meta["redistribute"], meta["doi"], meta["units_of_input"]) == (
        "CC-BY-4.0", True, "10.0000/invented", "invented units")
    assert meta["counts"]["imputed_left_out"] == 1
    assert [u["site_id"] for u in meta["unmapped"]] == [unmapped]


def test_absolute_log2_intensity_has_the_baseline_and_sigma(ingest, client):
    data = f"UniProt,Gene,PTM,t0,t1,t2,e0,e1,e2,n0,n1,n2\n{A},GENEA,pS10,16,32,64,1.6,3.2,6.4,4,4,4\n"
    ingest(data, error_type="SD", error_mapping={"t0": "e0", "t1": "e1", "t2": "e2"},
           n_mapping={"t0": "n0", "t1": "n1", "t2": "n2"})
    rows, meta = export(client, value_type="log2_intensity")
    assert [(r["time"], float(r["value"])) for r in rows] == [("0.0", 4.0), ("1.0", 5.0), ("2.0", 6.0)]
    # delta method: (SD / sqrt(n)) / (value * ln 2), 0.8 / (16 ln 2) at every time here
    assert [float(r["sigma"]) for r in rows] == pytest.approx([0.8 / (16 * math.log(2))] * 3)
    fold, _ = export(client)
    assert [float(r["sigma"]) for r in fold] == pytest.approx([math.sqrt(2) * 0.8 / (16 * math.log(2))] * 2)


def test_sd_without_n_gives_no_sigma_and_says_why(ingest, client):
    data = f"UniProt,Gene,PTM,t0,t1,t2,e1\n{A},GENEA,pS10,16,32,64,3\n"
    ingest(data, error_type="SD", error_mapping={"t1": "e1"})
    rows, meta = export(client)
    assert [r["sigma"] for r in rows] == ["", ""]
    assert any("SD without n" in reason for reason in meta["sigma_left_empty"])


def test_days_are_written_as_hours_and_declared(ingest, client):
    ingest(HEAD + f"{A},GENEA,pS10,10,20,40\n", time_unit="days")
    rows, meta = export(client)
    assert [r["time"] for r in rows] == ["24.0", "48.0"]
    assert meta["ptmcurve"]["time_unit"] == "h" and "days" in meta["time_conversion"]


def test_export_refuses_what_it_cannot_provide(ingest, client):
    ingest(HEAD + f"{A},GENEA,pS10,0,1,2\n", value_type="log2_fc", baseline_time=0.0)
    response = client.get("/api/v1/export/ptmcurve", params={"key": ECO, "value_type": "log2_intensity"})
    assert response.status_code == 422


def test_export_is_gated_in_public_mode(ingest, client, monkeypatch):
    ingest(HEAD + f"{A},GENEA,pS10,10,20,40\n", redistribute=False)
    monkeypatch.setenv("CHRONOSPTM_MODE", "public")
    for path in ("records", "export/ptmcurve", "export/ptmcurve/metadata"):
        assert client.get(f"/api/v1/{path}", params={"key": ECO}).status_code == 403


def test_the_command_writes_the_table_and_its_metadata(ingest, client, tmp_path):
    from data_pipeline.export_ptmcurve import main

    ingest(HEAD + f"{A},GENEA,pS10,10,20,40\n")
    out = tmp_path / "out"
    main(["--key", ECO, "--out", str(out)])
    assert (out / f"{ECO}.ptm_site.csv").read_text().startswith("site_id,condition,replicate,time,value,sigma")
    meta = json.loads((out / f"{ECO}.ptm_site.metadata.json").read_text())
    assert meta["study_key"] == ECO and meta["table_sha256"]


@pytest.mark.skipif(not os.environ.get("PTMCURVE_BIN"), reason="PTMCURVE_BIN is not set")
def test_ptmcurve_reads_the_table(ingest, client, tmp_path):
    """ptmcurve's own reader and smoother take the exported table, with a gap and a replicate."""
    ingest(f"UniProt,Gene,PTM,a0,b0,a1,b1,a2,b2\n{A},GENEA,pS10,10,11,20,22,40,\n",
           column_mapping={"a0": 0.0, "b0": 0.0, "a1": 1.0, "b1": 1.0, "a2": 2.0, "b2": 2.0},
           replicate_mapping={"a0": "r1", "b0": "r2", "a1": "r1", "b1": "r2", "a2": "r1", "b2": "r2"})
    rows, meta = export(client, value_type="log2_intensity")
    table = tmp_path / "long.csv"
    table.write_text(client.get("/api/v1/export/ptmcurve", params={"key": ECO, "value_type": "log2_intensity"}).text)
    args = [shutil.which(os.environ["PTMCURVE_BIN"]) or os.environ["PTMCURVE_BIN"], "smooth", "--input", str(table),
            "--value-type", meta["ptmcurve"]["value_type"], "--time-unit", meta["ptmcurve"]["time_unit"],
            "--out", str(tmp_path / "bundle")]
    result = subprocess.run(args, capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
    observations = list(csv.DictReader(open(tmp_path / "bundle" / "observations.csv")))
    assert {r["site_id"] for r in observations} == {f"{A}-S-10-phospho"}
    assert len(observations) == 6
    bundle = json.loads((tmp_path / "bundle" / "metadata.json").read_text())
    assert (bundle["dataset"]["value_type"], bundle["dataset"]["time_unit"]) == ("log2_intensity", "min")


def test_stored_ids_can_be_resolved_again_with_a_mapping_table(ingest, client, tmp_path, capsys):
    from data_pipeline.resolve_ids import main

    ingest(HEAD + f"{A},GENEA,pS10,10,20,40\n{B},GENEB,pS10,10,20,40\n{A},GENEC,Palmitoyl C12,10,20,40\n")
    table = tmp_path / "mapping.tsv"
    table.write_text("uniprot\tentry_name\tgene\tsynonyms\tsequence\n"
                     f"{A}\tGENEA_TEST\tGENEA\t\tMAAAAAAAASAC\n{B}\tGENEB_TEST\tGENEB\t\tMAAAAAAAAT\n")
    main(["--mapping", str(table)])
    assert "1 changed to unmapped" in capsys.readouterr().out
    got = {r["gene"]: (r["site_id"], r["id_note"]) for r in records(client)}
    assert got["GENEA"] == (f"{A}-S-10-phospho", None)
    assert got["GENEB"] == (None, None)
    assert f"{A}-C-12-palmitoyl" in {r["site_id"] for r in records(client)}


def test_ids_come_from_ptmweave_map_for_the_whole_file_and_nothing_is_downloaded(ingest, client, monkeypatch, tmp_path):
    import requests

    from data_pipeline import ids

    def no_network(*args, **kwargs):
        raise AssertionError("ingest must not download anything")

    calls = []
    real = ids.map_entities
    monkeypatch.setattr(ids, "map_entities", lambda table, **kw: calls.append(len(table)) or real(table, **kw))
    monkeypatch.setattr(requests, "get", no_network)
    monkeypatch.setattr(requests.Session, "request", no_network)
    monkeypatch.delenv("PTMWEAVE_MAPPING")
    monkeypatch.setenv("PTMWEAVE_CACHE", str(tmp_path / "empty-cache"))
    ingest(HEAD + f"{A},GENEA,pS10,10,20,40\n{B},GENEB,pT5,10,20,40\n,GENEC,pS1,10,20,40\n")
    assert calls and set(calls) == {3}, "the whole file goes to ptmweave map, not one row at a time"
    got = {r["gene"]: (r["site_id"], r["unmapped_reason"]) for r in records(client)}
    assert got["GENEA"][0] is None and "only the syntax was checked" in got["GENEA"][1]
    assert got["GENEC"][0] is None and "no mapping table" in got["GENEC"][1]


def test_an_ambiguous_gene_is_unmapped_as_ptmweave_says(ingest, client, monkeypatch, tmp_path):
    table = tmp_path / "mapping.tsv"
    table.write_text(f"uniprot\tentry_name\tgene\tsynonyms\tsequence\n{A}\tX_TEST\tGENEA\t\t\n{B}\tY_TEST\tGENEA\t\t\n")
    monkeypatch.setenv("PTMWEAVE_MAPPING", str(table))
    ingest(HEAD + ",GENEA,pS10,10,20,40\n")
    [reason] = {r["unmapped_reason"] for r in records(client)}
    assert reason.startswith("ambiguous gene symbol")


def test_a_cached_uniprot_table_is_used(ingest, client, monkeypatch, tmp_path):
    """What ``ptmweave fetch uniprot`` left in the cache is read without asking the network."""
    import gzip

    from ptmweave.cache import Cache
    from ptmweave.connectors import uniprot

    monkeypatch.delenv("PTMWEAVE_MAPPING")
    monkeypatch.setenv("PTMWEAVE_CACHE", str(tmp_path / "cache"))
    cache = Cache()
    file = cache.folder("uniprot") / uniprot.FILE
    file.parent.mkdir(parents=True, exist_ok=True)
    with gzip.open(file, "wt") as handle:
        handle.write("Entry\tEntry Name\tGene Names (primary)\tGene Names (synonym)\tSequence\n"
                     f"{A}\tGENEA_TEST\tGENEA\t\tMAAAAAAAAT\n")
    cache.add("uniprot", uniprot.FILE, url="invented", licence="invented")
    ingest(HEAD + f"{A},GENEA,pS10,10,20,40\n")
    [reason] = {r["unmapped_reason"] for r in records(client)}
    assert "does not match the canonical sequence" in reason


# ---------------------------------------------------------------- unresolved is not canonical
MIXED = ("UniProt,Gene,PTM,Entity,t0,t1,t2\n" f"{A},GENEA,pS10,ptm_site,10,20,40\n"
         f"{A},GENEA,Palmitoyl C12,ptm_site,10,20,40\n" f"{A},GENEA,,protein,5,10,10\n")


def test_rows_that_only_passed_syntax_checks_are_never_served_as_canonical_ids(ingest, client, monkeypatch, capsys):
    monkeypatch.delenv("PTMWEAVE_MAPPING")
    ingest(MIXED)
    assert "3 rows without a canonical id" in capsys.readouterr().out
    rows = records(client, entity="all")
    assert {r["gene"] for r in rows} == {"GENEA"} and len({(r["entity_kind"], r["residue"]) for r in rows}) == 3
    assert {(r["site_id"], r["id_status"]) for r in rows} == {(None, "unresolved")}
    assert all("no mapping table" in r["unmapped_reason"] for r in rows)
    assert {(r["residue"], r["position"], r["ptm"]) for r in rows} == {
        ("S", 10, "phospho"), ("C", 12, "palmitoyl"), (None, None, None)}        # readable columns stay
    for entity in ("ptm_site", "protein"):
        visual = client.get("/api/v1/visualize", params={"key": ECO, "entity": entity}).json()
        assert visual and {(r["site_id"], r["id_status"]) for r in visual} == {(None, "unresolved")}
        table, meta = export(client, entity=entity)
        assert all(r["site_id"].startswith("unmapped:") for r in table)
        assert {u["status"] for u in meta["unmapped"]} == {"unresolved"}
    found = client.get("/api/v1/search", params={"category": "gene", "q": "GENEA"}).json()
    assert {(f["site_id"], f["id_status"]) for f in found} == {(None, "unresolved")}


def test_a_table_without_sequences_confirms_the_protein_but_not_the_site(ingest, client, monkeypatch, tmp_path):
    table = tmp_path / "no-sequence.tsv"
    table.write_text(f"uniprot\tentry_name\tgene\tsynonyms\tsequence\n{A}\tGENEA_TEST\tGENEA\t\t\n")
    monkeypatch.setenv("PTMWEAVE_MAPPING", str(table))
    ingest(HEAD + f"{A},GENEA,pS10,10,20,40\n")
    [row] = {(r["site_id"], r["id_status"], r["unmapped_reason"]) for r in records(client)}
    assert row[:2] == (None, "unresolved") and "residue not checked" in row[2]

    ingest("UniProt,Gene,PTM,Entity,t0,t1,t2\n" f"{A},GENEA,,protein,5,10,10\n", key=PROTEIN_ONLY)
    [protein] = client.get("/api/v1/records", params={"key": PROTEIN_ONLY, "entity": "protein"}).json()[:1]
    assert (protein["site_id"], protein["id_status"]) == (A, "ok")


def test_resolving_with_a_table_turns_unresolved_rows_into_ids(ingest, client, monkeypatch, tmp_path, capsys):
    from data_pipeline.resolve_ids import main

    monkeypatch.delenv("PTMWEAVE_MAPPING")
    ingest(MIXED + f"{A},GENEA,pS11,ptm_site,10,20,40\n")
    table = tmp_path / "table.tsv"
    table.write_text(TABLE)
    capsys.readouterr()
    main(["--mapping", str(table)])
    assert "ok 3, residue_mismatch 1" in capsys.readouterr().out
    got = {(r["site_id"], r["id_status"]) for r in records(client, entity="all")}
    assert got == {(f"{A}-S-10-phospho", "ok"), (f"{A}-C-12-palmitoyl", "ok"), (A, "ok"), (None, "residue_mismatch")}


# ---------------------------------------------------------------- API 1.3: ptmweave 0.3.0, versions, replicates
def targets(*fields):
    from backend.database import SessionLocal
    from backend.models import PTMTarget

    with SessionLocal() as s:
        return [tuple(getattr(t, f) for f in fields) for t in s.query(PTMTarget).order_by(PTMTarget.id)]


def test_a_site_on_a_numbered_isoform_has_no_id_but_its_protein_does(ingest, client):
    ingest("UniProt,Gene,PTM,Entity,t0,t1,t2\n" f"{A}-1,GENEA,pS10,ptm_site,10,20,40\n"
           f"{A}-2,GENEA,pS10,ptm_site,10,20,40\n" f"{A}-1,GENEA,,protein,10,20,40\n")
    rows = records(client, entity="all")
    # phoskintime-models maps again from these: an unmapped row must keep the accession exactly as given
    sites = {(r["uniprot_id"], r["accession"], r["protein"], r["site_id"], r["id_status"])
             for r in rows if r["entity_kind"] == "ptm_site"}
    assert sites == {(x, x, x, None, "isoform") for x in (f"{A}-1", f"{A}-2")}
    assert all("isoform" in r["unmapped_reason"] for r in rows if r["entity_kind"] == "ptm_site")
    # the served accession of a mapped row is its id's: PhosKinTime's protein ids carry no isoform suffix
    assert {(r["uniprot_id"], r["site_id"], r["accession"], r["protein"]) for r in rows
            if r["entity_kind"] == "protein"} == {(f"{A}-1", A, A, A)}


def test_the_ptmweave_version_that_mapped_an_id_is_stored_and_served(ingest, client):
    from importlib.metadata import version

    ingest(HEAD + f"{A},GENEA,pS10,10,20,40\nSYN001,GENEX,pS10,10,20,40\n")
    assert {v for (v,) in targets("ptmweave_version")} == {version("ptmweave")}
    assert {r["ptmweave_version"] for r in records(client)} == {version("ptmweave")}
    _, meta = export(client)
    assert meta["ids"]["ptmweave_versions"] == {version("ptmweave"): 2}
    assert meta["ids"]["by_status"] == {"ok": 1, "unknown": 1}


def test_map_output_is_joined_on_the_key_not_on_row_order(ingest, client, monkeypatch):
    from data_pipeline import ids

    real, keys = ids.map_entities, []

    def shuffled(table, **kwargs):
        keys.append(kwargs.get("key"))
        return real(table, **kwargs).iloc[::-1].reset_index(drop=True)

    monkeypatch.setattr(ids, "map_entities", shuffled)
    ingest(HEAD + f"{A},GENEA,pS10,10,20,40\n{B},GENEB,pT5,10,20,40\n{A},GENEA,acK20,10,20,40\n")
    assert all(keys) and {(r["gene"], r["residue"], r["site_id"]) for r in records(client)} == {
        ("GENEA", "S", f"{A}-S-10-phospho"), ("GENEB", "T", f"{B}-T-5-phospho"), ("GENEA", "K", f"{A}-K-20-acetyl")}


def test_a_status_the_contract_does_not_know_stores_nothing(ingest, client, monkeypatch, capsys):
    from data_pipeline import ids

    real = ids.map_entities
    monkeypatch.setattr(ids, "map_entities", lambda table, **kw: real(table, **kw).assign(status="mapped_from_isoform"))
    ingest(HEAD + f"{A},GENEA,pS10,10,20,40\n")
    assert client.get("/api/v1/studies").json() == []
    assert "mapped_from_isoform" in capsys.readouterr().out


def test_ids_mapped_by_an_older_ptmweave_are_remapped(ingest, client, tmp_path, capsys):
    """What 0.2.x stored for an ACC-1 site: an id and `ok`, with no version."""
    from importlib.metadata import version

    from backend.database import SessionLocal
    from backend.models import PTMTarget
    from data_pipeline.resolve_ids import main

    ingest(HEAD + f"{A}-1,GENEA,pS10,10,20,40\n{B},GENEB,pS10,10,20,40\n")
    with SessionLocal() as s:
        for t in s.query(PTMTarget):
            t.canonical_id = t.uniprot_id.split("-")[0] + "-S-10-phospho"
            t.id_status, t.id_reason, t.ptmweave_version = "ok", None, None
        s.commit()
    capsys.readouterr()
    main([])
    out = capsys.readouterr().out
    assert "before: ok 2" in out and "after:  ok 1, isoform 1" in out
    assert "sites on ACC-1 that lost their id: 1" in out
    assert targets("canonical_id", "id_status", "ptmweave_version") == [
        (None, "isoform", version("ptmweave")), (f"{B}-S-10-phospho", "ok", version("ptmweave"))]


def test_resolving_without_a_table_is_refused_and_changes_nothing(ingest, client, monkeypatch):
    from data_pipeline.resolve_ids import main

    ingest(HEAD + f"{A},GENEA,pS10,10,20,40\n")
    monkeypatch.delenv("PTMWEAVE_MAPPING")
    before = targets("canonical_id", "id_status")
    with pytest.raises(SystemExit, match="mapping table"):
        main([])
    assert targets("canonical_id", "id_status") == before == [(f"{A}-S-10-phospho", "ok")]


def test_a_refusal_found_with_a_table_is_kept_when_a_later_ingest_has_none(ingest, client, monkeypatch):
    ingest(HEAD + f"{B},GENEB,pS11,10,20,40\n")
    monkeypatch.delenv("PTMWEAVE_MAPPING")
    ingest(HEAD + f"{B},GENEB,pS11,10,20,40\n", key=SECOND)
    assert targets("id_status") == [("residue_mismatch",)]


def test_studies_say_which_api_stored_them(ingest, client):
    ingest(HEAD + f"{A},GENEA,pS10,10,20,40\n")
    version_now = client.get("/health").json()["api_version"]
    assert version_now == "1.3" and study(client)["stored_by_api"] == version_now
    assert export(client)[1]["stored_by_api"] == version_now


def test_visualize_declares_that_it_is_a_median(ingest, client):
    ingest(REPLICATE_DATA, **REPLICATES)
    [row] = client.get("/api/v1/visualize", params={"key": ECO}).json()
    assert (row["aggregate"], row["n_replicates"]) == ("median", 2)
    ingest(HEAD + f"{A},GENEA,pS10,10,20,40\n", key=SINGLE)
    single = client.get("/api/v1/visualize", params={"study_id": 2}).json()
    assert {(r["aggregate"], r["n_replicates"]) for r in single} == {(None, 1)}


def test_the_wide_export_gives_each_replicate_its_own_row(ingest, client):
    ingest(REPLICATE_DATA, **REPLICATES)
    header, *lines = client.get("/api/v1/export", params={"key": ECO}).text.splitlines()
    assert header == "protein_ptm,replicate,1.0"
    assert [(n, r, round(float(v), 9)) for n, r, v in (x.split(",") for x in lines)] == [
        ("GENEA_S10", "r1", 1.0), ("GENEA_S10", "r2", 2.0)]


def test_two_entities_with_one_id_are_refused_not_merged(ingest, client):
    ingest("UniProt,Gene,PTM,Entity,t0,t1,t2\n" f"{A},GENEA,,protein,10,20,40\n" f"{A}-1,GENEA,,protein,10,30,50\n")
    response = client.get("/api/v1/export/ptmcurve", params={"key": ECO, "entity": "protein"})
    assert response.status_code == 422 and A in response.json()["detail"]
    assert len(records(client, entity="protein")) == 6          # the records themselves are all served


@pytest.mark.skipif(not os.environ.get("PTMCURVE_BIN"), reason="PTMCURVE_BIN is not set")
@pytest.mark.parametrize("entity, data", [
    ("ptm_site", f"{A},GENEA,pS10,{{k}},10,11,20,23,40,\n{B},GENEB,pT5,{{k}},10,12,9,7,5,6\n"
                 f"{A}-1,GENEA,pS10,{{k}},10,11,21,22,35,39\n"),
    ("protein", f"{A},GENEA,,{{k}},10,11,20,23,40,\n{B},GENEB,,{{k}},10,12,9,7,5,6\n"),
    ("transcript", f"{A},GENEA,,{{k}},10,11,20,23,40,\n{B},GENEB,,{{k}},10,12,9,7,5,6\n")])
def test_the_whole_chain_through_ptmcurve_and_ptmweave_map(ingest, client, tmp_path, entity, data):
    """export -> ptmcurve entities -> ptmweave map --key site_id -> ptmcurve smooth --id-map -> bundle."""
    from ptmweave.cli import main as ptmweave

    ingest("UniProt,Gene,PTM,Entity,a0,b0,a1,b1,a2,b2\n" + data.format(k=entity),
           column_mapping={"a0": 0.0, "b0": 0.0, "a1": 1.0, "b1": 1.0, "a2": 2.0, "b2": 2.0},
           replicate_mapping={"a0": "r1", "b0": "r2", "a1": "r1", "b1": "r2", "a2": "r1", "b2": "r2"})
    rows, meta = export(client, entity=entity)
    table = tmp_path / "long.csv"
    table.write_text(client.get("/api/v1/export/ptmcurve", params={"key": ECO, "entity": entity}).text)
    tool = os.environ["PTMCURVE_BIN"]
    subprocess.run([tool, "entities", "--input", str(table), "--entity-kind", entity, "--out",
                    str(tmp_path / "entities.csv")], check=True, capture_output=True)
    assert not ptmweave(["map", str(tmp_path / "entities.csv"), "-o", str(tmp_path / "ids.csv"), "--key", "site_id",
                         "--mapping", os.environ["PTMWEAVE_MAPPING"], "--offline"])
    done = subprocess.run([tool, "smooth", "--input", str(table), "--entity-kind", entity, "--id-map",
                           str(tmp_path / "ids.csv"), "--value-type", meta["ptmcurve"]["value_type"], "--time-unit",
                           meta["ptmcurve"]["time_unit"], "--out", str(tmp_path / "bundle")], capture_output=True, text=True)
    assert done.returncode == 0, done.stderr
    bundle = json.loads((tmp_path / "bundle" / "metadata.json").read_text())
    assert (bundle["format_version"], bundle["entity_kind"]) == (3, entity)
    assert (bundle["dataset"]["value_type"], bundle["dataset"]["time_unit"]) == ("log2_fc", "min")
    seen = list(csv.DictReader(open(tmp_path / "bundle" / "observations.csv")))
    assert len(seen) == len(rows)
    key = "ptm_id" if entity == "ptm_site" else "protein"
    want = {r["site_id"]: "" if r["site_id"].startswith("unmapped:") else r["site_id"] for r in rows}
    assert {r["site_id"]: r[key] for r in seen} == want
    # same values, in minutes; the gap stays a gap
    def values(table, factor):
        return {(r["site_id"], r["condition"], r["replicate"], round(float(r["time"]) * factor, 6)): number(r["value"])
                for r in table}
    assert values(seen, 1) == values(rows, 60)
    assert sum(r["value"] == "" for r in seen) == 1
