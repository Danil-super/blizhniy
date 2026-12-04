"""Run the packaged ZAP baseline, seeding the production cache routes."""
import json
import os
from pathlib import Path
import subprocess
import sys

import yaml

from check_zap_cache import DISCOVERY, ORIGIN, REDIRECTS, SERVICE_REDIRECT


def add_production_requests(plan):
    jobs = plan["jobs"]
    expected = ["passiveScan-config", "spider", "passiveScan-wait", "outputSummary", "report", "report", "report"]
    if [job["type"] for job in jobs] != expected:
        raise ValueError("Unexpected ZAP baseline jobs")
    if plan["env"]["contexts"][0]["urls"] != [ORIGIN] or jobs[1]["parameters"]["url"] != ORIGIN:
        raise ValueError("Unexpected ZAP baseline target")

    paths = ("/", *DISCOVERY, *REDIRECTS, SERVICE_REDIRECT)
    jobs.insert(1, {"type": "requestor", "requests": [{"url": ORIGIN + path, "method": "GET"} for path in paths]})


def run(target):
    production = target.removesuffix("/") == ORIGIN
    baseline = ["zap-baseline.py", "-t", ORIGIN if production else target,
                "-r", "zap-report.html", "-J", "zap-report.json", "-w", "zap-report.md"]
    if not production:
        os.execvp(baseline[0], baseline)

    subprocess.run([*baseline, "--plan-only"], check=True)
    plan_path = Path("/zap/wrk/zap.yaml")
    plan = yaml.safe_load(plan_path.read_text())
    add_production_requests(plan)
    plan_path.write_text(yaml.safe_dump(plan, sort_keys=False))

    subprocess.run(["/zap/zap.sh", "-cmd", "-addonupdate", "-addoninstall", "pscanrulesBeta"], check=True)
    # ZAP's default of five systemic examples can omit a required cache route.
    subprocess.run(["/zap/zap.sh", "-cmd", "-autorun", str(plan_path),
                    "-config", "stats.pkg.baseline-af=1",
                    "-config", "alert.systemicLimit=0"], check=True)

    summary = json.loads((Path.home() / "zap_out.json").read_text())
    fail, warn, passed = (summary[key] for key in ("fail", "warn", "pass"))
    if any(type(count) is not int or count < 0 for count in (fail, warn, passed)):
        raise ValueError("Invalid ZAP baseline summary")
    if fail:
        return 1
    if warn:
        return 2
    return 0 if passed else 3


if __name__ == "__main__":
    try:
        sys.exit(run(sys.argv[1]))
    except (IndexError, KeyError, OSError, subprocess.CalledProcessError, TypeError, ValueError, yaml.YAMLError) as error:
        print(f"ZAP baseline could not complete: {error}", file=sys.stderr)
        sys.exit(3)
