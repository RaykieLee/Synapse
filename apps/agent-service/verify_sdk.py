"""Run unchanged contract tests for two official SDK releases in fresh environments."""

import argparse
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def run(version, output, offline, live=False):
    if not re.fullmatch(r"[0-9]+(?:[.][0-9]+){2}(?:(?:a|b|rc)[0-9]+)?", version):
        raise ValueError("exact release required")
    work = Path(tempfile.mkdtemp(prefix="sdk-" + version + "-", dir=output))
    env = {**os.environ, "SYNAPSE_EXPECTED_SDK": version, "PYTHONNOUSERSITE": "1"}
    env.pop("PYTHONPATH", None)
    fixture = env.pop("WF_LOCAL_FIXTURE", None)
    source = work / "source"
    source.mkdir()
    # The signature parity test loads exactly one file from the sibling API.
    sibling = Path("api/app/modules/agentscope/infrastructure/runtime/signature.py")
    (work / sibling).parent.mkdir(parents=True)
    shutil.copy2(ROOT.parent / sibling, work / sibling)
    for folder in ("extensions", "plugins", "business", "security", "tests"):
        if (ROOT / folder).is_dir():
            shutil.copytree(
                ROOT / folder,
                source / folder,
                ignore=shutil.ignore_patterns(
                    "__pycache__", "*.pyc", ".env*", ".venv", ".git", "node_modules"
                ),
            )
    for file in [*ROOT.glob("*.py"), ROOT / "pytest.ini"]:
        shutil.copy2(file, source / file.name)
    env["PYTHONDONTWRITEBYTECODE"] = "1"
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
        [
            str(py),
            "-m",
            "compileall",
            "-q",
            "-f",
            "-x",
            r"(^|[\\/])\.(venv|git|tox)([\\/]|$)",
            ".",
        ],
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
    if live:
        if (
            not fixture
            or not env.get("WF_API_PYTHON")
            or not env.get("SYNAPSE_TEST_REDIS")
        ):
            raise RuntimeError(
                "Live validation requires the disposable API, two seeded employees, API Python and Redis"
            )
        env["SYNAPSE_LIVE_ROOT"] = str(ROOT.parents[1])
        for name in ("dual_native", "wildfire"):
            if not (source / f"tests/contracts/test_{name}_live.py").is_file():
                raise RuntimeError("Live checks require the integrated business tree")
            commands.append(
                [
                    str(py),
                    "-m",
                    "pytest",
                    "-q",
                    f"tests/contracts/test_{name}_live.py",
                    "--tb=short",
                ]
            )
    for i, cmd in enumerate(commands):
        if i >= 5:
            env["WF_LOCAL_FIXTURE"] = fixture
        with (work / f"stage-{i}.log").open("w") as log:
            status = subprocess.run(
                cmd, cwd=source, env=env, stdout=log, stderr=subprocess.STDOUT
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
    parser.add_argument(
        "--live-candidate",
        action="store_true",
        help="Run both signed integration checks against disposable local peers",
    )
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    results = [
        run(v, args.output.resolve(), args.offline, args.live_candidate and i == 1)
        for i, v in enumerate((args.baseline, args.candidate))
    ]
    raise SystemExit(0 if all(results) else 1)
