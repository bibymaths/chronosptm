"""The engine model of a run (atlas/build/engine.py and atlas/web/scripts/compile-model.mjs), on the reference fixture
(invented.PKT_BUNDLE, written by PhosKinTime on its synthetic study). Needs Node.js and `npm ci` in atlas/web."""
from __future__ import annotations

import io
import json
import math
import shutil
import struct
import subprocess
import zipfile
from pathlib import Path

import pyarrow as pa
import pyarrow.parquet as pq
import pytest

import invented
from atlas.build import engine as E

ROOT = Path(__file__).resolve().parents[2]
BASE = "by_reference.pkt/"
FILES = ("lifted.xml", "model.wasm", "model.json", "knobs.json", "parity.json", "fitted-fluxes.f64", "fluxes.json")
#: the fixture's 21 reactions, in the order of its listOfReactions
REACTIONS = [f"rx_{kind}_{g}" for g in ("P10001",) for kind in ("transcription", "mrna_decay", "translation",
                                                                  "protein_decay")] + [
    f"rx_{kind}_P10001_{s}" for s in ("S_5", "T_9") for kind in ("phosphorylation", "dephosphorylation",
                                                                  "phospho_decay")] + [
    f"rx_{kind}_P10002" for kind in ("transcription", "mrna_decay", "translation", "protein_decay")] + [
    f"rx_{kind}_P10002_Y_3" for kind in ("phosphorylation", "dephosphorylation", "phospho_decay")] + [
    f"rx_{kind}_T10001" for kind in ("transcription", "mrna_decay", "translation", "protein_decay")]


def member(name: str, bundle: Path = invented.PKT_BUNDLE) -> bytes:
    with zipfile.ZipFile(bundle) as z:
        return z.read(BASE + name)


@pytest.fixture(scope="module")
def built(tmp_path_factory) -> Path:
    """The fixture run's engine/ folder, built the way the gather builds it."""
    dst = tmp_path_factory.mktemp("engine") / "engine"
    E.build(invented.PKT_BUNDLE, dst)
    return dst


def read(folder: Path, name: str) -> dict:
    return json.loads((folder / name).read_text())


def series(sim: dict, column: str) -> list[float]:
    i = sim["columns"].index(column)
    return [row[i] for row in sim["rows"]]


def sbml_parameters(xml: bytes) -> dict[str, str | None]:
    from lxml import etree

    root = etree.fromstring(xml)
    ns = {"s": root.nsmap[None]}
    return {p.get("id"): p.get("value") for p in root.iterfind("s:model/s:listOfParameters/s:parameter", ns)}


def test_lift_defaults_reproduce(built):
    assert sorted(p.name for p in built.iterdir()) == sorted(FILES)
    lifted = sbml_parameters((built / "lifted.xml").read_bytes())
    defaults = {"atlas_inh_K10001": 0.0, "atlas_ton_K10001": 0.0, "atlas_toff_K10001": 1e300,
                "atlas_pulse_toff_K10001": 1e300, "atlas_pulse_tau_K10001": 0.0,
                "atlas_w_K10001__P10001_S_5": 1.0, "atlas_w_K10001__P10001_T_9": 1.0,
                "atlas_w_K10001__P10002_Y_3": 1.0, "atlas_w_T10001__P10002": 1.0}
    assert {k: float(lifted[k]) for k in defaults} == defaults
    fitted = sbml_parameters(member("provenance/model/model.xml"))
    assert set(lifted) - set(fitted) == set(defaults)        # every other parameter is the fit's, unchanged
    assert all(lifted[k] == fitted[k] for k in fitted)
    import libsbml

    doc = libsbml.readSBMLFromString((built / "lifted.xml").read_text())
    assert doc.getNumErrors(libsbml.LIBSBML_SEV_ERROR) == 0 and doc.getNumErrors(libsbml.LIBSBML_SEV_FATAL) == 0
    p = read(built, "parity.json")
    # the run's own tolerances (config_resolved.yaml: raw_config.ode_abs_tol, ode_rel_tol), and the rule of the spec
    assert (p["atol"], p["rtol"], p["factor"]) == (1e-8, 1e-8, 100)
    assert p["reproduces"] is True and p["reason"] is None and p["n_failed"] == 0
    # 69 stored points: 3 sites and 3 proteins at 9 times, 2 mRNAs at 5, and the prescribed TF mRNA at 5
    assert p["n_compared"] == 69 and p["n_unmatched"] == 0
    assert isinstance(p["max_abs_diff"], float) and 0 <= p["max_abs_diff"] <= 100 * (1e-8 + 1e-8 * 2)
    assert {s["sbml_id"] for s in p["series"]} == {"X_P10001_S_5", "X_P10001_T_9", "X_P10002_Y_3", "Ptotal_P10001",
                                                   "Ptotal_P10002", "Ptotal_T10001", "R_P10001", "R_P10002",
                                                   "TFD_T10001"}


def stored_times() -> list[float]:
    return sorted({r["time"] for r in pq.read_table(io.BytesIO(member("tables/trajectories.parquet"))).to_pylist()})


def test_lift_knockout(built, tmp_path):
    times = sorted(set(stored_times()) | {t / 4 for t in range(1, 961)})
    knobs = read(built, "knobs.json")
    # the sites only K10001 phosphorylates (the brief: "a site that only K phosphorylates is 0 at every t > 0"; it
    # starts at its fitted X(0) > 0, so it decays from there instead: see docs/atlas/GAPS.md)
    kinases_of: dict[str, set[str]] = {}
    for e in knobs["edges"]:
        if e["kind"] == "kinase-site":
            kinases_of.setdefault(e["to"], set()).add(e["from"])
    only = sorted(s for s, ks in kinases_of.items() if ks == {"K10001"})
    assert only == ["P10001_S_5", "P10001_T_9", "P10002_Y_3"]
    fitted = E.simulate(built / "lifted.xml", tmp_path / "a", E.request(times, knobs["solver"]))
    out = E.simulate(built / "lifted.xml", tmp_path / "b", E.request(times, knobs["solver"], {"ck_K10001": 0.0}))
    atol, rtol = knobs["solver"]["atol"], knobs["solver"]["rtol"]
    value = {p["sbml_id"]: p["value"] for p in knobs["parameters"]}
    for site in only:
        protein = site.split("_")[0]
        inflow, x, x_fit = series(out, f"S_{site}"), series(out, f"X_{site}"), series(fitted, f"X_{site}")
        assert all(abs(s) <= atol for t, s in zip(times, inflow, strict=True) if t > 0)
        # with no inflow a site's form only decays: X(t) = X(0) exp(-(E + D + Dp) t)
        rate = value[f"E_{protein}"] + value[f"D_{protein}"] + value[f"Dp_{site}"]
        for t, got in zip(times, x, strict=True):
            want = x[0] * math.exp(-rate * t)
            assert abs(got - want) <= 100 * (atol + rtol * abs(want)), (site, t, got, want)
        assert abs(x[-1]) <= atol                                   # nothing of the site's form is left at t_end
        assert max(abs(a - b) for a, b in zip(x, x_fit, strict=True)) > 0.01   # and the knockout changed it


def test_lifted_parameters_act(built, tmp_path):
    knobs = read(built, "knobs.json")
    times = sorted(set(stored_times()) | {29.5, 30.0, 45.0, 90.0})
    run = lambda name, **values: E.simulate(built / "lifted.xml", tmp_path / name,
                                            E.request(times, knobs["solver"], values))
    fitted, knockout = run("fit"), run("ko", ck_K10001=0.0)
    inhibited = run("inh", atlas_inh_K10001=1.0)                   # inhibited to 0 over the whole time course
    assert series(inhibited, "X_P10001_S_5") == series(knockout, "X_P10001_S_5")
    window = run("window", atlas_inh_K10001=0.5, atlas_ton_K10001=30.0, atlas_toff_K10001=90.0)
    for t, a, b in zip(times, series(window, "Kt_K10001"), series(fitted, "Kt_K10001"), strict=True):
        assert a == (b * 0.5 if 30 <= t < 90 else b), t
    # the stimulus withdrawn at 30 min relaxes back to the unstimulated fold change 1 (PhosKinTime's pulse)
    drive = dict(zip(times, series(fitted, "K_K10001"), strict=True))
    for tau in (0.0, 60.0):
        pulse = run(f"pulse{tau}", atlas_pulse_toff_K10001=30.0, atlas_pulse_tau_K10001=tau)
        for t, got in zip(times, series(pulse, "K_K10001"), strict=True):
            want = drive[t] if t < 30 else 1.0 if tau == 0 else 1 + (drive[30.0] - 1) * math.exp(-(t - 30) / tau)
            assert got == pytest.approx(want, rel=1e-12, abs=1e-15), (tau, t)
    removed = run("edge", atlas_w_K10001__P10001_S_5=0.0)
    assert set(series(removed, "S_P10001_S_5")) == {0.0}
    assert series(removed, "S_P10002_Y_3") == series(fitted, "S_P10002_Y_3")
    no_tf = run("tf", atlas_w_T10001__P10002=0.0)
    assert set(series(no_tf, "TFinput_P10002")) == {0.0} and set(series(fitted, "TFinput_P10002")) != {0.0}


def test_knobs_json(built):
    knobs = read(built, "knobs.json")
    table = [r for r in pq.read_table(io.BytesIO(member("tables/parameters.parquet"))).to_pylist()
             if r["scenario"] == "fit" and r["sample_id"] == "best"]
    # every fitted parameter of tables/parameters.parquet, with its bounds and status as the bundle states them
    assert len(knobs["parameters"]) == len(table) == 20
    by_id = {p["id"]: p for p in knobs["parameters"]}
    for row in table:
        p = by_id[row["name"]]
        assert {k: p[k] for k in ("value", "lower", "upper", "status", "profile_lower", "profile_upper", "label")} == {
            k: row[k] for k in ("value", "lower", "upper", "status", "profile_lower", "profile_upper", "label")}
    assert by_id["c_k[K10001]"]["sbml_id"] == "ck_K10001" and by_id["A_i[P10001]"]["sbml_id"] == "A_P10001"
    assert by_id["Dp_i[P10001_S_5]"]["sbml_id"] == "Dp_P10001_S_5" and by_id["tf_scale"]["sbml_id"] == "tf_scale"
    assert {p["layer"] for p in knobs["parameters"]} == {"kinase", "mrna", "protein", "phospho"}
    # T10001 has no site, so no reaction uses its dephosphorylation rate: the page shows it, and setting it does nothing
    assert [p["id"] for p in knobs["parameters"] if not p["used"]] == ["E_i[T10001]"]
    assert by_id["E_i[T10001]"]["layer"] == "phospho"
    # the fitted SBML has 36 parameters: these 20, and 16 that its assignment rules compute (no knob can set those)
    fitted = sbml_parameters(member("provenance/model/model.xml"))
    rules = {"Kt_K10001", *(f"{v}_{p}" for v in ("Ptotal", "TFinput", "q", "synth") for p in ("P10001", "P10002",
                                                                                              "T10001")),
             "S_P10001_S_5", "S_P10001_T_9", "S_P10002_Y_3"}
    assert len(fitted) == 36 and set(fitted) == {p["sbml_id"] for p in knobs["parameters"]} | rules
    assert knobs["kinases"] == [{"id": "K10001", "label": None, "ck": "ck_K10001", "inh": "atlas_inh_K10001",
                                 "ton": "atlas_ton_K10001", "toff": "atlas_toff_K10001",
                                 "pulse_toff": "atlas_pulse_toff_K10001", "pulse_tau": "atlas_pulse_tau_K10001"}]
    assert knobs["genes"] == [{"id": g, "label": None, "A": f"A_{g}"} for g in ("P10001", "P10002", "T10001")]
    assert knobs["sites"] == [{"id": "P10001_S_5", "gene": "P10001", "label": "S_5"},
                              {"id": "P10001_T_9", "gene": "P10001", "label": "T_9"},
                              {"id": "P10002_Y_3", "gene": "P10002", "label": "Y_3"}]
    assert knobs["edges"] == [
        {"kind": "kinase-site", "from": "K10001", "to": s, "param": f"atlas_w_K10001__{s}", "value": 1.0}
        for s in ("P10001_S_5", "P10001_T_9", "P10002_Y_3")] + [
        {"kind": "tf-gene", "from": "T10001", "to": "P10002", "param": "atlas_w_T10001__P10002", "value": 1.0}]
    kinds = {(s["sbml_id"], s["kind"]) for s in knobs["species"]}
    assert kinds == {("Kt_K10001", "kinase"), ("X_P10001_S_5", "site"), ("X_P10001_T_9", "site"),
                     ("X_P10002_Y_3", "site"), ("TFD_T10001", "tf"), *((f"R_{g}", "mrna") for g in (
                         "P10001", "P10002", "T10001")), *((f"Ptotal_{g}", "protein") for g in (
                             "P10001", "P10002", "T10001"))}
    assert all(s["entity_id"] is None for s in knobs["species"])         # no join without the gather's export
    assert knobs["t_end"] == 240.0 and knobs["measured_times"] == [0.0, 0.5, 1.0, 5.0, 15.0, 30.0, 60.0, 120.0, 240.0]
    assert (knobs["solver"]["atol"], knobs["solver"]["rtol"]) == (1e-8, 1e-8)
    assert knobs["omitted"] == []
    # every reaction is one-way: transcription and mRNA decay, translation and protein decay, phosphorylation and
    # dephosphorylation are each other's reverse; the decay of a phosphorylated form has none
    pair = lambda node, forward, reverse: {"node": node, "forward": forward, "reverse": reverse}
    expected = []
    for g, sites in (("P10001", ("S_5", "T_9")), ("P10002", ("Y_3",)), ("T10001", ())):
        expected += [pair(f"R_{g}", f"rx_transcription_{g}", f"rx_mrna_decay_{g}"),
                     pair(f"P_{g}", f"rx_translation_{g}", f"rx_protein_decay_{g}")]
        expected += [pair(f"X_{g}_{s}", f"rx_phosphorylation_{g}_{s}", f"rx_dephosphorylation_{g}_{s}") for s in sites]
    order = {r: i for i, r in enumerate(REACTIONS)}
    assert knobs["reaction_pairs"] == sorted(expected, key=lambda p: order[p["forward"]])
    assert knobs["unpaired"] == ["rx_phospho_decay_P10001_S_5", "rx_phospho_decay_P10001_T_9",
                                 "rx_phospho_decay_P10002_Y_3"]


def test_fitted_fluxes_come_from_the_parity_simulation(built):
    fluxes = read(built, "fluxes.json")
    assert fluxes["format"] == "chronosptm-atlas-fluxes/1"
    assert fluxes["kind"] == "simulated by the atlas (sbmlsim-core 0.106.0)"
    assert fluxes["file"] == "fitted-fluxes.f64" and fluxes["dtype"] == "float64, little-endian"
    assert fluxes["columns"] == ["time", *REACTIONS]
    assert fluxes["units"] == ["min", *["1/min"] * len(REACTIONS)]       # model.json's
    assert (fluxes["atol"], fluxes["rtol"]) == (1e-8, 1e-8)               # the parity simulation's
    raw = (built / "fitted-fluxes.f64").read_bytes()
    width = len(fluxes["columns"])
    assert len(raw) == 8 * width * fluxes["rows"]
    values = struct.unpack(f"<{len(raw) // 8}d", raw)
    rows = [values[i * width:(i + 1) * width] for i in range(fluxes["rows"])]
    # the times of the parity simulation: every stored time of the fit (and its fold-change baselines)
    assert [r[0] for r in rows] == stored_times() and fluxes["rows"] == 9
    # the parity simulation itself, again: the same request reports the same rates, bit for bit
    p = read(built, "parity.json")
    species = sorted(s["sbml_id"] for s in p["series"])
    sim = E.simulate(built / "lifted.xml", built.parent / "again", E.request(stored_times(), read(built, "knobs.json")[
        "solver"], selections=[*species, *REACTIONS]))
    assert sim["columns"] == ["time", *species, *REACTIONS]
    again = [[row[0], *row[1 + len(species):]] for row in sim["rows"]]
    assert [list(r) for r in rows] == again
    # rates of one-way reactions: finite and not below 0
    assert all(math.isfinite(v) and v >= 0 for r in rows for v in r[1:])
    # the stored trajectories still reproduce with the reactions selected too
    assert p["reproduces"] is True and p["n_compared"] == 69


#: an INVENTED model: synthesis and decay of A (the decay listed first), A converted to B and back, a second decay of
#: B, 2 C dimerising to D and back, E made with A as a modifier and lost, F lost twice over (two candidates for one
#: synthesis), G whose stoichiometry is not stated, and H made and lost at a stoichiometry the other does not mirror
PAIRING_SBML = """<?xml version="1.0" encoding="UTF-8"?>
<sbml xmlns="http://www.sbml.org/sbml/level3/version2/core" level="3" version="2">
  <model id="invented_pairs">
    <listOfCompartments><compartment id="c" size="1" constant="true"/></listOfCompartments>
    <listOfSpecies>""" + "".join(
    f'<species id="{x}" compartment="c" initialAmount="1" hasOnlySubstanceUnits="false" boundaryCondition="false" '
    f'constant="false"/>' for x in "ABCDEFGH") + """</listOfSpecies>
    <listOfReactions>
      {}
    </listOfReactions>
  </model>
</sbml>"""


def reaction(rid: str, reactants: dict, products: dict, modifiers: tuple = ()) -> str:
    """an SBML reaction; a stoichiometry of None is left out"""
    def refs(side: dict) -> str:
        return "".join(f'<speciesReference species="{x}"' + ("" if n is None else f' stoichiometry="{n}"')
                       + ' constant="true"/>' for x, n in side.items())
    mods = "".join(f'<modifierSpeciesReference species="{m}"/>' for m in modifiers)
    return (f'<reaction id="{rid}" reversible="false">'
            + (f"<listOfReactants>{refs(reactants)}</listOfReactants>" if reactants else "")
            + (f"<listOfProducts>{refs(products)}</listOfProducts>" if products else "")
            + (f"<listOfModifiers>{mods}</listOfModifiers>" if modifiers else "") + "</reaction>")


def test_opposite_reactions_pair_on_an_invented_model():
    rx = [reaction("lose_A", {"A": 1}, {}), reaction("make_A", {}, {"A": 1}),
          reaction("a_to_b", {"A": 1}, {"B": 1}), reaction("lose_B", {"B": 1}, {}),
          reaction("b_to_a", {"B": 1}, {"A": 1}),
          reaction("dimerise", {"C": 2}, {"D": 1}), reaction("split", {"D": 1}, {"C": 2}),
          reaction("make_E", {}, {"E": 1}, modifiers=("A",)), reaction("lose_E", {"E": 1}, {}),
          reaction("make_F", {}, {"F": 1}), reaction("lose_F", {"F": 1}, {}), reaction("lose_F_too", {"F": 1}, {}),
          reaction("make_G", {}, {"G": None}), reaction("lose_G", {"G": 1}, {}),
          reaction("make_H", {}, {"H": 2}), reaction("lose_H", {"H": 1}, {})]
    lifted = E.describe(PAIRING_SBML.format("".join(rx)))
    assert [r["id"] for r in lifted.reactions] == ["lose_A", "make_A", "a_to_b", "lose_B", "b_to_a", "dimerise",
                                                   "split", "make_E", "lose_E", "make_F", "lose_F", "lose_F_too",
                                                   "make_G", "lose_G", "make_H", "lose_H"]
    assert lifted.reactions[5]["net"] == {"C": -2.0, "D": 1.0} and lifted.reactions[12]["net"] is None
    pairs, unpaired = E.pairs(lifted.reactions)
    assert pairs == [
        # the one that produces is the forward one, though the decay is listed first
        {"node": "A", "forward": "make_A", "reverse": "lose_A"},
        # both produce: the earlier is forward; the decay of B between them pairs with nothing
        {"node": "B", "forward": "a_to_b", "reverse": "b_to_a"},
        {"node": "D", "forward": "dimerise", "reverse": "split"},
        # a modifier is not in the net stoichiometry
        {"node": "E", "forward": "make_E", "reverse": "lose_E"},
        # the first later reaction that is the negative
        {"node": "F", "forward": "make_F", "reverse": "lose_F"}]
    # no stoichiometry stated (make_G), a stoichiometry not mirrored (make_H: 2, lose_H: 1), and the leftovers
    assert unpaired == ["lose_B", "lose_F_too", "make_G", "lose_G", "make_H", "lose_H"]
    # knobs.json of the fixture lists them, from its lifted model (test_knobs_json)
    assert E.pairs([]) == ([], [])


def test_a_stoichiometry_not_stated_is_1_before_level_3():
    """SBML Levels 1 and 2 give a speciesReference without a stoichiometry the stoichiometry 1; Level 3 has no default
    (a rule or an initial assignment may set it), so there it is not known and pairs with nothing. A Level 2
    stoichiometryMath computes it: not known either. (The gather lifts only Level 3 models; ``_describe`` reads any.)"""
    from lxml import etree

    rx = [reaction("make_A", {}, {"A": None}), reaction("lose_A", {"A": 1}, {}),
          reaction("make_B", {}, {"B": None}), reaction("lose_B", {"B": None}, {}),
          reaction("make_C", {}, {"C": 2}), reaction("lose_C", {"C": None}, {})]
    level3 = PAIRING_SBML.format("".join(rx))
    level2 = (level3.replace("level3/version2/core", "level2/version4").replace('level="3" version="2"',
                                                                                'level="2" version="4"')
              .replace(' constant="true"/>', "/>"))
    # in Level 2, lose_C's reactant computed by a stoichiometryMath
    math_ref = ('<speciesReference species="C"><stoichiometryMath><math xmlns="http://www.w3.org/1998/Math/MathML">'
                "<cn>2</cn></math></stoichiometryMath></speciesReference>")
    level2 = level2.replace('<listOfReactants><speciesReference species="C"/></listOfReactants>',
                            f"<listOfReactants>{math_ref}</listOfReactants>")
    assert "stoichiometryMath" in level2

    def read(sbml: str):
        root = etree.fromstring(sbml.encode("utf-8"))
        core = root.nsmap[None]
        return E._describe(core, root.find(f"{{{core}}}model"))

    two = read(level2)
    assert [r["net"] for r in two.reactions] == [{"A": 1.0}, {"A": -1.0}, {"B": 1.0}, {"B": -1.0}, {"C": 2.0}, None]
    assert E.pairs(two.reactions) == ([{"node": "A", "forward": "make_A", "reverse": "lose_A"},
                                       {"node": "B", "forward": "make_B", "reverse": "lose_B"}], ["make_C", "lose_C"])
    three = read(level3)
    assert [r["net"] for r in three.reactions] == [None, {"A": -1.0}, None, None, {"C": 2.0}, None]
    assert E.pairs(three.reactions) == ([], ["make_A", "lose_A", "make_B", "lose_B", "make_C", "lose_C"])
    # the Level comes from the core namespace; Level 1's denominator divides the stoichiometry
    assert [E._level(ns) for ns in ("http://www.sbml.org/sbml/level1", "http://www.sbml.org/sbml/level2/version4",
                                    "http://www.sbml.org/sbml/level3/version2/core", "urn:other")] == [1, 2, 3, None]
    ref = etree.fromstring('<speciesReference xmlns="http://www.sbml.org/sbml/level1" species="A" stoichiometry="3" '
                           'denominator="2"/>')
    assert (E._stoichiometry(ref, 1), E._stoichiometry(ref, 2)) == (1.5, 3.0)


def variant(tmp: Path, changes: dict[str, bytes | None], name: str = "variant") -> Path:
    """A copy of the fixture bundle with members replaced (bytes) or removed (None), by their path under its root."""
    out = tmp / name / invented.PKT_BUNDLE.name
    out.parent.mkdir(parents=True)
    with zipfile.ZipFile(invented.PKT_BUNDLE) as src, zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as dst:
        for info in src.infolist():
            key = info.filename.removeprefix(BASE)
            if key in changes and changes[key] is None:
                continue
            dst.writestr(info, changes[key] if key in changes else src.read(info))
    return out


def table(name: str) -> pa.Table:
    return pq.read_table(io.BytesIO(member(name)))


def parquet(rows: list[dict], schema: pa.Schema) -> bytes:
    buffer = io.BytesIO()
    pq.write_table(pa.Table.from_pylist(rows, schema=schema), buffer)
    return buffer.getvalue()


def trajectories_with(edit) -> bytes:
    """tables/trajectories.parquet with ``edit(rows)`` applied to its rows."""
    t = table("tables/trajectories.parquet")
    return parquet(edit(t.to_pylist()), t.schema)


def perturbed(tmp: Path) -> Path:
    """A copy of the fixture bundle whose stored trajectory of site P10001 S5 is 0.1 % higher after t = 0."""
    def edit(rows):
        for r in rows:
            if r["psite"] == "S_5" and r["time"] > 0:
                r["value_pred"] *= 1.001
        return rows

    return variant(tmp, {"tables/trajectories.parquet": trajectories_with(edit)}, "perturbed")


def files_of(dst: Path) -> list[str]:
    return sorted(p.name for p in dst.iterdir())


def test_parity_failure_is_recorded(tmp_path):
    dst = tmp_path / "engine"
    E.build(perturbed(tmp_path), dst)
    p = read(dst, "parity.json")
    assert p["reproduces"] is False and p["n_failed"] == 8 and p["n_compared"] == 69   # 8 times after t = 0
    assert "8 of 69" in p["reason"] and p["max_abs_diff"] > 1e-4
    assert (dst / "knobs.json").is_file() and len(read(dst, "knobs.json")["parameters"]) == 20
    # a model that does not reproduce its run is not published compiled: the browser has nothing it could run
    assert files_of(dst) == ["knobs.json", "lifted.xml", "parity.json"]
    # parity() itself, on the stored table as given
    sim = E.simulate(dst / "lifted.xml", tmp_path / "again", E.request(stored_times(), read(dst, "knobs.json")[
        "solver"], selections=[s["sbml_id"] for s in p["series"]]))
    stored = pq.read_table(io.BytesIO(member("tables/trajectories.parquet")))
    layers = json.loads(member("manifest.json"))["layers"]
    assert E.parity(sim, stored, 1e-8, 1e-8, layers=layers)["reproduces"] is True
    worse = E.parity(sim, stored, 1e-8, 1e-8, layers=layers, factor=1e-6)
    assert worse["reproduces"] is False and worse["n_failed"] > 0 and worse["factor"] == 1e-6


def test_without_node_the_reason_is_recorded(tmp_path, capsys):
    dst = tmp_path / "engine"
    E.build(invented.PKT_BUNDLE, dst, node=None)
    assert sorted(p.name for p in dst.iterdir()) == ["knobs.json", "lifted.xml", "parity.json"]
    p = read(dst, "parity.json")
    assert p["reproduces"] is False and p["n_compared"] == 0 and "Node.js" in p["reason"]
    err = capsys.readouterr().err
    assert err.count("\n") == 1 and err.startswith("warning: ") and "Traceback" not in err


def test_sbmlsim_defaults_are_its_own(tmp_path):
    """The tolerances parity takes when a run's configuration states none: sbmlsim-core's own (openPetab defaults)."""
    web = ROOT / "atlas" / "web"
    probe = tmp_path / "defaults.mjs"
    probe.write_text(f"""
import {{ readFile }} from 'node:fs/promises'
import {{ readFileSync }} from 'node:fs'
import {{ createRequire }} from 'node:module'
const require = createRequire({json.dumps(str(web / 'package.json'))})
const dir = require.resolve('sbmlsim-core/package.json').replace(/package\\.json$/, '')
const {{ createCompiler }} = await import(dir + 'compile.mjs')
const {{ createRuntime }} = await import(dir + 'loader.mjs')
const {{ openPetab }} = await import(dir + 'petab.mjs')
const compiler = await createCompiler({{ compiler: await readFile(dir + 'runtime/compiler.wasm') }})
const runtime = await createRuntime({{ engine: await readFile(dir + 'runtime/engine.wasm'),
                                      mathlib: await readFile(dir + 'runtime/mathlib.wasm') }})
const files = JSON.parse(readFileSync(0, 'utf8'))
const problem = await openPetab({{ compiler, runtime, files }})
console.log(JSON.stringify(problem.defaults))
""")
    with zipfile.ZipFile(invented.PKT_BUNDLE) as z:
        files = {n[len(BASE + "petab/v2/"):]: z.read(n).decode() for n in z.namelist()
                 if n.startswith(BASE + "petab/v2/") and not n.endswith("/")}
    out = subprocess.run([shutil.which("node"), str(probe)], input=json.dumps(files), capture_output=True, text=True,
                         check=True)
    defaults = json.loads(out.stdout)
    assert (defaults["absoluteTolerance"], defaults["relativeTolerance"]) == (E.SBMLSIM_DEFAULTS["atol"],
                                                                              E.SBMLSIM_DEFAULTS["rtol"])


def test_without_tolerances_parity_takes_sbmlsim_defaults(tmp_path):
    import yaml

    config = yaml.safe_load(member("provenance/config_resolved.yaml"))
    for key in ("ode_abs_tol", "ode_rel_tol"):
        config.pop(key, None)
        config["raw_config"].pop(key)
    out = variant(tmp_path, {"provenance/config_resolved.yaml": yaml.safe_dump(config).encode()})
    E.build(out, tmp_path / "engine")
    knobs, p = read(tmp_path / "engine", "knobs.json"), read(tmp_path / "engine", "parity.json")
    assert (knobs["solver"]["atol"], knobs["solver"]["rtol"]) == (None, None)
    assert (p["atol"], p["rtol"]) == (E.SBMLSIM_DEFAULTS["atol"], E.SBMLSIM_DEFAULTS["rtol"])
    assert "sbmlsim-core" in p["tolerances"] and p["n_compared"] == 69


# ------------------------------------------------------------------ PhosKinTime's SBML ids
def test_sid_is_phoskintimes():
    """The outputs of PhosKinTime v0.8.0's ``phoskintime.networkmodel.exchange.sbml.sid``, computed with that function
    at its tag: characters outside [A-Za-z0-9_] become _, runs of _ collapse, each token is stripped of _."""
    expected = {("K", "TGF-β1"): "K_TGF_1", ("ck", "CK2α"): "ck_CK2", ("X", "ABC_-1", "S_5"): "X_ABC_1_S_5",
                ("Kt", "CK2α"): "Kt_CK2", ("S", "TGF-β1", "S_5"): "S_TGF_1_S_5", ("S", "TGF-β1_S_5"): "S_TGF_1_S_5",
                ("TFinput", "ABC_-1"): "TFinput_ABC_1", ("A", "__x__"): "A_x", ("R", "1abc"): "R_1abc",
                ("X", "P10001", "S_5"): "X_P10001_S_5", ("Ptotal", "a.b"): "Ptotal_a_b", ("ck", "Δ-7"): "ck_7",
                ("1x",): "id_1x"}
    for parts, want in expected.items():
        assert E.sid(*parts) == want, parts
    for bad in (("K", "β"), ("K", "---")):
        with pytest.raises(ValueError, match="Empty SBML identifier token"):
            E.sid(*bad)


#: names PhosKinTime sanitises, in place of the fixture's, and the token its sid() writes for each into the SBML
NAMES = {"K10001": "CK2α", "P10001": "TGF-β1", "P10002": "ABC_-1"}
TOKENS = {"K10001": "CK2", "P10001": "TGF_1", "P10002": "ABC_1"}


def renamed(tmp: Path) -> Path:
    """The fixture bundle as PhosKinTime would have written it for a kinase CK2α and genes TGF-β1 and ABC_-1: the
    names in its tables, their sid() tokens in its SBML and in the PEtab parameter ids."""
    def swap(text: str, table: dict[str, str]) -> str:
        for old, new in table.items():
            text = text.replace(old, new)
        return text

    changes: dict[str, bytes | None] = {
        "provenance/model/model.xml": swap(member("provenance/model/model.xml").decode(), TOKENS).encode()}
    for name in ("tables/parameters.parquet", "tables/state_index.parquet", "tables/matrix_labels.parquet",
                 "tables/trajectories.parquet"):
        t = table(name)
        rows = [{k: swap(v, NAMES) if isinstance(v, str) else v for k, v in r.items()} for r in t.to_pylist()]
        changes[name] = parquet(rows, t.schema)
    import csv

    for name in ("petab/v1/parameters.tsv", "petab/v2/parameters.tsv"):
        reader = csv.DictReader(io.StringIO(member(name).decode()), delimiter="\t")
        out = io.StringIO()
        writer = csv.DictWriter(out, fieldnames=reader.fieldnames, delimiter="\t", lineterminator="\n")
        writer.writeheader()
        for row in reader:
            writer.writerow({k: swap(v, TOKENS if k == "parameterId" else NAMES) for k, v in row.items()})
        changes[name] = out.getvalue().encode()
    return variant(tmp, changes, "renamed")


def test_names_phoskintime_sanitises_lift_and_reproduce(tmp_path):
    dst = tmp_path / "engine"
    E.build(renamed(tmp_path), dst)
    assert files_of(dst) == sorted(FILES)
    p, knobs = read(dst, "parity.json"), read(dst, "knobs.json")
    assert p["reproduces"] is True and p["n_compared"] == 69 and p["reason"] is None
    assert knobs["omitted"] == []
    assert knobs["kinases"] == [{"id": "CK2α", "label": None, "ck": "ck_CK2", "inh": "atlas_inh_CK2",
                                 "ton": "atlas_ton_CK2", "toff": "atlas_toff_CK2", "pulse_toff": "atlas_pulse_toff_CK2",
                                 "pulse_tau": "atlas_pulse_tau_CK2"}]
    assert {e["param"] for e in knobs["edges"]} == {"atlas_w_CK2__TGF_1_S_5", "atlas_w_CK2__TGF_1_T_9",
                                                    "atlas_w_CK2__ABC_1_Y_3", "atlas_w_T10001__ABC_1"}
    assert {g["id"]: g["A"] for g in knobs["genes"]} == {"TGF-β1": "A_TGF_1", "ABC_-1": "A_ABC_1", "T10001": "A_T10001"}
    assert {s["sbml_id"] for s in knobs["species"]} >= {"Kt_CK2", "X_TGF_1_S_5", "X_ABC_1_Y_3", "R_TGF_1",
                                                         "Ptotal_ABC_1", "TFD_T10001"}
    ids = {q["id"]: q["sbml_id"] for q in knobs["parameters"]}
    assert ids["c_k[CK2α]"] == "ck_CK2" and ids["A_i[TGF-β1]"] == "A_TGF_1" and ids["Dp_i[ABC_-1_Y_3]"] == "Dp_ABC_1_Y_3"


# ------------------------------------------------------------------ what a run that does not reproduce gets
def test_an_unknown_series_fails_that_series(tmp_path):
    """A stored series the model has no state for: that series is not compared and named; the others are."""
    def edit(rows):
        extra = [{**r, "psite": "S_99", "state": "P10001_S_99", "state_pattern": None} for r in rows
                 if r["psite"] == "S_5"]
        return rows + extra

    dst = tmp_path / "engine"
    E.build(variant(tmp_path, {"tables/trajectories.parquet": trajectories_with(edit)}), dst)
    p = read(dst, "parity.json")
    assert p["reproduces"] is False and p["n_compared"] == 69 and p["n_failed"] == 0 and p["n_unmatched"] == 9
    assert p["unmatched"] == [{"layer": "phospho", "protein": "P10001", "psite": "S_99", "role": "observed", "n": 9,
                               "why": "the compiled model has no X_P10001_S_99"}]
    assert "X_P10001_S_99" in p["reason"]
    assert files_of(dst) == ["knobs.json", "lifted.xml", "parity.json"]


def model_with(edit) -> bytes:
    """provenance/model/model.xml with ``edit(model element, core namespace)`` applied in its DOM."""
    from lxml import etree

    root = etree.fromstring(member("provenance/model/model.xml"))
    core = root.nsmap[None]
    edit(root.find(f"{{{core}}}model"), core)
    return etree.tostring(root, xml_declaration=True, encoding="UTF-8")


def test_a_model_sbmlsim_cannot_compile(tmp_path):
    def edit(model, core):
        rule = next(r for r in model.iter(f"{{{core}}}assignmentRule") if r.get("variable") == "S_P10001_S_5")
        ci = next(c for c in rule.iter(f"{{{E.MATHML}}}ci") if c.text.strip() == "Kt_K10001")
        ci.text = " no_such_id "

    dst = tmp_path / "engine"
    E.build(variant(tmp_path, {"provenance/model/model.xml": model_with(edit)}), dst)
    p = read(dst, "parity.json")
    assert p["reproduces"] is False and p["n_compared"] == 0
    assert p["reason"].startswith("sbmlsim-core could not compile or simulate the lifted model")
    assert "unknown identifier no_such_id" in p["reason"]
    assert files_of(dst) == ["knobs.json", "lifted.xml", "parity.json"]
    assert len(read(dst, "knobs.json")["parameters"]) == 20


def test_a_model_the_atlas_cannot_lift(tmp_path):
    def edit(model, core):
        from lxml import etree

        el = etree.SubElement(model.find(f"{{{core}}}listOfParameters"), f"{{{core}}}parameter")
        el.attrib.update({"id": "atlas_inh_K10001", "value": "0", "constant": "true"})

    dst = tmp_path / "engine"
    E.build(variant(tmp_path, {"provenance/model/model.xml": model_with(edit)}), dst)
    p, knobs = read(dst, "parity.json"), read(dst, "knobs.json")
    assert files_of(dst) == ["knobs.json", "parity.json"]
    assert p["reproduces"] is False and p["reason"].startswith("the atlas could not lift the run's SBML")
    assert "atlas_inh_K10001" in p["reason"]
    assert len(knobs["parameters"]) == 20 and knobs["edges"] == [] and knobs["kinases"][0]["inh"] is None


def test_a_bundle_without_trajectories(tmp_path):
    dst = tmp_path / "engine"
    E.build(variant(tmp_path, {"tables/trajectories.parquet": None}), dst)
    p, knobs = read(dst, "parity.json"), read(dst, "knobs.json")
    assert files_of(dst) == ["knobs.json", "lifted.xml", "parity.json"]
    assert p["reproduces"] is False and "tables/trajectories.parquet" in p["reason"] and p["n_compared"] == 0
    assert knobs["t_end"] is None and knobs["measured_times"] == [] and len(knobs["parameters"]) == 20


def test_a_bundle_without_a_parameters_table(tmp_path):
    dst = tmp_path / "engine"
    E.build(variant(tmp_path, {"tables/parameters.parquet": None}), dst)
    p, knobs = read(dst, "parity.json"), read(dst, "knobs.json")
    assert files_of(dst) == sorted(FILES) and p["reproduces"] is True
    assert knobs["parameters"] == []
    assert knobs["omitted"] == [{"what": "set a fitted parameter", "why": "the bundle has no tables/parameters.parquet"}]
    assert [k["inh"] for k in knobs["kinases"]] == ["atlas_inh_K10001"]


# ------------------------------------------------------------------ one reading of the bundle
def test_other_conditions_do_not_change_the_time_span(tmp_path):
    """knobs.json's t_end and measured_times are of the rows parity compares: scenario fit, sample best, no condition."""
    def edit(rows):
        extra = [{**r, "condition": "c1", "time": r["time"] + 300} for r in rows if r["role"] == "observed"]
        return rows + extra

    dst = tmp_path / "engine"
    E.build(variant(tmp_path, {"tables/trajectories.parquet": trajectories_with(edit)}), dst)
    knobs, p = read(dst, "knobs.json"), read(dst, "parity.json")
    assert knobs["t_end"] == 240.0 and knobs["measured_times"] == [0.0, 0.5, 1.0, 5.0, 15.0, 30.0, 60.0, 120.0, 240.0]
    assert p["reproduces"] is True and p["n_compared"] == 69


def test_a_build_reads_the_bundle_once(tmp_path, monkeypatch):
    calls = {"members": 0, "solver": 0}
    for name in calls:
        real = getattr(E, name)

        def counted(*a, _real=real, _name=name, **k):
            calls[_name] += 1
            return _real(*a, **k)

        monkeypatch.setattr(E, name, counted)
    E.build(invented.PKT_BUNDLE, tmp_path / "engine")
    assert calls == {"members": 1, "solver": 1}
