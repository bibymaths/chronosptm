"""Ingest options of API 1.1: time unit, imputation, reported row losses, errors, conditions and modification types.
All values are invented."""
import json

import pytest

BASE = {"study_name": "Synthetic2026: invented", "disease_doid": "Unknown", "condition": "invented",
        "column_mapping": {"t0": 0.0, "t1": 1.0, "t2": 2.0, "t3": 3.0}}


@pytest.fixture
def ingest(tmp_path, monkeypatch):
    from backend.database import Base, engine
    from data_pipeline import ingest as module

    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    monkeypatch.setenv("CHRONOSPTM_ASSETS", str(tmp_path))

    def run(data, capsys=None, **meta):
        folder = tmp_path / "Synthetic2026"
        folder.mkdir(exist_ok=True)
        (folder / "metadata.json").write_text(json.dumps(BASE | meta))
        (folder / "data.csv").write_text(data)
        module.process_all_folders()
    return run


def rows():
    from backend.database import SessionLocal
    from backend.models import Condition, Observation, PTMTarget, Study, Timepoint
    with SessionLocal() as s:
        q = (s.query(PTMTarget.gene_name, Timepoint.time_value, Timepoint.time_unit, Observation.log2fc,
                     Observation.is_imputed, Observation.error, Observation.error_type, Observation.n,
                     Condition.condition_id)
             .join(Observation, Observation.ptm_target_id == PTMTarget.id)
             .join(Timepoint, Observation.timepoint_id == Timepoint.id)
             .outerjoin(Condition, Observation.condition_ref == Condition.id))
        return sorted(tuple(round(v, 12) if isinstance(v, float) else v for v in r) for r in q), [(st.baseline_time, st.time_unit, st.impute, st.redistribute)
                                             for st in s.query(Study)]


HEADER = "UniProt,Gene,PTM,t0,t1,t2,t3\n"


def test_defaults_are_as_before_and_now_stored(ingest):
    ingest(HEADER + "SYN001,GENEA,pS10,10,20,,80\n")
    obs, [study] = rows()
    assert [(g, t, u, v, i) for g, t, u, v, i, *_ in obs] == [
        ("GENEA", 1.0, "hours", 1.0, False), ("GENEA", 2.0, "hours", 2.0, True), ("GENEA", 3.0, "hours", 3.0, False)]
    assert study == (0.0, "hours", True, None)


def test_imputation_can_be_turned_off(ingest):
    ingest(HEADER + "SYN001,GENEA,pS10,10,20,,80\nSYN002,GENEB,pS11,10,,,40\n", impute=False)
    obs, [study] = rows()
    assert [(g, t, v, i) for g, t, _, v, i, *_ in obs] == [
        ("GENEA", 1.0, 1.0, False), ("GENEA", 3.0, 3.0, False), ("GENEB", 3.0, 2.0, False)]
    assert study[2] is False


@pytest.mark.parametrize("unit", ["seconds", "minutes", "hours", "days"])
def test_time_unit_comes_from_the_metadata(ingest, unit):
    ingest(HEADER + "SYN001,GENEA,pS10,10,20,40,80\n", time_unit=unit)
    obs, [study] = rows()
    assert {u for _, _, u, *_ in obs} == {unit} and study[1] == unit


def test_unknown_time_unit_stores_nothing(ingest, capsys):
    ingest(HEADER + "SYN001,GENEA,pS10,10,20,40,80\n", time_unit="fortnights")
    assert rows() == ([], [])
    assert "time_unit" in capsys.readouterr().out


def test_baseline_time_must_be_the_earliest_time(ingest, capsys):
    ingest(HEADER + "SYN001,GENEA,pS10,10,20,40,80\n", baseline_time=1.0)
    assert rows() == ([], [])
    assert "baseline_time" in capsys.readouterr().out


def test_dropped_rows_are_reported_with_the_reason(ingest, capsys):
    ingest(HEADER + "SYN001,GENEA,pS10,10,20,40,80\nSYN002,GENEB,pS11,0,20,40,80\nSYN003,GENEC,pS12,,20,40,80\n"
           "SYN004,GENED,pS13,10,,40,80\n")
    out = capsys.readouterr().out
    assert "4 rows read, 2 stored, 2 dropped" in out
    assert "GENEB pS11: baseline value missing, zero or negative" in out
    assert "GENEC pS12: baseline value missing, zero or negative" in out
    assert "imputed" in out
    obs, _ = rows()
    assert {g for g, *_ in obs} == {"GENEA", "GENED"}


def test_rows_with_too_many_gaps_are_reported(ingest, capsys):
    ingest(HEADER + "SYN001,GENEA,pS10,10,,,\n")
    assert "GENEA pS10: no value after the baseline" in capsys.readouterr().out


def test_errors_and_n_are_stored_per_value(ingest):
    data = "UniProt,Gene,PTM,t0,t1,t2,t3,e0,e1,e2,e3,n1\nSYN001,GENEA,pS10,10,20,40,80,1,2,3,4,5\n"
    ingest(data, error_type="SEM", error_mapping={"t0": "e0", "t1": "e1", "t2": "e2", "t3": "e3"},
           n_mapping={"t1": "n1"})
    obs, _ = rows()
    assert [(t, e, et, n) for _, t, _, _, _, e, et, n, _ in obs] == [
        (1.0, 2.0, "SEM", 5), (2.0, 3.0, "SEM", None), (3.0, 4.0, "SEM", None)]


@pytest.mark.parametrize("meta", [
    {"error_type": "CI", "error_mapping": {"t1": "e1"}},
    {"error_mapping": {"t1": "e1"}},                      # error_type is required with errors
    {"error_type": "SD", "error_mapping": {"nope": "e1"}},
])
def test_unclear_errors_store_nothing(ingest, meta):
    ingest("UniProt,Gene,PTM,t0,t1,t2,t3,e1\nSYN001,GENEA,pS10,10,20,40,80,2\n", **meta)
    assert rows() == ([], [])


def test_errors_need_one_column_per_time(ingest):
    meta = BASE["column_mapping"] | {"t1b": 1.0}
    ingest("UniProt,Gene,PTM,t0,t1,t1b,t2,t3,e1\nSYN001,GENEA,pS10,10,20,20,40,80,2\n", column_mapping=meta,
           error_type="SD", error_mapping={"t1": "e1"})
    assert rows() == ([], [])


CONDITIONS = [{"condition_id": "control"},
              {"condition_id": "treated", "stimulus": "invented", "perturbation": "inhibit:GENEX@0.5", "dose": 0.5}]


def test_conditions_keep_their_own_series_and_baselines(ingest):
    data = "UniProt,Gene,PTM,Condition,t0,t1,t2,t3\nSYN001,GENEA,pS10,control,10,20,40,80\n" \
           "SYN001,GENEA,pS10,treated,5,5,5,40\n"
    ingest(data, conditions=CONDITIONS)
    obs, _ = rows()
    assert sorted((c, t, v) for _, t, _, v, _, _, _, _, c in obs) == [
        ("control", 1.0, 1.0), ("control", 2.0, 2.0), ("control", 3.0, 3.0),
        ("treated", 1.0, 0.0), ("treated", 2.0, 0.0), ("treated", 3.0, 3.0)]
    from backend.database import SessionLocal
    from backend.models import Condition
    with SessionLocal() as s:
        assert [(c.condition_id, c.perturbation, c.dose) for c in s.query(Condition).order_by(Condition.id)] == [
            ("control", None, None), ("treated", "inhibit:GENEX@0.5", 0.5)]


@pytest.mark.parametrize("data, meta", [
    ("UniProt,Gene,PTM,Condition,t0,t1,t2,t3\nSYN001,GENEA,pS10,other,10,20,40,80\n", {"conditions": CONDITIONS}),
    ("UniProt,Gene,PTM,t0,t1,t2,t3\nSYN001,GENEA,pS10,10,20,40,80\n", {"conditions": CONDITIONS}),
    ("UniProt,Gene,PTM,Condition,t0,t1,t2,t3\nSYN001,GENEA,pS10,control,10,20,40,80\n", {}),
    ("UniProt,Gene,PTM,Condition,t0,t1,t2,t3\nSYN001,GENEA,pS10,control,10,20,40,80\n"
     "SYN001,GENEA,pS10,control,1,2,4,8\n", {"conditions": CONDITIONS}),
    ("UniProt,Gene,PTM,t0,t1,t2,t3\nSYN001,GENEA,pS10,10,20,40,80\n",
     {"conditions": [{"condition_id": "a"}, {"condition_id": "a"}]}),
])
def test_inconsistent_conditions_store_nothing(ingest, data, meta):
    ingest(data, **meta)
    assert rows() == ([], [])
