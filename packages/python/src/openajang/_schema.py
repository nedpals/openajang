"""Bundled OpenAjang JSON Schema loader."""

from __future__ import annotations

import json
from importlib.resources import files
from typing import Any

OPENAJANG_VERSION = "0.1"

_schema_text = files("openajang").joinpath("data/event.json").read_text(encoding="utf-8")
EVENT_SCHEMA: dict[str, Any] = json.loads(_schema_text)
SCHEMA_ID: str = EVENT_SCHEMA["$id"]
