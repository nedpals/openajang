"""Shared OpenAjang conformance suite and extension profile tests."""

from __future__ import annotations

import copy
import json
import re
from datetime import datetime
from pathlib import Path
from typing import Any

import jsonschema
import pytest

from openajang import (
    OpenAjangDiscoveryError,
    OpenAjangValidationError,
    classify_event_timing,
    classify_pricing,
    compare_event_revisions,
    event_action_policy,
    is_valid_language_tag,
    parse_event,
    parse_json_strict,
    registration_action,
    validate,
    validate_for_consumer,
    validate_safe,
)
from openajang.adapters import to_icalendar, to_jscalendar, to_schema_org
from openajang.discovery import discover_openajang_url, normalize_discovery_url

ROOT = Path(__file__).resolve().parents[3]
CONFORMANCE = ROOT / "tests" / "conformance"
BASELINE = json.loads(
    (ROOT / "examples" / "pycon-davao-2026.openajang.json").read_text(encoding="utf-8")
)


def _load_suite(name: str) -> Any:
    return json.loads((CONFORMANCE / name).read_text(encoding="utf-8"))


def _apply_patch(
    base: dict[str, Any],
    changes: dict[str, Any] | None = None,
    omit: list[str] | None = None,
) -> dict[str, Any]:
    obj = copy.deepcopy(base)
    if omit:
        for dotted in omit:
            parts = dotted.split(".")
            cur: Any = obj
            for key in parts[:-1]:
                if cur is None or not isinstance(cur, dict):
                    break
                cur = cur.get(key)
            if isinstance(cur, dict):
                cur.pop(parts[-1], None)
    if changes:
        for dotted, value in changes.items():
            parts = dotted.split(".")
            cur = obj
            for key in parts[:-1]:
                cur = cur[key]
            cur[parts[-1]] = copy.deepcopy(value)
    return obj


def _get_pointer(root: Any, pointer: str) -> tuple[bool, Any]:
    if pointer == "":
        return True, root
    parts = [
        p.replace("~1", "/").replace("~0", "~")
        for p in pointer[1:].split("/")
    ]
    cur = root
    for part in parts:
        if cur is None:
            return False, None
        if isinstance(cur, list):
            try:
                idx = int(part)
            except ValueError:
                return False, None
            if idx < 0 or idx >= len(cur):
                return False, None
            cur = cur[idx]
        elif isinstance(cur, dict) and part in cur:
            cur = cur[part]
        else:
            return False, None
    return True, cur


def _assert_code_paths(
    actual: tuple[Any, ...] | list[Any],
    expected: list[dict[str, str]],
    match: str = "exact",
) -> None:
    actual_pairs = sorted(f"{d.code} {d.path}" for d in actual)
    expected_pairs = sorted(f"{e['code']} {e['path']}" for e in expected)
    if match == "exact":
        assert actual_pairs == expected_pairs
    else:
        for pair in expected_pairs:
            assert pair in actual_pairs, f'Expected "{pair}" in {actual_pairs}'


def _parse_now(value: str | None) -> datetime | float:
    if value is None:
        return float("nan")
    return datetime.fromisoformat(value)


def _format_diagnostics(diags: tuple[Any, ...]) -> list[dict[str, Any]]:
    return [{"code": d.code, "path": d.path, "message": d.message} for d in diags]


# 1. cases.json
_CASES = _load_suite("cases.json")


@pytest.mark.parametrize("fixture", _CASES, ids=lambda f: f["name"])
def test_conformance_cases(fixture: dict[str, Any]) -> None:
    accepted = False
    try:
        if "raw" in fixture:
            event = parse_json_strict(fixture["raw"])
            if "changes" in fixture:
                for dotted, value in fixture["changes"].items():
                    parts = dotted.split(".")
                    cur: Any = event
                    for key in parts[:-1]:
                        cur = cur[key]
                    cur[parts[-1]] = value
        else:
            event = _apply_patch(BASELINE, fixture.get("changes"))
        validate(event)
        accepted = True
    except OpenAjangValidationError:
        pass
    assert accepted == fixture["valid"]


# 2. diagnostics.json
_DIAGNOSTICS = _load_suite("diagnostics.json")["cases"]


@pytest.mark.parametrize("case", _DIAGNOSTICS, ids=lambda c: c["name"])
def test_diagnostics(case: dict[str, Any]) -> None:
    mode = case["mode"]
    if mode in ("strict", "both"):
        res = validate_safe(copy.deepcopy(case["input"]))
        assert res.valid == case["expectedValid"]
        if "expectedErrors" in case:
            _assert_code_paths(
                res.errors, case["expectedErrors"], case.get("errorMatch", "exact")
            )
        if "expectedErrorAnyOf" in case:
            actual_pairs = [f"{d.code} {d.path}" for d in res.errors]
            assert any(
                f"{e['code']} {e['path']}" in actual_pairs
                for e in case["expectedErrorAnyOf"]
            ), f"Expected one of {case['expectedErrorAnyOf']} in {actual_pairs}"
        for prefix in case.get("forbiddenErrorPrefixes", []):
            assert not any(
                d.code.startswith(prefix) for d in res.errors
            ), f'Did not expect error starting with "{prefix}"'

    if mode in ("consumer", "both"):
        res_c = validate_for_consumer(copy.deepcopy(case["input"]))
        assert res_c.valid == case["expectedValid"]
        if "expectedErrors" in case:
            _assert_code_paths(
                res_c.errors, case["expectedErrors"], case.get("errorMatch", "exact")
            )
        if "expectedErrorAnyOf" in case:
            actual_pairs = [f"{d.code} {d.path}" for d in res_c.errors]
            assert any(
                f"{e['code']} {e['path']}" in actual_pairs
                for e in case["expectedErrorAnyOf"]
            ), f"Expected one of {case['expectedErrorAnyOf']} in {actual_pairs}"
        if "expectedWarnings" in case:
            _assert_code_paths(
                res_c.warnings,
                case["expectedWarnings"],
                case.get("warningMatch", "exact"),
            )


# 3. consumer-validation.json
_CONSUMER_SUITE = _load_suite("consumer-validation.json")


@pytest.mark.parametrize(
    "case",
    _CONSUMER_SUITE["validateForConsumer"],
    ids=lambda c: c["name"],
)
def test_validate_for_consumer(case: dict[str, Any]) -> None:
    if "rawInput" in case:
        inp = copy.deepcopy(case["rawInput"])
    else:
        inp = _apply_patch(
            _CONSUMER_SUITE["baseline"], case.get("changes"), case.get("omit")
        )
    snapshot = copy.deepcopy(inp) if case.get("checkInputUnchanged") else None
    res = validate_for_consumer(inp)
    if case.get("checkInputUnchanged"):
        assert inp == snapshot
    assert res.valid == case["expectedValid"]
    if "expectedErrors" in case:
        assert _format_diagnostics(res.errors) == case["expectedErrors"]
    for code in case.get("expectedErrorCodes", []):
        assert any(d.code == code for d in res.errors), f'Expected error code "{code}"'
    for ptr in case.get("assertAbsentPaths", []):
        found, _ = _get_pointer(res.event, ptr)
        assert not found, f"Expected {ptr} to be absent"
    for ptr, expected in case.get("assertValues", {}).items():
        found, value = _get_pointer(res.event, ptr)
        assert found, f"Expected {ptr} to exist"
        assert value == expected, f"Mismatch at {ptr}"
    if "expectedWarnings" in case:
        _assert_code_paths(
            res.warnings,
            case["expectedWarnings"],
            case.get("warningMatch", "exact"),
        )
    for code in case.get("forbiddenWarningCodes", []):
        assert not any(
            w.code == code for w in res.warnings
        ), f'Did not expect warning "{code}"'
    for fw in case.get("forbiddenWarningPaths", []):
        assert not any(
            w.code == fw["code"] and w.path == fw["path"] for w in res.warnings
        ), f'Did not expect warning "{fw["code"]}" at "{fw["path"]}"'


@pytest.mark.parametrize(
    "case",
    _CONSUMER_SUITE["parseEvent"],
    ids=lambda c: c["name"],
)
def test_parse_event(case: dict[str, Any]) -> None:
    if "rawString" in case:
        inp: Any = case["rawString"]
    else:
        obj = _apply_patch(
            _CONSUMER_SUITE["baseline"], case.get("changes"), case.get("omit")
        )
        inp = json.dumps(obj) if case.get("inputType") == "json" else obj

    res = parse_event(inp, mode=case["mode"])
    assert res.valid == case["expectedValid"]
    if "expectedErrors" in case:
        assert _format_diagnostics(res.errors) == case["expectedErrors"]
    for code in case.get("expectedErrorCodes", []):
        assert any(d.code == code for d in res.errors), f'Expected error code "{code}"'
    if "expectedWarnings" in case:
        _assert_code_paths(
            res.warnings,
            case["expectedWarnings"],
            case.get("warningMatch", "exact"),
        )
    for ptr in case.get("assertAbsentPaths", []):
        found, _ = _get_pointer(res.event, ptr)
        assert not found, f"Expected {ptr} to be absent"
    for ptr, expected in case.get("assertValues", {}).items():
        found, value = _get_pointer(res.event, ptr)
        assert found, f"Expected {ptr} to exist"
        assert value == expected, f"Mismatch at {ptr}"


# 4. policy.json
_POLICY_SUITE = _load_suite("policy.json")


@pytest.mark.parametrize(
    "case",
    _POLICY_SUITE["classifyPricing"],
    ids=lambda c: c["name"],
)
def test_policy_classify_pricing(case: dict[str, Any]) -> None:
    event = _apply_patch(
        _POLICY_SUITE["baseline"], case.get("changes"), case.get("omit")
    )
    assert classify_pricing(event) == case["expected"]


@pytest.mark.parametrize(
    "case",
    _POLICY_SUITE["classifyEventTiming"],
    ids=lambda c: c["name"],
)
def test_policy_classify_event_timing(case: dict[str, Any]) -> None:
    event = _apply_patch(
        _POLICY_SUITE["baseline"], case.get("changes"), case.get("omit")
    )
    now = _parse_now(case["now"])
    assert classify_event_timing(event, now) == case["expected"]


@pytest.mark.parametrize(
    "case",
    _POLICY_SUITE["registrationAction"],
    ids=lambda c: c["name"],
)
def test_policy_registration_action(case: dict[str, Any]) -> None:
    event = _apply_patch(
        _POLICY_SUITE["baseline"], case.get("changes"), case.get("omit")
    )
    act = registration_action(event)
    assert (act.label if act is not None else None) == case["expectedLabel"]


@pytest.mark.parametrize(
    "case",
    _POLICY_SUITE["eventActionPolicy"],
    ids=lambda c: c["name"],
)
def test_policy_event_action_policy(case: dict[str, Any]) -> None:
    event = _apply_patch(
        _POLICY_SUITE["baseline"], case.get("changes"), case.get("omit")
    )
    now = _parse_now(case["now"])
    policy = event_action_policy(event, now=now, freshness=case["freshness"])
    actual = {
        "action": None
        if policy.action is None
        else {"label": policy.action.label, "url": policy.action.url},
        "displayState": policy.display_state,
        "allowActivePrompts": policy.allow_active_prompts,
        "cautious": policy.cautious,
        "timing": policy.timing,
    }
    assert actual == case["expected"]


# 5. revisions.json
_REVISIONS = _load_suite("revisions.json")["cases"]


@pytest.mark.parametrize("case", _REVISIONS, ids=lambda c: c["name"])
def test_revisions(case: dict[str, Any]) -> None:
    res = compare_event_revisions(case["previous"], case["next"])
    actual = {
        "sameId": res.same_id,
        "changed": res.changed,
        "impact": res.impact,
        "changedFields": list(res.changed_fields),
        "staleUpdatedAt": res.stale_updated_at,
    }
    assert actual == case["expected"]


# 6. adapters.json
_ADAPTERS_SUITE = _load_suite("adapters.json")


@pytest.mark.parametrize(
    "case",
    _ADAPTERS_SUITE["schemaOrg"],
    ids=lambda c: c["name"],
)
def test_adapters_schema_org(case: dict[str, Any]) -> None:
    event = _apply_patch(
        _ADAPTERS_SUITE["baseline"], case.get("changes"), case.get("omit")
    )
    converted = to_schema_org(event)
    for ptr, expected in case.get("assertValues", {}).items():
        found, value = _get_pointer(converted.result, ptr)
        assert found, f"Expected {ptr} to exist"
        assert value == expected, f"Mismatch at {ptr}"
    for ptr, substring in case.get("assertContains", {}).items():
        found, value = _get_pointer(converted.result, ptr)
        assert found, f"Expected {ptr} to exist"
        assert substring in str(value), f'Expected {ptr} to include "{substring}"'
    for ptr in case.get("assertAbsentPaths", []):
        found, _ = _get_pointer(converted.result, ptr)
        assert not found, f"Expected {ptr} to be absent"
    for needle in case.get("diagnosticsInclude", []):
        assert any(
            needle in d for d in converted.diagnostics
        ), f'Expected diagnostic containing "{needle}" in {converted.diagnostics}'


@pytest.mark.parametrize(
    "case",
    _ADAPTERS_SUITE["jsCalendar"],
    ids=lambda c: c["name"],
)
def test_adapters_jscalendar(case: dict[str, Any]) -> None:
    event = _apply_patch(
        _ADAPTERS_SUITE["baseline"], case.get("changes"), case.get("omit")
    )
    converted = to_jscalendar(event)
    if case.get("expectDeclined"):
        assert converted.result is None
    else:
        assert converted.result is not None, "; ".join(converted.diagnostics)
        for ptr, expected in case.get("assertValues", {}).items():
            found, value = _get_pointer(converted.result, ptr)
            assert found, f"Expected {ptr} to exist"
            assert value == expected, f"Mismatch at {ptr}"
        for ptr, substring in case.get("assertContains", {}).items():
            found, value = _get_pointer(converted.result, ptr)
            assert found, f"Expected {ptr} to exist"
            assert substring in str(value), f'Expected {ptr} to include "{substring}"'
        for ptr in case.get("assertAbsentPaths", []):
            found, _ = _get_pointer(converted.result, ptr)
            assert not found, f"Expected {ptr} to be absent"
    for needle in case.get("diagnosticsInclude", []):
        assert any(
            needle in d for d in converted.diagnostics
        ), f'Expected diagnostic containing "{needle}" in {converted.diagnostics}'


@pytest.mark.parametrize(
    "case",
    _ADAPTERS_SUITE["iCalendar"],
    ids=lambda c: c["name"],
)
def test_adapters_icalendar(case: dict[str, Any]) -> None:
    event = _apply_patch(
        _ADAPTERS_SUITE["baseline"], case.get("changes"), case.get("omit")
    )
    opts = case.get("options") or {}
    converted = to_icalendar(event, sequence=opts.get("sequence"))
    if case.get("expectDeclined"):
        assert converted.result is None
    else:
        assert converted.result is not None, "; ".join(converted.diagnostics)
        lines = converted.result.split("\r\n")
        if "maxLineBytes" in case:
            for line in lines:
                assert len(line.encode("utf-8")) <= case["maxLineBytes"], line
        for expected_line in case.get("containsLines", []):
            assert expected_line in lines, f'Expected line "{expected_line}" in ICS output'
        for prefix in case.get("forbidPrefixes", []):
            assert not any(
                line.startswith(prefix) for line in lines
            ), f'Did not expect line starting with "{prefix}"'
        if "forbidSubstring" in case:
            assert case["forbidSubstring"] not in converted.result
    for needle in case.get("diagnosticsInclude", []):
        assert any(
            needle in d for d in converted.diagnostics
        ), f'Expected diagnostic containing "{needle}" in {converted.diagnostics}'


def test_adapters_icalendar_example_fixtures() -> None:
    cfg = _ADAPTERS_SUITE["exampleIcsFixtures"]
    examples_dir = ROOT / cfg["examplesDir"]
    generated_dir = ROOT / cfg["generatedDir"]
    files = sorted(examples_dir.glob("*.openajang.json"))
    produced = 0
    for path in files:
        event = parse_json_strict(path.read_text(encoding="utf-8"))
        converted = to_icalendar(event)
        fixture_path = generated_dir / path.name.replace(".openajang.json", ".ics")
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", event["starts_at"]):
            assert converted.result is None
            assert not fixture_path.exists()
        else:
            produced += 1
            assert converted.result == fixture_path.read_bytes().decode("utf-8")
    assert produced >= 1


# 7. discovery.json
_DISCOVERY_SUITE = _load_suite("discovery.json")


@pytest.mark.parametrize(
    "case",
    _DISCOVERY_SUITE["normalizeUrl"],
    ids=lambda c: c["name"],
)
def test_discovery_normalize_url(case: dict[str, Any]) -> None:
    if case["valid"]:
        assert normalize_discovery_url(case["input"]) == case["expected"]
    else:
        with pytest.raises(OpenAjangDiscoveryError) as exc_info:
            normalize_discovery_url(case["input"])
        for secret in case.get("forbidInError", []):
            assert secret not in str(exc_info.value), f'Error leaked "{secret}"'


@pytest.mark.parametrize(
    "case",
    _DISCOVERY_SUITE["discover"],
    ids=lambda c: c["name"],
)
def test_discovery_discover(case: dict[str, Any]) -> None:
    if case["valid"]:
        assert discover_openajang_url(case["html"], case["finalUrl"]) == case["expected"]
    else:
        with pytest.raises(OpenAjangDiscoveryError) as exc_info:
            discover_openajang_url(case["html"], case["finalUrl"])
        for secret in case.get("forbidInError", []):
            assert secret not in str(exc_info.value), f'Error leaked "{secret}"'


# 8. Extension profiles (mirroring packages/core/tests/extension-profiles.test.ts)
def _eligibility_extra_rules(value: Any) -> bool:
    if not isinstance(value, dict):
        return False
    min_age = value.get("minimum_age")
    max_age = value.get("maximum_age")
    return min_age is None or max_age is None or max_age >= min_age


def _languages_extra_rules(value: Any) -> bool:
    if not isinstance(value, dict):
        return False
    tags = list(value.get("working") or []) + list(value.get("presentations") or [])
    return all(isinstance(t, str) and is_valid_language_tag(t) for t in tags)


_PROFILES = [
    {
        "key": "org.example:eligibility-v1",
        "dir": ROOT / "extensions" / "org.example-eligibility-v1",
        "extra_rules": _eligibility_extra_rules,
    },
    {
        "key": "openajang:event-languages-unstable",
        "dir": ROOT / "extensions" / "openajang-event-languages-unstable",
        "extra_rules": _languages_extra_rules,
    },
]


def _profile_fixture_params() -> list[tuple[Any, ...]]:
    params = []
    for profile in _PROFILES:
        schema = json.loads((profile["dir"] / "schema.json").read_text(encoding="utf-8"))
        validator = jsonschema.Draft202012Validator(schema)
        fixtures = json.loads((profile["dir"] / "fixtures.json").read_text(encoding="utf-8"))
        for fixture in fixtures:
            params.append(
                pytest.param(
                    profile,
                    validator,
                    fixture,
                    id=f"{profile['key']}:{fixture['name']}",
                )
            )
    return params


@pytest.mark.parametrize("profile,validator,fixture", _profile_fixture_params())
def test_extension_profile_conformance(
    profile: dict[str, Any],
    validator: jsonschema.Draft202012Validator,
    fixture: dict[str, Any],
) -> None:
    accepted = validator.is_valid(fixture["value"]) and profile["extra_rules"](fixture["value"])
    assert accepted == fixture["valid"]


@pytest.mark.parametrize("profile", _PROFILES, ids=lambda p: p["key"])
def test_extension_profile_has_valid_and_invalid_fixtures(profile: dict[str, Any]) -> None:
    fixtures = json.loads((profile["dir"] / "fixtures.json").read_text(encoding="utf-8"))
    assert any(f["valid"] for f in fixtures)
    assert any(not f["valid"] for f in fixtures)


@pytest.mark.parametrize("profile", _PROFILES, ids=lambda p: p["key"])
def test_extension_profile_core_stays_valid(profile: dict[str, Any]) -> None:
    fixtures = json.loads((profile["dir"] / "fixtures.json").read_text(encoding="utf-8"))
    without = copy.deepcopy(BASELINE)
    without.pop("extensions", None)
    validate(without)
    for fixture in fixtures:
        event = copy.deepcopy(without)
        event["extensions"] = {profile["key"]: fixture["value"]}
        validate(event)
        consumer = validate_for_consumer(event)
        assert consumer.valid is True, fixture["name"]
        assert consumer.event is not None
        assert consumer.event["extensions"][profile["key"]] == fixture["value"], fixture["name"]


def test_extension_fallback_cases() -> None:
    cases = json.loads(
        (
            ROOT
            / "extensions"
            / "openajang-event-languages-unstable"
            / "fallback-cases.json"
        ).read_text(encoding="utf-8")
    )
    assert any(c["fallbackAdequate"] for c in cases)
    assert any(not c["fallbackAdequate"] for c in cases)
    for case in cases:
        if "example" in case:
            doc = json.loads((ROOT / case["example"]).read_text(encoding="utf-8"))
        else:
            doc = {**copy.deepcopy(BASELINE), **case["inline"]}
        stripped = copy.deepcopy(doc)
        stripped.pop("extensions", None)
        validate(stripped)
        ext = (doc.get("extensions") or {}).get("openajang:event-languages-unstable") or {}
        declared = {tag for tags in ext.values() for tag in tags}
        adequate = all(
            claim["tag"] in declared and claim["term"] in str(stripped[claim["field"]])
            for claim in case["claims"]
        )
        assert adequate == case["fallbackAdequate"], case["name"]
        if not case["fallbackAdequate"]:
            assert case.get("review"), f"{case['name']} needs a human review note"
