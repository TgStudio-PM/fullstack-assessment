"""Install review dependencies, build the UI, then serve the workbench."""

import argparse
from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
from shutil import which
import subprocess
import sys
from time import monotonic
import venv

ROOT = Path(__file__).resolve().parent
ENVIRONMENT = ROOT / ".venv"
ENV_PYTHON = (
    ENVIRONMENT / "Scripts" / "python.exe" if os.name == "nt"
    else ENVIRONMENT / "bin" / "python"
)


def prepare_backend() -> None:
    print("Preparing the Python environment...", flush=True)
    if not ENV_PYTHON.is_file():
        venv.EnvBuilder(with_pip=True).create(ENVIRONMENT)
    subprocess.run([
        str(ENV_PYTHON), "-m", "pip", "install", "--disable-pip-version-check",
        "-r", "backend/requirements.txt",
    ], cwd=ROOT, check=True)


def prepare_frontend(npm: str) -> None:
    print("Installing and building the frontend...", flush=True)
    frontend = ROOT / "frontend"
    subprocess.run([npm, "ci", "--no-audit", "--no-fund"], cwd=frontend, check=True)
    subprocess.run([npm, "run", "build"], cwd=frontend, check=True)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8000, help="local review port (default 8000)")
    args = parser.parse_args()
    if not 1 <= args.port <= 65_535:
        parser.error("port must be between 1 and 65535")
    npm = which("npm.cmd" if os.name == "nt" else "npm")
    if npm is None:
        parser.error("npm is required. Install a supported Node.js version from the README.")

    started = monotonic()
    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            backend = pool.submit(prepare_backend)
            frontend = pool.submit(prepare_frontend, npm)
            backend.result()
            frontend.result()
        print(f"Setup ready in {monotonic() - started:.1f}s. Open http://127.0.0.1:{args.port}/", flush=True)
        return subprocess.run([
            str(ENV_PYTHON), "-m", "uvicorn", "backend.main:app",
            "--host", "127.0.0.1", "--port", str(args.port),
        ], cwd=ROOT).returncode
    except (OSError, subprocess.CalledProcessError) as error:
        print(f"Review setup failed: {error}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        return 130


if __name__ == "__main__":
    raise SystemExit(main())
