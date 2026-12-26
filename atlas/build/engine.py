"""The engine model of a run (atlas/FORMAT.md, ``runs/<run_id>/engine/``): the fitted SBML with the atlas's experiment
parameters added, compiled with sbmlsim-core in Node, and checked against the run's own stored trajectories.

- ``lift`` adds the parameters the page's knobs set (the spec's "Knobs"). Every default leaves the model as fitted:
  - per kinase K, inhibition: ``atlas_inh_K`` = 0, ``atlas_ton_K`` = 0, ``atlas_toff_K`` = 1e300, and every reference
    to ``ck_K`` becomes ``ck_K * (1 - atlas_inh_K * piecewise(1, time >= atlas_ton_K && time < atlas_toff_K, 0))``;
  - per kinase K, the stimulus withdrawn (PhosKinTime v0.8.0's ``pulse``, docs/Documentation/experiments.md):
    ``atlas_pulse_toff_K`` = 1e300, ``atlas_pulse_tau_K`` = 0; the drive ``K_K`` is its fitted curve before ``toff``
    and after it relaxes back to the unstimulated fold change 1, ``1 + (K_K(toff) - 1) * exp(-(t - toff) / tau)``
    (``tau`` = 0: at once);
  - per edge, its weight: ``atlas_w_K__S`` in the site's inflow ``S_<site>`` (the W entry) and ``atlas_w_TF__G`` in the
    gene's TF input ``TFinput_<G>`` (the TF matrix entry), each in place of the literal the rule had.
  Only what the model has is lifted; anything else is listed in ``Lifted.omitted`` with its reason, and has no knob.
- ``knobs`` is what the page offers: the rows of the bundle's ``tables/parameters.parquet``, the kinases, genes, sites
  and edges with the parameter ids each experiment sets, the species to draw, the time span, the solver tolerances,
  and the reactions paired as each other's reverse (``pairs``, for the entropy production rate σ).
- ``parity`` compares the compiled model's fitted scenario with ``tables/trajectories.parquet``: a run reproduces when
  every compared point has ``|sim - stored| <= 100 * (atol + rtol * |stored|)``.
- ``build`` does all of this for one run, as the gather does it, and keeps the rate of every reaction of the parity
  simulation (``write_fluxes``: ``fitted-fluxes.f64``, ``fluxes.json``; atlas-build's precompute computes σ from it);
  a model that cannot be lifted, compiled or simulated still gets ``knobs.json``, and ``parity.json`` says why.

Ids come from the bundle's tables; a field the bundle lacks is null. The SBML is edited in its XML DOM (lxml), never
as text.
"""
from __future__ import annotations

import copy
import csv
import io
import json
import math
import re
import shutil
import struct
import subprocess
import sys
import zipfile
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from pathlib import Path

from atlas.build.common import bundle_root, shorten_home, write_json

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "atlas" / "web" / "scripts" / "compile-model.mjs"
SBMLSIM = "0.106.0"
ENGINE = f"sbmlsim-core {SBMLSIM}"
FACTOR = 100
RULE = "|sim - stored| <= factor * (atol + rtol * |stored|)"
#: sbmlsim-core's own tolerances, where a run's configuration states none: the defaults its compiler gives a PEtab
#: problem (``openPetab(...).defaults``; atlas/tests/test_engine.py checks them against the installed package)
SBMLSIM_DEFAULTS = {"atol": 1e-12, "rtol": 1e-8}
#: the maximum number of steps of the simulation request in sbmlsim-core's README, where a run states none
MAX_STEPS = 20000
NEVER = 1e300
MATHML = "http://www.w3.org/1998/Math/MathML"
XHTML = "http://www.w3.org/1999/xhtml"
TIME = "http://www.sbml.org/sbml/symbols/time"
#: the bundle's files the engine reads, by their path under the bundle's root
NEEDED = ("manifest.json", "provenance/model/model.xml", "provenance/config_resolved.yaml", "tables/parameters.parquet",
          "tables/state_index.parquet", "tables/matrix_labels.parquet", "tables/trajectories.parquet",
          "arrays/matrix_W_site_kinase.npy", "arrays/matrix_tf_target_tf.npy", "petab/v1/parameters.tsv",
          "petab/v2/parameters.tsv")
#: a trajectory layer as the atlas names it (the bundle's layer ids, as the gather reads them)
LAYERS = {"phospho": "phospho", "psite": "phospho", "protein": "protein", "rna": "mrna", "mrna": "mrna"}
#: the layer of a species of PhosKinTime's SBML, by the prefix of its id
SPECIES_LAYER = {"R": "mrna", "P": "protein", "X": "phospho"}


class EngineError(ValueError):
    """The run's model could not be lifted, compiled or simulated; ``parity.json`` gives the reason."""


class EngineMissing(EngineError):
    """Node.js or sbmlsim-core is not installed where the gather runs."""


# chronosptm atlas: copied from PhosKinTime v0.8.0 (64c8f8664c6968a1486483a719035a92fdac0126),
# phoskintime/networkmodel/exchange/sbml.py, sid(); BSD-3-Clause, Copyright (c) 2025, Abhinav Mishra:
# atlas/LICENSES/phoskintime.txt. See THIRD_PARTY.md. Unchanged but for this comment.
def sid(prefix: str, *parts: object) -> str:
    """Build a valid SBML SId from a prefix and name parts.

    Every part is converted to a string, characters outside ``[A-Za-z0-9_]`` become ``_``, runs of ``_`` are collapsed
    and leading/trailing ``_`` stripped; the tokens are joined with ``_`` and prefixed with ``id_`` if the result
    does not start with a letter or ``_``. Uniqueness is not guaranteed here; it is checked explicitly when ids are
    added to a plan.

    Args:
        prefix (str): Leading token, e.g. ``"R"``, ``"X"`` or ``"rx"``.
        *parts (object): Further tokens (gene, site, kinase names, ...).

    Returns:
        str: The sanitised identifier.

    Raises:
        ValueError: If a token is empty after sanitising.
    """
    tokens = []
    for part in (prefix,) + parts:
        s = re.sub(r"[^A-Za-z0-9_]", "_", str(part))
        s = re.sub(r"_+", "_", s).strip("_")
        if not s:
            raise ValueError(f"Empty SBML identifier token: {part!r}")
        tokens.append(s)
    result = "_".join(tokens)
    if not re.match(r"^[A-Za-z_]", result):
        result = "id_" + result
    return result


def ident(prefix: str, *parts: object) -> str | None:
    """``sid(prefix, *parts)``, the id PhosKinTime's SBML gives a gene's, kinase's or site's element; None for a name
    that has no token (PhosKinTime writes no model for it)."""
    try:
        return sid(prefix, *parts)
    except ValueError:
        return None


def token(*parts: object) -> str | None:
    """The tokens ``sid`` writes for ``parts``, joined with ``_`` (the part of an id after its prefix); None as ``ident``."""
    found = ident("x", *parts)
    return None if found is None else found[2:]


def fitted(rows: list[dict]) -> list[dict]:
    """The rows of a bundle table that are the fit itself: scenario "fit", sample "best", no condition. knobs.json and
    parity.json read the same rows."""
    return [r for r in rows if r.get("scenario") == "fit" and r.get("sample_id") == "best"
            and r.get("condition") is None]


# ------------------------------------------------------------------ the bundle
def members(bundle: Path) -> dict[str, bytes]:
    """The files of ``NEEDED`` the bundle holds, by their path under its root (the folder of its manifest.json)."""
    with zipfile.ZipFile(bundle) as z:
        names = set(z.namelist())
        base = bundle_root(names, bundle.name)
        return {n: z.read(base + n) for n in NEEDED if base + n in names}


def _rows(files: dict[str, bytes], name: str) -> list[dict]:
    import pyarrow.parquet as pq

    return pq.read_table(io.BytesIO(files[name])).to_pylist() if name in files else []


@dataclass(frozen=True)
class Matrix:
    """A matrix of the bundle (``arrays/<name>.npy``) with its labels (``tables/matrix_labels.parquet``)."""

    rows: tuple[str, ...] = ()
    cols: tuple[str, ...] = ()
    values: tuple[tuple[float, ...], ...] = ()

    def entries(self) -> Iterator[tuple[str, str, float]]:
        """(row, column, value) of every entry that is not 0, row by row."""
        for row, values in zip(self.rows, self.values, strict=True):
            for col, value in zip(self.cols, values, strict=True):
                if value != 0:
                    yield row, col, value


class WMatrix(Matrix):
    """The kinase -> site weights: one row per site (``<protein>_<site>``), one column per kinase."""


class TfMatrix(Matrix):
    """The TF -> gene weights: one row per target gene, one column per TF."""


def matrices(files: dict[str, bytes]) -> tuple[WMatrix, TfMatrix]:
    """The bundle's W and TF matrices; a matrix the bundle does not hold is empty."""
    import numpy as np

    labels = _rows(files, "tables/matrix_labels.parquet")

    def one(cls, name):
        data = files.get(f"arrays/{name}.npy")
        if data is None:
            return cls()
        values = np.load(io.BytesIO(data), allow_pickle=False)
        axes = [[r["label"] for r in sorted((r for r in labels if r["matrix"] == name and r["axis"] == axis),
                                            key=lambda r: r["position"])] for axis in (0, 1)]
        if values.ndim != 2 or tuple(values.shape) != (len(axes[0]), len(axes[1])):
            raise EngineError(f"arrays/{name}.npy has shape {values.shape}, its labels {len(axes[0])} x {len(axes[1])}")
        return cls(tuple(axes[0]), tuple(axes[1]), tuple(tuple(float(v) for v in row) for row in values.tolist()))

    return one(WMatrix, "matrix_W_site_kinase"), one(TfMatrix, "matrix_tf_target_tf")


def solver(files: dict[str, bytes]) -> dict:
    """The run's ODE tolerances and step limit from ``provenance/config_resolved.yaml`` (``ode_abs_tol``,
    ``ode_rel_tol``, ``ode_max_steps``, at its top or in its ``raw_config``); a key it does not state is null."""
    import yaml

    data = files.get("provenance/config_resolved.yaml")
    config = (yaml.safe_load(data) if data else None) or {}
    out: dict = {"atol": None, "rtol": None, "max_steps": None, "from": {}}
    for name, key in (("atol", "ode_abs_tol"), ("rtol", "ode_rel_tol"), ("max_steps", "ode_max_steps")):
        for where, scope in (("", config), ("raw_config.", config.get("raw_config"))):
            value = scope.get(key) if isinstance(scope, dict) else None
            if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) and value > 0:
                out[name] = int(value) if name == "max_steps" else float(value)
                out["from"][name] = f"provenance/config_resolved.yaml: {where}{key}"
                break
    return out


# ------------------------------------------------------------------ the model's MathML
def _local(el) -> str:
    return el.tag.rsplit("}", 1)[-1] if isinstance(el.tag, str) else ""


def _m(tag: str, *children, text: str | None = None, **attrib):
    from lxml import etree

    el = etree.Element(f"{{{MATHML}}}{tag}")
    for key, value in attrib.items():
        el.set(key.replace("_", ""), value)
    if text is not None:
        el.text = text
    el.extend(children)
    return el


def _ci(name: str):
    return _m("ci", text=f" {name} ")


def _cn(value: int):
    return _m("cn", text=f" {value} ", type="integer")


def _time():
    return _m("csymbol", text=" time ", encoding="text", definition_URL=TIME)


def _apply(op: str, *args):
    return _m("apply", _m(op), *args)


def _number(el) -> float | None:
    """The value of a constant MathML node: a ``cn`` or the unary minus of one, else None."""
    name = _local(el)
    if name == "cn":
        text = "".join(el.itertext()).split()
        kind = el.get("type", "real")
        try:
            if kind in ("real", "integer") and len(text) == 1:
                return float(text[0])
            if kind == "e-notation" and len(text) == 2:
                return float(f"{text[0]}e{text[1]}")
            if kind == "rational" and len(text) == 2:
                return float(text[0]) / float(text[1])
        except ValueError:
            return None
        return None
    if name == "apply" and len(el) == 2 and _local(el[0]) == "minus":
        inner = _number(el[1])
        return None if inner is None else -inner
    return None


def _refs(el) -> set[str]:
    return {"".join(c.itertext()).strip() for c in el.iter(f"{{{MATHML}}}ci")}


def _weighted(math_el, driver: str) -> list:
    """The ``(weight) * driver`` products of a rule, as PhosKinTime writes its edge terms (the weight first): the
    weight nodes whose value is a number."""
    found = []
    for el in math_el.iter(f"{{{MATHML}}}apply"):
        if len(el) == 3 and _local(el[0]) == "times" and _local(el[2]) == "ci" \
                and "".join(el[2].itertext()).strip() == driver and _number(el[1]) is not None:
            found.append(el[1])
    return found


@dataclass
class Lifted:
    """What ``lift`` added, and what it found in the fitted model (before lifting) for ``knobs``."""

    #: lifted parameter id -> its default, in the order added
    parameters: dict[str, float] = field(default_factory=dict)
    #: kinase id -> {ck, inh, ton, toff, pulse_toff, pulse_tau, drive, activity}: SBML ids, null where none
    kinases: dict[str, dict] = field(default_factory=dict)
    #: {kind: "kinase-site" | "tf-gene", from, to, param, value}
    edges: list[dict] = field(default_factory=list)
    #: TF id -> the SBML id that carries it into the TF inputs (TFD_, Ptotal_, Kt_ or K_ of the TF)
    tfs: dict[str, str] = field(default_factory=dict)
    #: {what, why}: a knob the model has nothing for
    omitted: list[dict] = field(default_factory=list)
    #: the fitted model: its constant parameters, species, assignment rules (variable -> ids it reads) and reactions
    constants: dict[str, str | None] = field(default_factory=dict)
    species: list[str] = field(default_factory=list)
    rules: dict[str, set[str]] = field(default_factory=dict)
    reactions: list[dict] = field(default_factory=list)
    time_unit: str | None = None


def _parse(sbml: str):
    from lxml import etree

    parser = etree.XMLParser(remove_blank_text=False, resolve_entities=False, no_network=True, huge_tree=False)
    root = etree.fromstring(sbml.encode("utf-8"), parser)
    core = root.nsmap.get(None) or ""
    if _local(root) != "sbml" or not core.startswith("http://www.sbml.org/sbml/level3/"):
        raise EngineError("the model is not SBML Level 3")
    model = root.find(f"{{{core}}}model")
    if model is None:
        raise EngineError("the SBML document has no model")
    return root, core, model


def _describe(core: str, model) -> Lifted:
    """The parts of the fitted model ``knobs`` needs."""
    q = lambda path: model.iterfind("/".join(f"{{{core}}}{p}" for p in path.split("/")))
    out = Lifted()
    out.constants = {p.get("id"): p.get("value") for p in q("listOfParameters/parameter")
                     if p.get("constant") == "true"}
    out.species = [s.get("id") for s in q("listOfSpecies/species")]
    out.rules = {r.get("variable"): _refs(r) for r in q("listOfRules/assignmentRule")}
    for r in q("listOfReactions/reaction"):
        refs = set().union(*(_refs(k) for k in r.iterfind(f"{{{core}}}kineticLaw")))
        side = {name: list(r.iterfind(f"{{{core}}}{name}/{{{core}}}speciesReference"))
                for name in ("listOfReactants", "listOfProducts")}
        out.reactions.append({"id": r.get("id"),
                              "reactants": [s.get("species") for s in side["listOfReactants"]],
                              "products": [s.get("species") for s in side["listOfProducts"]],
                              "net": _net(side["listOfReactants"], side["listOfProducts"], _level(core)),
                              "uses": refs})
    units = {u.get("id") for u in q("listOfUnitDefinitions/unitDefinition")}
    out.time_unit = model.get("timeUnits") if model.get("timeUnits") in units | {"second", "dimensionless"} else None
    return out


def _level(core: str) -> int | None:
    """The SBML Level of a document's core namespace (``http://www.sbml.org/sbml/level<N>/...``), or None."""
    m = re.match(r"http://www\.sbml\.org/sbml/level(\d+)(/|$)", core)
    return int(m.group(1)) if m else None


def _stoichiometry(ref, level: int | None) -> float | None:
    """A speciesReference's stoichiometry, a finite number, or None when it is not known. Its ``stoichiometry``
    attribute when it is a number; when it is missing, Level 3 has no default (a rule or an initial assignment may set
    it: None), while in Levels 1 and 2 it is 1. A Level 2 ``stoichiometryMath`` computes it (None), and Level 1's
    ``denominator`` divides it."""
    if level == 2 and any(isinstance(c.tag, str) and _local(c) == "stoichiometryMath" for c in ref):
        return None
    raw = ref.get("stoichiometry")
    if raw is None:
        if level not in (1, 2):
            return None
        raw = "1"
    try:
        v = float(raw)
        if level == 1 and ref.get("denominator") is not None:
            v = v / float(ref.get("denominator"))
    except (TypeError, ValueError, ZeroDivisionError):
        return None
    return v if math.isfinite(v) else None


def _net(reactants: list, products: list, level: int | None = 3) -> dict[str, float] | None:
    """The net stoichiometry of a reaction, products minus reactants (modifiers are not species references), the
    species whose net is 0 left out; None when a stoichiometry is not known (``_stoichiometry``, by the document's
    SBML ``level``)."""
    net: dict[str, float] = {}
    for sign, refs in ((-1.0, reactants), (1.0, products)):
        for ref in refs:
            v = _stoichiometry(ref, level)
            if v is None or ref.get("species") is None:
                return None
            net[ref.get("species")] = net.get(ref.get("species"), 0.0) + sign * v
    return {k: v for k, v in net.items() if v != 0.0}


def pairs(reactions: list[dict]) -> tuple[list[dict], list[str]]:
    """``(reaction_pairs, unpaired)`` of knobs.json: every reaction of the models is one-way, and two reactions are
    each other's reverse when the net stoichiometry of one (products minus reactants) is exactly the negative of the
    other's. In the order of listOfReactions, each reaction not yet paired takes the first later one that is its
    negative. Of a pair, ``forward`` is the one that produces a species (net above 0); when both do, the earlier one;
    ``node`` is the first species it produces (in its listOfProducts). A reaction whose net is empty or not known
    (a stoichiometry not stated as a number) pairs with nothing."""
    taken: set[int] = set()
    out = []
    for i, r in enumerate(reactions):
        if i in taken or not r.get("net"):
            continue
        negative = {k: -v for k, v in r["net"].items()}
        j = next((j for j in range(i + 1, len(reactions)) if j not in taken and reactions[j].get("net") == negative),
                 None)
        if j is None:
            continue
        taken |= {i, j}
        a, b = r, reactions[j]
        produces = lambda x: [s for s in x["products"] if x["net"].get(s, 0.0) > 0]
        forward, reverse = (a, b) if produces(a) or not produces(b) else (b, a)
        node = (produces(forward) or [None])[0]
        out.append({"node": node, "forward": forward["id"], "reverse": reverse["id"]})
    unpaired = [r["id"] for i, r in enumerate(reactions) if i not in taken]
    return out, unpaired


def describe(sbml: str) -> Lifted:
    """``Lifted`` with nothing lifted: the fitted model as ``knobs`` reads it (empty if it cannot be read)."""
    try:
        _, core, model = _parse(sbml)
    except Exception:  # noqa: BLE001 -- an unreadable model only means knobs.json says less
        return Lifted()
    return _describe(core, model)


def lift(sbml: str, w: WMatrix, tf: TfMatrix) -> tuple[str, Lifted]:
    """The fitted SBML with the experiment parameters (module docstring) added, and what was lifted."""
    from lxml import etree

    root, core, model = _parse(sbml)
    out = _describe(core, model)
    taken = {el.get("id") for el in model.iter() if isinstance(el.tag, str) and el.get("id")}
    rules = {r.get("variable"): r for r in model.iterfind(f"{{{core}}}listOfRules/{{{core}}}assignmentRule")}
    params = model.find(f"{{{core}}}listOfParameters")
    if params is None:
        params = etree.SubElement(model, f"{{{core}}}listOfParameters")
    maths = [m for m in model.iter(f"{{{MATHML}}}math")
             if not any(_local(a) == "functionDefinition" for a in m.iterancestors())]

    def add(pid: str, value: float, units: str | None, name: str) -> str:
        if pid in taken:
            raise EngineError(f"the model already has an element {pid}, the id of a parameter the atlas adds")
        el = etree.SubElement(params, f"{{{core}}}parameter")
        el.set("id", pid)
        el.set("name", name)
        el.set("value", repr(float(value)))
        if units:
            el.set("units", units)
        el.set("constant", "true")
        el.tail = "\n"
        taken.add(pid)
        out.parameters[pid] = float(value)
        return pid

    t_unit = out.time_unit
    for kinase in w.cols:
        # the ids PhosKinTime's SBML gives the kinase (exchange.sbml.sid): ck_<K>, its drive K_<K>, its activity Kt_<K>
        k, ck, drive_id, kt = token(kinase), ident("ck", kinase), ident("K", kinase), ident("Kt", kinase)
        entry = {"ck": ck if ck in out.constants else None, "inh": None, "ton": None, "toff": None,
                 "pulse_toff": None, "pulse_tau": None, "drive": drive_id if drive_id in out.species else None,
                 "activity": kt if kt in out.rules else None}
        out.kinases[kinase] = entry
        if k is None:
            out.omitted.append({"what": f"inhibit {kinase} or withdraw its stimulus",
                                "why": "the name has no SBML token (PhosKinTime's sid)"})
            continue
        uses = [c for m in maths for c in m.iter(f"{{{MATHML}}}ci") if "".join(c.itertext()).strip() == ck]
        if entry["ck"] is None or not uses:
            out.omitted.append({"what": f"inhibit {kinase}", "why": f"the model has no constant parameter {ck}"
                                if entry["ck"] is None else f"the model never uses {ck}"})
        else:
            entry["inh"] = add(f"atlas_inh_{k}", 0, "dimensionless", f"atlas: fraction of {kinase}'s activity "
                                                                    "inhibited (0: as fitted)")
            entry["ton"] = add(f"atlas_ton_{k}", 0, t_unit, f"atlas: time the inhibition of {kinase} starts")
            entry["toff"] = add(f"atlas_toff_{k}", NEVER, t_unit, f"atlas: time the inhibition of {kinase} ends")
            for c in uses:
                window = _m("piecewise", _m("piece", _cn(1), _apply(
                    "and", _apply("geq", _time(), _ci(entry["ton"])), _apply("lt", _time(), _ci(entry["toff"])))),
                    _m("otherwise", _cn(0)))
                factor = _apply("minus", _cn(1), _apply("times", _ci(entry["inh"]), window))
                term = _apply("times", _ci(ck), factor)
                term.tail = c.tail
                c.getparent().replace(c, term)
        rule = rules.get(drive_id)
        if rule is None or rule.find(f"{{{MATHML}}}math") is None or len(rule.find(f"{{{MATHML}}}math")) != 1:
            out.omitted.append({"what": f"withdraw the stimulus of {kinase}",
                                "why": f"the model's drive {drive_id} is not an assignment rule"})
            continue
        entry["pulse_toff"] = add(f"atlas_pulse_toff_{k}", NEVER, t_unit,
                                  f"atlas: time the stimulus of {kinase} is withdrawn")
        entry["pulse_tau"] = add(f"atlas_pulse_tau_{k}", 0, t_unit,
                                 f"atlas: time constant of the relaxation of {kinase}'s drive to 1 (0: at once)")
        math_el = rule.find(f"{{{MATHML}}}math")
        drive = math_el[0]
        at_off = copy.deepcopy(drive)
        for symbol in list(at_off.iter(f"{{{MATHML}}}csymbol")):
            if symbol.get("definitionURL") == TIME:
                node = _ci(entry["pulse_toff"])
                node.tail = symbol.tail
                if symbol is at_off:
                    at_off = node
                else:
                    symbol.getparent().replace(symbol, node)
        math_el.remove(drive)
        relax = _apply("plus", _cn(1), _apply("times", _apply("minus", at_off, _cn(1)), _apply("exp", _apply(
            "divide", _apply("minus", _apply("minus", _time(), _ci(entry["pulse_toff"]))), _ci(entry["pulse_tau"])))))
        math_el.append(_m("piecewise",
                          _m("piece", drive, _apply("lt", _time(), _ci(entry["pulse_toff"]))),
                          _m("piece", _cn(1), _apply("leq", _ci(entry["pulse_tau"]), _cn(0))),
                          _m("otherwise", relax)))

    def edge(kind: str, var: str | None, drivers: list[str | None], source: str, target: str,
             value: float) -> str | None:
        what = f"the {'kinase' if kind == 'kinase-site' else 'TF'} {source} on {target}"
        if var is None or token(source) is None or token(target) is None:
            out.omitted.append({"what": f"remove {what}", "why": "a name has no SBML token (PhosKinTime's sid)"})
            return None
        rule = rules.get(var)
        if rule is None:
            out.omitted.append({"what": f"remove {what}", "why": f"the model has no assignment rule {var}"})
            return None
        drivers = [d for d in drivers if d is not None]
        found = [(d, el) for d in drivers for el in _weighted(rule, d)]
        if len(found) != 1:
            out.omitted.append({"what": f"remove {what}", "why": f"{var} has {len(found)} terms (number) * "
                                                                  f"{' or '.join(drivers)}, not one"})
            return None
        driver, weight = found[0]
        literal = _number(weight)
        if not math.isclose(literal, value, rel_tol=1e-12, abs_tol=0.0):
            out.omitted.append({"what": f"remove {what}", "why": f"the weight in {var} is {literal!r}, the bundle's "
                                                                  f"matrix entry {value!r}"})
            return None
        pid = add(f"atlas_w_{token(source)}__{token(target)}", literal, "dimensionless",
                  f"atlas: weight of {what} (as fitted)")
        node = _ci(pid)
        node.tail = weight.tail
        weight.getparent().replace(weight, node)
        out.edges.append({"kind": kind, "from": source, "to": target, "param": pid, "value": literal})
        return driver

    # a site's inflow S_<site> (sid("S", gene, site), the same as sid("S", "<gene>_<site>")) and a gene's TF input
    # TFinput_<gene>; the TF enters as its data drive, its total protein, or a kinase's activity or drive
    for site, kinase, value in w.entries():
        edge("kinase-site", ident("S", site), [ident("Kt", kinase)], kinase, site, value)
    for gene, factor_tf, value in tf.entries():
        driver = edge("tf-gene", ident("TFinput", gene), [ident(p, factor_tf) for p in ("TFD", "Ptotal", "Kt", "K")],
                      factor_tf, gene, value)
        if driver is not None:
            out.tfs.setdefault(factor_tf, driver)
    _note(root, core, model)
    text = etree.tostring(root.getroottree(), xml_declaration=True, encoding="UTF-8").decode("utf-8")
    return (text if text.endswith("\n") else text + "\n"), out


def _note(root, core: str, model) -> None:
    """One paragraph in the model's notes saying what the atlas added."""
    from lxml import etree

    notes = model.find(f"{{{core}}}notes")
    body = notes.find(f"{{{XHTML}}}body") if notes is not None else None
    if body is None:
        return
    p = etree.SubElement(body, f"{{{XHTML}}}p")
    p.text = ("Lifted by the chronosptm atlas: the parameters atlas_* are the experiments of its Explore page "
              "(inhibition with its window, stimulus withdrawal, edge weights); at their defaults the model is as "
              "fitted.")
    p.tail = "\n"


# ------------------------------------------------------------------ knobs.json
def _petab_ids(files: dict[str, bytes]) -> dict[str, str]:
    """parameter name of the bundle's tables -> its SBML id, from the PEtab parameter table (``parameterName`` and
    ``parameterId``; a transformed one, such as ``ln A_i[P1]`` and ``ln_A_P1``, without its transformation)."""
    data = files.get("petab/v1/parameters.tsv") or files.get("petab/v2/parameters.tsv")
    if data is None:
        return {}
    out = {}
    for row in csv.DictReader(io.StringIO(data.decode("utf-8")), delimiter="\t"):
        name, pid = (row.get("parameterName") or "").strip(), (row.get("parameterId") or "").strip()
        if not name or not pid:
            continue
        head, _, rest = name.partition(" ")
        if rest and pid.startswith(f"{head}_"):
            name, pid = rest, pid[len(head) + 1:]
        out.setdefault(name, pid)
    return out


def _reaction(sid: str | None, lifted: Lifted) -> dict | None:
    """The first reaction whose rate law uses ``sid``, directly or through the assignment rules."""
    if sid is None:
        return None
    for r in lifted.reactions:
        seen, todo = set(), list(r["uses"])
        while todo:
            x = todo.pop()
            if x not in seen:
                seen.add(x)
                todo.extend(lifted.rules.get(x, ()))
        if sid in seen:
            return r
    return None


def _layer(row: dict, reaction: dict | None) -> str | None:
    """A parameter's layer: "kinase" for a kinase's, "phospho" for a site's, else the layer of the first reaction that
    uses it: of its reactants, or of its products if it has none."""
    if row.get("kinase"):
        return "kinase"
    if row.get("psite"):
        return "phospho"
    species = (reaction["reactants"] or reaction["products"]) if reaction else []
    return SPECIES_LAYER.get(species[0].split("_", 1)[0]) if species else None


Entity = Callable[[str, str, str | None], str | None]


def knobs(bundle: Path, lifted: Lifted, entity: Entity | None = None) -> dict:
    """``knobs.json`` of a run: what the page offers (atlas/FORMAT.md). ``entity(kind, protein, psite)`` joins a state
    to an entity of the atlas ("ptm_site", "protein" or "transcript"); without it every ``entity_id`` is null."""
    files = members(bundle)
    return _knobs(files, lifted, entity, solver(files))


def _knobs(files: dict[str, bytes], lifted: Lifted, entity: Entity | None, tol: dict) -> dict:
    """``knobs`` on the bundle's files as ``members`` read them, with the run's ``solver`` settings."""
    entity = entity or (lambda kind, protein, psite: None)
    omitted = list(lifted.omitted)
    if "tables/parameters.parquet" not in files:
        omitted.append({"what": "set a fitted parameter", "why": "the bundle has no tables/parameters.parquet"})
    fit = fitted(_rows(files, "tables/parameters.parquet"))
    ids = _petab_ids(files)
    parameters = []
    for r in fit:
        pid = ids.get(r["name"])
        pid = pid if pid in lifted.constants else None
        reaction = _reaction(pid, lifted)
        parameters.append({"id": r["name"], "sbml_id": pid, "layer": _layer(r, reaction), "used": reaction is not None,
                           "label": r.get("label"), "group": r.get("group"), "unit": r.get("unit"),
                           "value": r.get("value"), "lower": r.get("lower"), "upper": r.get("upper"),
                           "status": r.get("status"), "identifiability_label": r.get("identifiability_label"),
                           "profile_lower": r.get("profile_lower"), "profile_upper": r.get("profile_upper")})
    # a parameter no reaction uses (a gene's dephosphorylation rate, with no site) takes its group's layer
    for p in parameters:
        if p["layer"] is None:
            same = {q["layer"] for q in parameters if q["group"] is not None and q["group"] == p["group"]} - {None}
            p["layer"] = same.pop() if len(same) == 1 else None
    states = sorted(_rows(files, "tables/state_index.parquet"), key=lambda r: r["index"])
    genes = sorted({r["protein"] for r in states if r.get("protein")})
    sites = [{"id": r["state"], "gene": r["protein"], "label": r.get("psite")} for r in states
             if LAYERS.get(str(r.get("layer")).lower()) == "phospho"]
    names = sorted(set(lifted.kinases) | {r["kinase"] for r in fit if r.get("kinase")})
    none = dict.fromkeys(("inh", "ton", "toff", "pulse_toff", "pulse_tau"))
    kinases = []
    for k in names:
        own = lifted.kinases.get(k) or {}
        ck = own.get("ck") or (ident("ck", k) if ident("ck", k) in lifted.constants else None)
        kinases.append({"id": k, "label": None, "ck": ck, **{f: own.get(f, none[f]) for f in none}})
    species = []
    selectable = set(lifted.species) | set(lifted.rules)

    def state(sbml: str | None, kind: str, entity_id: str | None) -> None:
        if sbml in selectable:
            species.append({"sbml_id": sbml, "kind": kind, "entity_id": entity_id})

    for k in names:
        own = lifted.kinases.get(k) or {}
        # its activity Kt_K (c_k times its drive), else the drive K_K itself
        activity = ident("Kt", k) if ident("Kt", k) in lifted.rules else ident("K", k)
        state(own.get("activity") or activity, "kinase", entity("protein", k, None))
    for s in sites:
        state(ident("X", s["gene"], s["label"]) if s["label"] else ident("X", s["id"]), "site",
              entity("ptm_site", s["gene"], s["label"]))
    for t, driver in lifted.tfs.items():
        state(driver, "tf", entity("protein", t, None))
    for g in genes:
        state(ident("R", g), "mrna", entity("transcript", g, None))
    for g in genes:
        state(ident("Ptotal", g) if ident("Ptotal", g) in lifted.rules else ident("P", g), "protein",
              entity("protein", g, None))
    reaction_pairs, unpaired = pairs(lifted.reactions)
    trajectories = fitted(_rows(files, "tables/trajectories.parquet"))
    manifest = json.loads(files["manifest.json"]) if "manifest.json" in files else {}
    unit = next((c.get("unit") for f in manifest.get("files", []) if f.get("table") == "trajectories"
                 for c in f.get("columns", []) if c.get("name") == "time"), None)
    return {"parameters": parameters,
            "kinases": kinases,
            "genes": [{"id": g, "label": None, "A": ident("A", g) if ident("A", g) in lifted.constants else None}
                      for g in genes],
            "sites": sites, "edges": lifted.edges, "species": species, "omitted": omitted,
            "reaction_pairs": reaction_pairs, "unpaired": unpaired,
            "t_end": max((float(r["time"]) for r in trajectories), default=None),
            "measured_times": sorted({float(r["time"]) for r in trajectories if r.get("role") == "observed"}),
            "time_unit": unit or lifted.time_unit,
            "solver": {"atol": tol["atol"], "rtol": tol["rtol"], "max_steps": tol["max_steps"], "from": tol["from"]}}


# ------------------------------------------------------------------ simulation and parity
def selection(layer: str, role: str | None, protein: str, psite: str | None) -> str | None:
    """The SBML id whose value a stored trajectory holds, as PhosKinTime's SBML writes the layers (``sid``): a site's
    form ``X_<protein>_<site>``, a protein's total ``Ptotal_<protein>``, an mRNA ``R_<protein>``, and an mRNA the model
    reads as data (role "prescribed": a TF's data drive) ``TFD_<protein>``. None for any other layer."""
    kind = LAYERS.get(str(layer).lower())
    if kind == "phospho":
        return ident("X", protein, psite) if psite else None
    if kind == "protein":
        return ident("Ptotal", protein)
    if kind == "mrna":
        return ident("TFD", protein) if role == "prescribed" else ident("R", protein)
    return None


def tolerances(tol: dict) -> tuple[float, float, str]:
    """(atol, rtol, where each comes from): the run's own, else sbmlsim-core's defaults."""
    atol = tol["atol"] if tol.get("atol") is not None else SBMLSIM_DEFAULTS["atol"]
    rtol = tol["rtol"] if tol.get("rtol") is not None else SBMLSIM_DEFAULTS["rtol"]
    where = []
    for name in ("atol", "rtol"):
        source = (tol.get("from") or {}).get(name)
        where.append(f"{name} {source}" if source else f"{name} {SBMLSIM_DEFAULTS[name]!r}: {ENGINE}'s default (the "
                     "run's config_resolved.yaml states none)")
    return atol, rtol, "; ".join(where)


def request(times, tol: dict, values: dict | None = None, selections: list[str] | None = None) -> dict:
    """The simulation compile-model.mjs runs: from t = 0 to the last of ``times``, with the run's tolerances (or
    sbmlsim-core's defaults), ``values`` set before the start and the ``selections`` (None: every one)."""
    atol, rtol, _ = tolerances(tol)
    return {"times": sorted({float(t) for t in times}),
            "preinit": [[k, float(v)] for k, v in (values or {}).items()],
            "selections": selections,
            "settings": {"relative_tolerance": rtol, "absolute_tolerance": {"scalar": atol},
                         "maximum_num_steps": int(tol.get("max_steps") or MAX_STEPS), "maximum_time_step": 0,
                         "initial_time_step": 0, "stiff": True, "linear_solver": "auto", "jacobian": "auto"}}


def simulate(lifted: Path, outdir: Path, req: dict | None, node: str | None = "auto") -> dict:
    """Compile ``lifted`` into ``outdir``/model.wasm and model.json with compile-model.mjs and, with a request, simulate
    it: ``{compiler, columns, rows}``. Raises EngineMissing without Node.js or sbmlsim-core, EngineError otherwise."""
    exe = shutil.which("node") if node == "auto" else node
    if exe is None:
        raise EngineMissing("Node.js was not found, and the gather compiles each run's model with sbmlsim-core in "
                            "Node (docs/atlas/building.md)")
    args = [exe, str(SCRIPT), str(lifted), str(outdir), *(["-"] if req is not None else [])]
    try:
        proc = subprocess.run(args, input=json.dumps(req) if req is not None else None, capture_output=True,
                              text=True, timeout=1800, check=False)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise EngineMissing(f"Node.js could not run compile-model.mjs ({type(error).__name__})") from None
    if proc.returncode != 0:
        line = next((s.strip() for s in proc.stderr.splitlines() if s.strip()), f"exit code {proc.returncode}")
        line = shorten_home(line.removeprefix("compile-model: "))[:500]
        raise (EngineMissing if proc.returncode == 3 else EngineError)(line)
    return json.loads(proc.stdout) if req is not None else {}


def _finite(x) -> bool:
    return isinstance(x, (int, float)) and math.isfinite(x)


def parity(sim: dict, stored, atol: float, rtol: float, *, layers: list[dict] | None = None,
           factor: float = FACTOR) -> dict:
    """``parity.json``: the simulated fitted scenario (``{columns, rows}`` of compile-model.mjs) against the stored
    trajectories (``tables/trajectories.parquet``: scenario "fit", sample "best", no condition). ``layers`` is the
    bundle manifest's: a layer in fold change over a baseline time is compared as sim(t) / sim(baseline); without
    ``layers`` the values are compared as they are. Every compared point must have |sim - stored| <= factor * (atol +
    rtol * |stored|); a stored point that cannot be compared keeps the run from reproducing."""
    rows = stored.to_pylist() if hasattr(stored, "to_pylist") else list(stored)
    col = {c: i for i, c in enumerate(sim["columns"])}
    at = {float(r[0]): r for r in sim["rows"]}
    scales = None if layers is None else {str(spec.get("id")): spec for spec in layers}
    points: dict[tuple, dict[float, float]] = {}
    missing = set()
    for r in fitted(rows):
        key = (r["layer"], r["protein"], r.get("psite"), r.get("role"))
        if not _finite(r.get("value_pred")):
            missing.add((*key, float(r["time"])))
            continue
        points.setdefault(key, {}).setdefault(float(r["time"]), float(r["value_pred"]))
    out = {"reproduces": False, "max_abs_diff": None, "n_compared": 0, "n_failed": 0, "n_missing": len(missing),
           "n_unmatched": 0, "atol": atol, "rtol": rtol, "factor": factor, "rule": RULE, "reason": None,
           "worst": None, "series": [], "unmatched": []}
    worst = None
    for key in sorted(points, key=lambda k: tuple("" if x is None else str(x) for x in k)):
        layer, protein, psite, role = key
        times = points[key]
        sid = selection(layer, role, protein, psite)
        why, base, scale = None, None, "as stored"
        if sid is None:
            why = f"the atlas does not know which state of the model layer {layer} is"
        elif sid not in col:
            why = f"the compiled model has no {sid}"
        elif scales is not None:
            spec = scales.get(str(layer))
            fold = (spec or {}).get("fold_change_baseline") or {}
            if spec is None:
                why = f"the bundle's manifest does not state the scale of layer {layer}"
            elif spec.get("unit") == "fold change":
                if fold.get("method") != "baseline_time" or not _finite(fold.get("time")):
                    why = f"layer {layer} is a fold change over {fold.get('method')!r}; the atlas reproduces only " \
                          "baseline_time"
                elif float(fold["time"]) not in at or not _finite(at[float(fold["time"])][col[sid]]) \
                        or at[float(fold["time"])][col[sid]] == 0:
                    why = f"{sid} has no value other than 0 at the baseline time {fold['time']!r}"
                else:
                    base, scale = at[float(fold["time"])][col[sid]], f"fold change over t = {float(fold['time']):g}"
        if why is None and any(t not in at for t in times):
            why = "the simulation does not have every stored time"
        if why is not None:
            out["n_unmatched"] += len(times)
            out["unmatched"].append({"layer": layer, "protein": protein, "psite": psite, "role": role, "n": len(times),
                                     "why": why})
            continue
        n_failed, largest = 0, 0.0
        for t, want in sorted(times.items()):
            got = at[t][col[sid]]
            value = (got / base if base is not None else got) if _finite(got) else math.nan
            diff = abs(value - want)
            bound = factor * (atol + rtol * abs(want))
            out["n_compared"] += 1
            if not diff <= bound:
                n_failed += 1
            if not math.isfinite(diff) or diff > largest:
                largest = diff
            if worst is None or not diff <= worst["diff"]:
                worst = {"layer": layer, "protein": protein, "psite": psite, "role": role, "time": t, "sim": value,
                         "stored": want, "diff": diff, "bound": bound}
        out["n_failed"] += n_failed
        out["series"].append({"layer": layer, "protein": protein, "psite": psite, "role": role, "sbml_id": sid,
                              "scale": scale, "n": len(times), "n_failed": n_failed, "max_abs_diff": largest})
    out["worst"] = worst
    out["max_abs_diff"] = None if worst is None else worst["diff"]
    if out["n_compared"] == 0:
        out["reason"] = "no stored trajectory point of the fitted scenario could be compared" + (
            f": {out['unmatched'][0]['why']}" if out["unmatched"] else "")
    elif out["n_unmatched"]:
        first = out["unmatched"][0]
        out["reason"] = (f"{out['n_unmatched']} stored points could not be compared (first: {first['layer']} "
                         f"{first['protein']} {first['psite'] or ''}: {first['why']})").replace("  ", " ")
    elif out["n_failed"]:
        w = worst
        out["reason"] = (f"{out['n_failed']} of {out['n_compared']} points differ from the stored trajectories by more "
                         f"than {factor:g} * (atol + rtol * |stored|); the largest difference is {w['diff']:.3g} "
                         f"({w['layer']} {w['protein']} {w['psite'] or ''} at t = {w['time']:g})").replace("  ", " ")
    out["reproduces"] = out["reason"] is None
    return out


def _failed(reason: str, atol: float, rtol: float) -> dict:
    return {"reproduces": False, "max_abs_diff": None, "n_compared": 0, "n_failed": 0, "n_missing": 0,
            "n_unmatched": 0, "atol": atol, "rtol": rtol, "factor": FACTOR, "rule": RULE, "reason": reason,
            "worst": None, "series": [], "unmatched": []}


def _warn(message: str) -> None:
    print(f"warning: {message}", file=sys.stderr)


#: the label of σ (atlas-build's precompute writes engine/sigma.json under it; atlas/FORMAT.md)
SIGMA_LABEL = "σ, opposite reactions paired (computed by the atlas)"
#: written next to model.json from the parity simulation, and kept only with it
FLUX_FILES = ("fitted-fluxes.f64", "fluxes.json")
FLUXES_FORMAT = "chronosptm-atlas-fluxes/1"


def write_fluxes(dst: Path, sim: dict, reactions: list[str], atol: float, rtol: float) -> None:
    """``dst``/fitted-fluxes.f64 and fluxes.json: the rate of every reaction of the fitted model at the times of the
    parity simulation (``sim``, compile-model.mjs's ``{columns, rows}``), float64 little-endian, row-major, one row per
    time, the columns ``time`` and the reactions in the order of listOfReactions (those the simulation reports); a
    value the simulation did not give (null) is NaN. The units are model.json's."""
    col = {c: i for i, c in enumerate(sim["columns"])}
    columns = ["time", *(r for r in reactions if r in col)]
    values = [math.nan if row[col[c]] is None else float(row[col[c]]) for row in sim["rows"] for c in columns]
    (dst / FLUX_FILES[0]).write_bytes(struct.pack(f"<{len(values)}d", *values))
    description = json.loads((dst / "model.json").read_text()) if (dst / "model.json").is_file() else {}
    units = description.get("units") or {}
    write_json(dst / FLUX_FILES[1], {
        "format": FLUXES_FORMAT, "kind": f"simulated by the atlas ({ENGINE})",
        "what": "the rate of every reaction of the fitted model at the times of the parity simulation (parity.json)",
        "file": FLUX_FILES[0], "dtype": "float64, little-endian",
        "layout": "row-major: one row per time, the columns in order; NaN where the simulation gave no value",
        "columns": columns, "rows": len(sim["rows"]),
        "units": [description.get("time_unit") if c == "time" else units.get(c) for c in columns],
        "atol": atol, "rtol": rtol})


def build(bundle: Path, dst: Path, *, entity: Entity | None = None, node: str | None = "auto",
          warn: Callable[[str], None] = _warn) -> dict | None:
    """Write ``dst``/{lifted.xml, model.wasm, model.json, knobs.json, parity.json, fitted-fluxes.f64, fluxes.json}
    for a run's bundle and return its parity; None (and nothing written) when the bundle holds no fitted SBML. The
    bundle is read once. The parity simulation also reports the rate of every reaction (``write_fluxes``).

    ``model.wasm``, ``model.json`` and the fluxes are kept only when the compiled model reproduces the run
    (``reproduces``): a model that cannot be lifted, compiled, simulated or compared, or that differs from the stored
    trajectories, gets knobs.json, parity.json with the reason, and lifted.xml if it was lifted, and nothing the
    browser could run. Node.js or sbmlsim-core missing is also ``warn``ed, in one line."""
    files = members(bundle)
    sbml = files.get("provenance/model/model.xml")
    if sbml is None:
        return None
    dst.mkdir(parents=True)
    tol = solver(files)
    atol, rtol, where = tolerances(tol)
    reason = None
    try:
        text, lifted = lift(sbml.decode("utf-8"), *matrices(files))
        (dst / "lifted.xml").write_bytes(text.encode("utf-8"))
    except Exception as error:  # noqa: BLE001 -- any model the atlas cannot lift: no knobs, and the reason
        lifted = describe(sbml.decode("utf-8", errors="replace"))
        reason = shorten_home(f"the atlas could not lift the run's SBML: {error}")[:500]
    write_json(dst / "knobs.json", _knobs(files, lifted, entity, tol))
    stored, fit = None, []
    if "tables/trajectories.parquet" in files:
        import pyarrow.parquet as pq

        stored = pq.read_table(io.BytesIO(files["tables/trajectories.parquet"]))
        fit = fitted(stored.to_pylist())
    manifest = json.loads(files["manifest.json"]) if "manifest.json" in files else {}
    layers = manifest.get("layers")
    if reason is None and stored is None:
        reason = "the bundle has no tables/trajectories.parquet, so nothing could be compared"
    elif reason is None and not fit:
        reason = ("the bundle's tables/trajectories.parquet has no row of the fit (scenario fit, sample best, no "
                  "condition), so nothing could be compared")
    result = None
    if reason is None:
        baselines = {float(b["time"]) for spec in layers or [] for b in [spec.get("fold_change_baseline") or {}]
                     if _finite(b.get("time"))}
        wanted = sorted({selection(r["layer"], r.get("role"), r["protein"], r.get("psite")) for r in fit} - {None})
        reactions = [r["id"] for r in lifted.reactions if r.get("id") and r["id"] not in wanted]
        req = request({float(r["time"]) for r in fit} | baselines, tol, selections=[*wanted, *reactions])
        try:
            sim = simulate(dst / "lifted.xml", dst, req, node)
            result = parity(sim, stored, atol, rtol, layers=layers)
            result["compiler"] = sim.get("compiler")
            write_fluxes(dst, sim, [r["id"] for r in lifted.reactions if r.get("id")], atol, rtol)
        except EngineMissing as error:
            reason = str(error)
            warn(f"no compiled model: {reason}")
        except EngineError as error:
            reason = f"sbmlsim-core could not compile or simulate the lifted model: {error}"
    if result is None:
        result = _failed(reason, atol, rtol)
    if not result["reproduces"]:
        for name in ("model.wasm", "model.json", *FLUX_FILES):
            (dst / name).unlink(missing_ok=True)
    result.update({"engine": ENGINE, "tolerances": where, "settings": request((), tol)["settings"],
                   "compared": "the bundle's tables/trajectories.parquet (scenario fit, sample best, no condition), "
                               "a layer in fold change as sim(t) / sim(baseline time) of the bundle's manifest"})
    write_json(dst / "parity.json", result)
    return result
