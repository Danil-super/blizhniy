from contextlib import redirect_stdout
from hashlib import sha256
from io import StringIO
import json
from pathlib import Path
import runpy
import subprocess
import sys
import unittest
from unittest.mock import patch


def git(*args):
    return subprocess.check_output(["git", *args])


def committed(path, head):
    contents = path.read_bytes()
    if contents != git("show", f"{head}:{path.as_posix()}"):
        raise ValueError(f"Probe input differs from Git: {path}")
    return contents


def observe_coverage():
    head = git("rev-parse", "HEAD").decode().strip()
    probe = Path("scripts/python-coverage-probe.py")
    probe_file = str(probe.resolve())
    source = committed(probe, head)
    test_suite = "scripts/test_zap_cache.py"
    logic = Path("scripts/check_zap_cache.py")
    boundary = Path("tests/test_coverage_probe.py")
    committed(Path(test_suite), head)
    committed(boundary, head)
    payload = {
        "head": head,
        "sources": [{"path": logic.as_posix(), "sha256": sha256(committed(logic, head)).hexdigest()}],
        "tests": [test_suite],
    }
    hits = set()

    def observe(code, line):
        if code.co_filename == probe_file:
            hits.add(line)

    monitor = sys.monitoring
    tool = monitor.COVERAGE_ID
    monitor.use_tool_id(tool, "blizhniy-coverage-probe")
    monitor.register_callback(tool, monitor.events.LINE, observe)
    monitor.set_events(tool, monitor.events.LINE)
    try:
        baseline = StringIO()
        with patch.object(sys, "path", list(sys.path)), patch.object(sys, "stdin", StringIO(json.dumps(payload))), \
             redirect_stdout(baseline):
            runpy.run_path(probe_file, run_name="__main__")
        report = json.loads(baseline.getvalue())
        if report["head"] != head or not report["tests"] or not report["files"]:
            raise ValueError("Python probe baseline produced no evidence")
        suite = unittest.TestLoader().loadTestsFromTestCase(runpy.run_path(str(boundary.resolve()))["ProbeIntegrity"])
        result = unittest.TextTestRunner(stream=sys.stderr).run(suite)
        if not result.wasSuccessful() or not result.testsRun or result.skipped or result.expectedFailures:
            raise ValueError("Python probe boundary tests did not pass")
    finally:
        monitor.set_events(tool, 0)
        monitor.free_tool_id(tool)

    if committed(probe, head) != source or not hits:
        raise ValueError("Python probe observation is empty or stale")
    return {"version": 1, "head": head, "files": [{
        "path": probe.as_posix(), "sha256": sha256(source).hexdigest(),
        "covered": sorted(hits), "uncovered": [], "nonExecutable": [],
    }]}


if __name__ == "__main__":
    print(json.dumps(observe_coverage()))
