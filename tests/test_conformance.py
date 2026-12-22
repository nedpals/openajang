import copy
import json
from pathlib import Path
import unittest

from openajang import OpenAjangValidationError, parse_json_strict, validate

ROOT = Path(__file__).resolve().parents[1]
CASES = json.loads((ROOT / "tests/conformance/cases.json").read_text(encoding="utf-8"))
BASE = json.loads((ROOT / "examples/pycon-davao-2026.openajang.json").read_text(encoding="utf-8"))


class ConformanceTest(unittest.TestCase):
    def test_corpus(self):
        for case in CASES:
            with self.subTest(case=case["name"]):
                try:
                    if "raw" in case:
                        data = parse_json_strict(case["raw"])
                    else:
                        data = copy.deepcopy(BASE)
                        for path, value in case["changes"].items():
                            parts = path.split(".")
                            current = data
                            for key in parts[:-1]:
                                current = current[key]
                            current[parts[-1]] = value
                    validate(data)
                    valid = True
                except (OpenAjangValidationError, ValueError, TypeError):
                    valid = False
                self.assertEqual(valid, case["valid"])
