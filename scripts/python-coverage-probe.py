from contextlib import redirect_stdout
import dis
from hashlib import sha256
import json
from pathlib import Path
import sys
import threading
from types import CodeType, ModuleType
import unittest


def nested(code):
    yield code
    for value in code.co_consts:
        if isinstance(value, CodeType):
            yield from nested(value)


def signature(code):
    return code, tuple((item.co_linetable, item.co_exceptiontable) for item in nested(code))


def read_source(root, row):
    file = root / row["path"]
    contents = file.read_bytes()
    if sha256(contents).hexdigest() != row["sha256"]:
        raise ValueError(f"Source differs from committed bytes: {row['path']}")
    return file, contents


def prepare(root, sources):
    targets = {}
    for row in sources:
        file, contents = read_source(root, row)
        if b"\r" in contents.replace(b"\r\n", b""):
            continue
        codes = list(nested(compile(contents, str(file), "exec", dont_inherit=True, optimize=0)))
        positions = {
            ins.positions.lineno
            for code in codes
            for ins in dis.get_instructions(code)
            if ins.opname not in {"CACHE", "NOP", "RESUME"}
            and ins.positions and ins.positions.lineno
        }
        targets[str(file)] = (row, {signature(code) for code in codes}, positions, set())
    return targets


def load_tests(root, files):
    suite = unittest.TestSuite()
    for number, name in enumerate(files):
        path = root / name
        sys.path.insert(0, str(path.parent))
        module = ModuleType(f"_coverage_suite_{number}")
        module.__file__ = str(path)
        sys.modules[module.__name__] = module
        exec(compile(path.read_bytes(), str(path), "exec", dont_inherit=True, optimize=0), vars(module))
        suite.addTests(unittest.TestLoader().loadTestsFromModule(module))
    return suite


def collect(request):
    if sys.implementation.name != "cpython" or sys.version_info < (3, 11) or sys.flags.optimize:
        raise ValueError("Coverage requires CPython 3.11 or newer with assertions enabled")
    root = Path.cwd()
    targets = prepare(root, request["sources"])
    sys.path.insert(0, str(root))

    def trace(frame, event, _):
        if event != "call":
            return None
        file = targets.get(frame.f_code.co_filename)
        if not file or signature(frame.f_code) not in file[1]:
            return None

        def record(traced, kind, _):
            if kind == "line":
                file[3].add(traced.f_lineno)
            return record

        return record

    sys.settrace(trace)
    threading.settrace(trace)
    try:
        with redirect_stdout(sys.stderr):
            suite = load_tests(root, request["tests"])
            result = unittest.TextTestRunner(stream=sys.stderr).run(suite)
    finally:
        threading.settrace(None)
        sys.settrace(None)
    if not result.wasSuccessful() or not result.testsRun or result.skipped or result.expectedFailures:
        raise ValueError("Coverage requires a complete passing test run")
    report = []
    for row, _, positions, observed in targets.values():
        read_source(root, row)
        hits = positions & observed
        if hits:
            report.append({**row, "covered": sorted(hits),
                           "uncovered": sorted(positions - hits), "nonExecutable": []})
    return {"version": 1, "head": request["head"], "tests": result.testsRun, "files": report}


if __name__ == "__main__":
    try:
        print(json.dumps(collect(json.load(sys.stdin)), indent=2))
    except ValueError as error:
        print(error, file=sys.stderr)
        sys.exit(1)
