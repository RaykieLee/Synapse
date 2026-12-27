"""Run unchanged contract tests for two official SDK releases in fresh environments."""

import argparse
import os
import re
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def run(version, output, offline):
    if not re.fullmatch(r"[0-9]+(?:[.][0-9]+){2}(?:(?:a|b|rc)[0-9]+)?", version):
        raise ValueError("exact release required")
    work = Path(tempfile.mkdtemp(prefix="sdk-" + version + "-", dir=output))
    env = {**os.environ, "SYNAPSE_EXPECTED_SDK": version, "PYTHONNOUSERSITE": "1"}
    env.pop("PYTHONPATH", None)
    env.pop("WF_LOCAL_FIXTURE", None)
    env.pop("TURN_FIXTURE", None)
    py = work / "venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    req = (ROOT / "requirements.txt").read_text()
    req, n = re.subn(
        r"(?m)^(agentscope(?:\[.*?\])?==)[^\s]+", lambda m: m[1] + version, req
    )
    if n != 1:
        raise ValueError("expected one SDK pin")
    (work / "requirements.txt").write_text(req)
    (work / "requirements-test.txt").write_text(
        (ROOT / "requirements-test.txt").read_text()
    )
    print(version, work, flush=True)
    flags = ["--offline"] if offline else []
    commands = [
        ["uv", "venv", "--python", "3.12", *flags, str(work / "venv")],
        [
            "uv",
            "pip",
            "install",
            *flags,
            "--python",
            str(py),
            "-r",
            str(work / "requirements-test.txt"),
        ],
        ["uv", "pip", "check", "--python", str(py)],
        [str(py), "-m", "compileall", "-q", "-f", "-x", r"(^|[\\/])\.(venv|git|tox)([\\/]|$)", "."],
        [
            str(py),
            "-m",
            "pytest",
            "-q",
            "tests/contracts",
            "--continue-on-collection-errors",
            "--ignore=tests/contracts/test_dual_native_live.py",
            "--ignore=tests/contracts/test_wildfire_live.py",
        ],
    ]
    for i, cmd in enumerate(commands):
        with (work / f"stage-{i}.log").open("w") as log:
            status = subprocess.run(
                cmd, cwd=ROOT, env=env, stdout=log, stderr=subprocess.STDOUT
            ).returncode
        if status:
            print(version, "failed stage", i, flush=True)
            return False
    print(version, "passed", flush=True)
    return True


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("baseline")
    parser.add_argument("candidate")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--offline", action="store_true")
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    results = [
        run(v, args.output.resolve(), args.offline)
        for v in (args.baseline, args.candidate)
    ]
    raise SystemExit(0 if all(results) else 1)
