"""Package metadata, dataclass immutability, exceptions, and CLI tests."""

from __future__ import annotations

import importlib.metadata
import importlib.resources
import json
import subprocess
import sys
from dataclasses import FrozenInstanceError
from pathlib import Path

import pytest

import openajang
from openajang import (
    ActionDescriptor,
    ConsumerValidationResult,
    ConversionResult,
    Diagnostic,
    EventActionPolicy,
    EventRevisionComparison,
    OpenAjangDiscoveryError,
    OpenAjangError,
    OpenAjangValidationError,
    ValidationResult,
    parse_json_strict,
)
from openajang.adapters import to_icalendar
from openajang.cli import main as cli_main

ROOT = Path(__file__).resolve().parents[3]
EXAMPLE = ROOT / "examples" / "pycon-davao-2026.openajang.json"
TIMED_EXAMPLE = ROOT / "examples" / "devfest-kuala-lumpur-2026.openajang.json"
DATE_ONLY_EXAMPLE = ROOT / "examples" / "chasing-clouds-2026.openajang.json"


def test_package_metadata_and_py_typed() -> None:
    meta = importlib.metadata.metadata("openajang")
    assert meta["Name"] == "openajang"
    assert meta["Version"]
    pkg_files = importlib.resources.files("openajang")
    assert pkg_files.joinpath("py.typed").is_file()


def test_bundled_schema_matches_repo_source() -> None:
    script = ROOT / "packages" / "python" / "scripts" / "sync_schema.py"
    proc = subprocess.run(
        [sys.executable, str(script), "--check"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, proc.stderr or proc.stdout
    bundled = importlib.resources.files("openajang").joinpath("data/event.json").read_bytes()
    repo_schema = (ROOT / "schema" / "0.1" / "event.json").read_bytes()
    assert bundled == repo_schema


def test_dataclasses_are_frozen() -> None:
    diag = Diagnostic(code="test", path="/title", message="msg")
    vr = ValidationResult(valid=True, event=None, errors=(diag,))
    cvr = ConsumerValidationResult(valid=True, event=None, errors=(), warnings=(diag,))
    action = ActionDescriptor(label="Register", url="https://example.org/reg")
    policy = EventActionPolicy(
        action=action,
        display_state="open",
        allow_active_prompts=True,
        cautious=False,
        timing="upcoming",
    )
    rev = EventRevisionComparison(
        same_id=True,
        changed=False,
        impact="none",
        changed_fields=(),
        stale_updated_at=False,
    )
    conv = ConversionResult(result={"ok": True}, diagnostics=("note",))

    for obj, attr, val in [
        (diag, "code", "other"),
        (vr, "valid", False),
        (cvr, "valid", False),
        (action, "label", "Join waitlist"),
        (policy, "cautious", True),
        (rev, "changed", True),
        (conv, "result", None),
    ]:
        with pytest.raises(FrozenInstanceError):
            setattr(obj, attr, val)


def test_exception_hierarchy_and_diagnostics() -> None:
    assert issubclass(OpenAjangError, ValueError)
    assert issubclass(OpenAjangValidationError, OpenAjangError)
    assert issubclass(OpenAjangDiscoveryError, OpenAjangError)
    assert issubclass(OpenAjangDiscoveryError, ValueError)

    default_err = OpenAjangValidationError("boom")
    assert len(default_err.diagnostics) == 1
    assert default_err.diagnostics[0].code == "invalid"
    assert default_err.diagnostics[0].message == "boom"

    diag = Diagnostic(code="required", path="/title", message="missing")
    custom_err = OpenAjangValidationError("missing title", [diag])
    assert custom_err.diagnostics == (diag,)


def test_cli_validate_strict_resilient_json(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert cli_main(["validate", str(EXAMPLE)]) == 0
    captured = capsys.readouterr()
    assert f"PASS {EXAMPLE}" in captured.out

    assert cli_main(["validate", "--json", str(EXAMPLE)]) == 0
    payload = json.loads(capsys.readouterr().out)
    assert len(payload) == 1
    assert payload[0]["valid"] is True
    assert payload[0]["errors"] == []

    sloppy = parse_json_strict(EXAMPLE.read_text(encoding="utf-8"))
    sloppy["summary"] = ""
    sloppy_file = tmp_path / "sloppy.openajang.json"
    sloppy_file.write_text(json.dumps(sloppy), encoding="utf-8")

    assert cli_main(["validate", str(sloppy_file)]) == 1
    capsys.readouterr()

    assert cli_main(["validate", "--resilient", "--json", str(sloppy_file)]) == 0
    resilient_payload = json.loads(capsys.readouterr().out)
    assert resilient_payload[0]["valid"] is True
    assert any(w["code"] == "normalized-empty-optional" for w in resilient_payload[0]["warnings"])


def test_cli_convert_formats_and_output(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    out_so = tmp_path / "out.schemaorg.json"
    assert cli_main(["convert", str(TIMED_EXAMPLE), "--format", "schema-org", "--output", str(out_so)]) == 0
    so_data = json.loads(out_so.read_text(encoding="utf-8"))
    assert so_data["@type"] == "Event"

    out_js = tmp_path / "out.jscalendar.json"
    assert cli_main(["convert", str(TIMED_EXAMPLE), "--format", "jscalendar", "--output", str(out_js)]) == 0
    js_data = json.loads(out_js.read_text(encoding="utf-8"))
    assert js_data["@type"] == "Event"

    out_ics = tmp_path / "out.ics"
    assert (
        cli_main(
            [
                "convert",
                str(TIMED_EXAMPLE),
                "--format",
                "icalendar",
                "--sequence",
                "2",
                "--output",
                str(out_ics),
            ]
        )
        == 0
    )
    ics_text = out_ics.read_bytes().decode("utf-8")
    assert "BEGIN:VCALENDAR\r\n" in ics_text
    assert "SEQUENCE:2\r\n" in ics_text

    # Declined conversion exits 1
    capsys.readouterr()
    assert cli_main(["convert", str(DATE_ONLY_EXAMPLE), "--format", "icalendar"]) == 1
    assert "Declined" in capsys.readouterr().err


def test_python_module_entrypoint() -> None:
    proc = subprocess.run(
        [sys.executable, "-m", "openajang", "validate", str(EXAMPLE)],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, proc.stderr
    assert f"PASS {EXAMPLE}" in proc.stdout


def test_tools_openajang_shim_validate() -> None:
    proc = subprocess.run(
        [sys.executable, str(ROOT / "tools" / "openajang.py"), "validate", str(EXAMPLE)],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, proc.stderr
    assert f"PASS {EXAMPLE}" in proc.stdout


@pytest.mark.parametrize("bad_sequence", [-1, True, False])
def test_to_icalendar_rejects_invalid_sequence(bad_sequence: int | bool) -> None:
    event = parse_json_strict(EXAMPLE.read_text(encoding="utf-8"))
    with pytest.raises(ValueError):
        to_icalendar(event, sequence=bad_sequence)
