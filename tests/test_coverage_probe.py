from contextlib import redirect_stderr, redirect_stdout
from hashlib import sha256
from io import StringIO
import json
from pathlib import Path
import runpy
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch


PROBE = Path(__file__).resolve().parents[1] / "scripts" / "python-coverage-probe.py"
FUNCTIONS = runpy.run_path(str(PROBE))
SOURCE = b"value = 7\n"
PASSING_TEST = """import unittest
class Smoke(unittest.TestCase):
    def test_passing(self):
        self.assertEqual(4 + 3, 7)
"""


class ProbeIntegrity(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.source = self.root / "source.py"
        self.source.write_bytes(SOURCE)
        (self.root / "test_fixture.py").write_text(PASSING_TEST, encoding="utf-8")
        self.request = {
            "head": "fixture",
            "sources": [{"path": "source.py", "sha256": sha256(SOURCE).hexdigest()}],
            "tests": ["test_fixture.py"],
        }

    def test_changed_source_refuses_to_publish_output(self):
        self.source.write_bytes(b"value = 8\n")
        stdout, stderr = StringIO(), StringIO()
        with patch.object(Path, "cwd", return_value=self.root), \
             patch.object(sys, "stdin", StringIO(json.dumps(self.request))), \
             redirect_stdout(stdout), redirect_stderr(stderr), self.assertRaises(SystemExit) as stopped:
            runpy.run_path(str(PROBE), run_name="__main__")
        self.assertEqual(stopped.exception.code, 1)
        self.assertEqual(stdout.getvalue(), "")
        self.assertIn("Source differs from committed bytes", stderr.getvalue())

    def test_unrepresentable_line_endings_leave_file_without_evidence(self):
        contents = b"value = 7\rvalue += 1\n"
        self.source.write_bytes(contents)
        row = {"path": "source.py", "sha256": sha256(contents).hexdigest()}
        self.assertEqual(FUNCTIONS["prepare"](self.root, [row]), {})

    def test_rejects_an_optimized_runtime_before_loading_tests(self):
        with patch.object(sys, "flags", SimpleNamespace(optimize=1)), \
             self.assertRaisesRegex(ValueError, "assertions enabled"):
            FUNCTIONS["collect"](self.request)

    def test_empty_suite_cannot_publish_coverage(self):
        (self.root / "test_fixture.py").write_text("import unittest\n", encoding="utf-8")
        with patch.object(Path, "cwd", return_value=self.root), \
             patch.object(sys, "path", list(sys.path)), redirect_stderr(StringIO()), \
             self.assertRaisesRegex(ValueError, "complete passing test run"):
            FUNCTIONS["collect"](self.request)

    def test_local_trace_records_only_line_events_for_the_exact_code(self):
        valid = compile(SOURCE, str(self.source), "exec", dont_inherit=True, optimize=0)
        altered = compile(b"value = 8\n", str(self.source), "exec", dont_inherit=True, optimize=0)
        frame = SimpleNamespace(f_code=valid, f_lineno=1)

        def inspect(callback):
            if callback is None:
                return
            self.assertIsNone(callback(frame, "return", None))
            self.assertIsNone(callback(SimpleNamespace(f_code=altered), "call", None))
            on_event = callback(frame, "call", None)
            self.assertIs(on_event(frame, "return", None), on_event)
            self.assertIs(on_event(frame, "line", None), on_event)

        stderr = StringIO()
        with patch.object(Path, "cwd", return_value=self.root), \
             patch.object(sys, "path", list(sys.path)), patch.object(sys, "settrace", side_effect=inspect), \
             patch("threading.settrace"), redirect_stderr(stderr):
            report = FUNCTIONS["collect"](self.request)
        self.assertEqual(report["tests"], 1)
        self.assertEqual(report["files"], [{
            **self.request["sources"][0], "covered": [1], "uncovered": [], "nonExecutable": [],
        }])
