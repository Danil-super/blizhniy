from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory


SOURCE = "scripts/shell-coverage-probe.sh"


def run_fixture(root, probe):
    program = root / "sample.sh"
    exact = b"fixture() { : reached; }\nfixture\n"
    program.write_bytes(exact)
    directory = root / "evidence"
    directory.mkdir()
    (directory / "targets.tsv").write_text(f"sample.sh\t{sha256(exact).hexdigest()}\t0\n", encoding="utf-8")
    points = directory / "points.tsv"
    points.touch()
    trace_path = directory / "trace"
    with trace_path.open("wb") as trace:
        # Only synthetic inputs and a fresh environment enter this private diagnostic.
        env = {
            "PATH": "/usr/bin:/bin",
            "HOME": str(root),
            "LANG": "C.UTF-8",
            "BASH_ENV": str(probe),
            "BASH_XTRACEFD": str(trace.fileno()),
            "BLIZHNIY_SHELL_COVERAGE_DIRECTORY": str(directory),
            "PS4": "+COVERAGE:${BASH_SOURCE[0]-}:${LINENO} ",
        }

        def bash(*args):
            subprocess.run(["/usr/bin/bash", "-x", *args], cwd=root, env=env,
                           stdout=subprocess.DEVNULL, pass_fds=(trace.fileno(),), check=True)

        bash(str(program))
        expected = points.read_text(encoding="utf-8")
        if "0\t1" not in expected.splitlines() or "0\t2" not in expected.splitlines():
            raise ValueError("Exact Bash input did not produce evidence")
        program.write_bytes(exact.replace(b"reached", b"changed"))
        bash(str(program))
        bash("-c", '__blizh_coverage_record "$0" 1', "sample.sh")
        if points.read_text(encoding="utf-8") != expected:
            raise ValueError("Unverified Bash input produced evidence")
    stamp = re.compile(r"^\++COVERAGE:" + re.escape(str(probe)) + r":(\d+) ", re.MULTILINE)
    return sorted({int(line) for line in stamp.findall(trace_path.read_text(encoding="utf-8"))})


def observe_coverage():
    head = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    committed = subprocess.check_output(["git", "show", f"{head}:{SOURCE}"])
    probe = Path(SOURCE).resolve()
    if probe.read_bytes() != committed:
        raise ValueError("Bash probe differs from Git")
    with TemporaryDirectory(prefix="blizhniy-shell-probe-") as name:
        hits = run_fixture(Path(name), probe)
    if not hits or probe.read_bytes() != committed:
        raise ValueError("Bash probe observation is empty or stale")
    return {"version": 1, "head": head, "files": [{
        "path": SOURCE, "sha256": sha256(committed).hexdigest(),
        "covered": hits, "uncovered": [], "nonExecutable": [],
    }]}


if __name__ == "__main__":
    print(json.dumps(observe_coverage()))
