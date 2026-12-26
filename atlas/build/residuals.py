"""The pairing rules of the site's residuals (atlas/web/src/lib/compute/residuals.ts), in Python, for the gather's
runs/distances-input.json. COMPUTED BY THE ATLAS.

A measured value of a run's study is paired with the run's stored fitted value at exactly its time (never
interpolated), entity and condition, on the comparison scale: the same quantity as stored, or a log2 fold change
against log2 of the model's fold change (a value <= 0 has no log2). Only the fitted trajectory is used: scenario
"fit" (or none), the run's best sample, role "observed". Nothing is imputed: a null or a value that is not finite (NaN,
±infinity) on either side is never paired, and every value left out is counted with the reason residuals.ts gives, in
its words and in its order of checks. So every number this module lists is finite, and writing it as JSON changes
nothing.

The two must not drift apart. atlas/tests/fixtures/residuals-pairing.json (invented rows, every reason) is checked
against one expectation by atlas/tests/test_gather.py and atlas/web/tests/unit/compute.test.ts, and
atlas/web/tests/unit/rss.test.ts checks that runs/distances.json of the demo snapshot equals residuals() through the
browser's rssBatch, per entity and in total. Where JavaScript and Python differ (number formatting, rounding, -0 in a
Set) this module does what the JavaScript does.
"""
from __future__ import annotations

import math
import re
from collections import Counter
from dataclasses import dataclass, field
from typing import Any, Callable

#: the study entity kind a PhosKinTime layer is joined to (residuals.ts LAYER_KIND; case as stored)
LAYER_KIND = {"phospho": "ptm_site", "protein": "protein", "rna": "transcript", "mrna": "transcript"}
_MINUTES = {"minutes", "minute", "min", "m"}
_SEPARATORS = re.compile(r"[\s_-]+")

MISSING = "the measured value is null (missing)"
NOT_FINITE = "the measured value is not finite"
NO_VALUE = "the run has no fitted value at this entity, condition and measured time"
NULL = "the run’s value at this time is null"
MODEL_NOT_FINITE = "the run’s value at this time is not finite"
MANY = "the run stores more than one value at this time (not compared)"
NO_LOG2 = "the model value is ≤ 0, so it has no log2"
_ASSUMPTION = ("the model’s fold change and the study’s log2 fold change are relative to the same baseline (the "
               "study’s baseline time); the tools do not state this.")


def js_number(x: Any) -> str:
    """A number as JavaScript's String(x) writes it (the shortest digits that read back, in JavaScript's layout)."""
    x = float(x)
    if math.isnan(x):
        return "NaN"
    if math.isinf(x):
        return "Infinity" if x > 0 else "-Infinity"
    if x == 0:
        return "0"
    if x < 0:
        return "-" + js_number(-x)
    mantissa, _, exponent = repr(x).partition("e")
    whole, _, fraction = mantissa.partition(".")
    digits = whole + fraction
    point = len(whole) + (int(exponent) if exponent else 0)  # the decimal point is after `point` digits
    stripped = digits.lstrip("0")
    point -= len(digits) - len(stripped)
    digits = stripped.rstrip("0")
    k, n = len(digits), point
    if k <= n <= 21:
        return digits + "0" * (n - k)
    if 0 < n <= 21:
        return digits[:n] + "." + digits[n:]
    if -6 < n <= 0:
        return "0." + "0" * -n + digits
    e = n - 1
    head = digits[0] + ("." + digits[1:] if k > 1 else "")
    return f"{head}e{'+' if e >= 0 else '-'}{abs(e)}"


def _js_string(x: Any) -> str:
    """A value in a JavaScript template string."""
    if isinstance(x, bool):
        return "true" if x else "false"
    if isinstance(x, (int, float)):
        return js_number(x)
    return str(x)


def _norm_unit(s: str | None) -> str:
    return _SEPARATORS.sub(" ", (s or "").strip().lower())


def is_minutes(unit: str | None) -> bool:
    return _norm_unit(unit) in _MINUTES


@dataclass(frozen=True)
class Scale:
    ok: bool
    assumption: str | None
    reason: str | None
    convert: Callable[[float], float | None]


def comparison_scale(value_type: str | None, unit: str | None) -> Scale:
    """The scale on which a model value (its unit) is compared with a measured value (its value type)."""
    v, u = _norm_unit(value_type), _norm_unit(unit)
    if v and v == u:
        return Scale(True, None, None, lambda p: p)
    if v in ("log2 fc", "log2 fold change") and u in ("fold change", "fc"):
        return Scale(True, _ASSUMPTION, None, lambda p: math.log2(p) if p > 0 else None)
    vt = "not stated" if value_type is None else value_type
    mu = "not stated" if unit is None else unit
    return Scale(False, None, f"the measured value type ({vt}) and the model unit ({mu}) are not a pair the atlas "
                              "knows how to compare", lambda p: None)


def fitted_trajectories(traj: list[dict]) -> list[dict]:
    """Scenario "fit" (or none) and one sample: "best" when the run has it, else the first sample id in sort order."""
    fit = [t for t in traj if not t.get("scenario") or t.get("scenario") == "fit"]
    ids = list(dict.fromkeys(t.get("sample_id") for t in fit))
    named = sorted(x for x in ids if x is not None)
    pick = "best" if "best" in ids else (named[0] if named else None)
    only = not any(x is not None and x != pick for x in ids)
    return [t for t in fit if t.get("sample_id") == pick or (pick is not None and t.get("sample_id") is None and only)]


def baselines_of(run: dict, study_baseline: Any) -> dict:
    """Per layer the time the run states its fold change is relative to (runs.json layers[].fold_change_baseline),
    and the study's baseline time (studies.parquet baseline_time)."""
    out: dict = {}
    layers = run.get("layers")
    if isinstance(layers, list):
        for layer in layers:
            lid = layer.get("id") if isinstance(layer, dict) else None
            if lid:
                fcb = layer.get("fold_change_baseline")
                out[lid] = fcb.get("time") if isinstance(fcb, dict) else None
    return {"run": out, "study": study_baseline}


def _js_round(x: float) -> float:
    """Math.round: the nearest integer, a half toward +infinity."""
    if not math.isfinite(x):
        return x
    f = math.floor(x)
    return float(f + 1) if x - f >= 0.5 else float(f)


def tkey(t: Any) -> Any:
    """The time key of residuals.ts (rounded to 1e-9; JavaScript reads null as 0); NaN keys are equal there too."""
    x = 0.0 if t is None else float(t)
    k = _js_round(x * 1e9) / 1e9
    return "NaN" if math.isnan(k) else k + 0.0


def _ckey(c: str | None) -> str:
    return "" if c is None else c


@dataclass
class Entity:
    """The paired points of one entity, in measured order, and what was left out."""
    times: list = field(default_factory=list)
    measured: list = field(default_factory=list)
    model: list = field(default_factory=list)
    left_out: Counter = field(default_factory=Counter)


@dataclass
class Pairing:
    entities: dict = field(default_factory=dict)  # (entity_id, entity_kind) -> Entity
    left_out: Counter = field(default_factory=Counter)
    held: set = field(default_factory=set)  # the (entity_id, entity_kind) of the run's fitted, observed states


def _one(r: dict, model: dict, baselines: dict | None) -> tuple[str | None, bool, float | None]:
    """One measured value against the model, in residuals()' order of checks: (why it is left out or None, whether
    it is a pair, the model value on the measured scale or None)."""
    if r.get("value") is None:
        return MISSING, False, None
    if not math.isfinite(r["value"]):
        return NOT_FINITE, False, None
    if not is_minutes(r.get("time_unit")):
        unit = r.get("time_unit")
        return f"the measured time unit is {'not stated' if unit is None else unit}, not minutes", False, None
    m = model.get((r["entity_id"], r["entity_kind"], _ckey(r.get("condition")), tkey(r.get("time"))))
    if m is None:
        return NO_VALUE, False, None
    if not m["vals"] and not m["not_finite"]:
        return NULL, True, None
    if m["not_finite"]:
        return MODEL_NOT_FINITE, True, None
    if len(m["vals"]) > 1:
        return MANY, False, None
    sc = comparison_scale(r.get("value_type"), m["unit"])
    if not sc.ok:
        return sc.reason, False, None
    if sc.assumption and baselines:
        rb, sb = baselines["run"].get(m["layer"]), baselines["study"]
        if rb is not None and sb is not None and rb != sb:
            return (f"the run’s fold change is relative to time {_js_string(rb)}, the study’s log2 fold change to "
                    f"time {_js_string(sb)}"), False, None
    on = sc.convert(m["vals"][0])
    if on is None:
        return NO_LOG2, True, None
    return None, True, on


def pair(run_id: str, study_key: str, measured: list[dict], traj: list[dict], baselines: dict | None = None
         ) -> Pairing:
    """measured − model for one run, as residuals() pairs it. Each paired point is (time, measured, model on the
    measured scale); the model side is None where the stored value is null, is not finite or has no log2 (those are
    left out and counted). A measured value that is null or not finite is not listed (it is counted). `traj` may hold
    other runs' rows: only run_id's are used."""
    model: dict = {}
    for t in fitted_trajectories([x for x in traj if x.get("run_id") == run_id]):
        role = t.get("role")
        if role and role != "observed":
            continue
        entity, layer = t.get("entity_id"), t.get("layer")
        if not entity or not layer or not LAYER_KIND.get(layer):
            continue
        k = (entity, LAYER_KIND[layer], _ckey(t.get("condition")), tkey(t.get("time_min")))
        m = model.setdefault(k, {"vals": [], "not_finite": 0, "unit": t.get("unit"), "layer": layer})
        v = t.get("value_pred")
        if v is None:
            continue
        if not math.isfinite(v):
            m["not_finite"] += 1
        elif v not in m["vals"]:
            m["vals"].append(v + 0.0)  # a JavaScript Set stores -0 as +0
    out = Pairing(held={(e, kind) for e, kind, _, _ in model})
    for r in measured:
        if r.get("study_key") != study_key:
            continue
        e = out.entities.setdefault((r["entity_id"], r["entity_kind"]), Entity())
        reason, paired, on = _one(r, model, baselines)
        if reason is not None:
            out.left_out[reason] += 1
            e.left_out[reason] += 1
        if paired:
            e.times.append(r["time"])
            e.measured.append(r["value"])
            e.model.append(on)
    return out
