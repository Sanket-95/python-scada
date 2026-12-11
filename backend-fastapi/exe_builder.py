"""Builds a standalone .exe of the whole app — this FastAPI backend AND the
built frontend — via PyInstaller, in the background (a build takes a couple
of minutes: an npm frontend build, then a PyInstaller bundle).

The result is one file: no Python, no Node, nothing else needs to be
installed on the machine it's run on. Double-clicking it starts the backend
(serving the bundled frontend at "/") and opens the default browser to it.

Steps:
  1. `npm run build` the frontend fresh, so the exe always ships current code.
  2. Stage the chosen page selection, the currently-saved PLC connection
     config, the tank/wagon layout (lines, counts) and header branding, and
     — critically — the tank/wagon TAG configuration (names, PLC addresses,
     data types) as "seed" files (see config_store.py's seeding logic), so
     the exe starts up already showing only those pages, already pointed at
     that PLC, with the same tank/wagon counts, and with every configured
     tag address ready for plc_publisher.py to poll immediately — without
     needing ANY of those screens filled in again inside the exe.
  3. PyInstaller --onefile, bundling frontend/dist and the seed folder as
     read-only data, with main.py as the entrypoint.

In-memory job tracking only (BUILDS dict) — fine for a local dev tool; a
backend restart loses in-progress/finished build records (the exe files on
disk are unaffected).
"""

import importlib.util
import json
import re
import subprocess
import sys
import threading
import uuid
from pathlib import Path

import config_store

BACKEND_DIR = Path(__file__).parent
FRONTEND_DIR = BACKEND_DIR.parent / "frontend"
BUILDS_DIR = BACKEND_DIR / "builds"
SANKET_LIBRARYS_DIR = BACKEND_DIR.parent / "sanket_librarys"

NPM_TIMEOUT_S = 300
PYINSTALLER_TIMEOUT_S = 600
NUITKA_TIMEOUT_S = 300

# Our own, private (never-committed, see root .gitignore) driver/lookup/worker
# modules — see CLAUDE.md. (package folder name under sanket_librarys/,
# importable module filename). Nuitka-compiled to a .pyd right before
# PyInstaller runs, so the generated exe ships no .py source for any of
# this — only a native extension. A developer's machine without
# sanket_librarys/ (anyone who cloned the repo without it) just skips
# whichever of these isn't there; that build still succeeds, same
# "stays dark instead of failing" resilience as every guarded import in
# main.py/plc_publisher.py.
PRIVATE_LIBS = [
    ("protovec_mc_driver", "protovec_mc_driver.py", "pymcprotocol"),
    ("protovec_siemens_driver", "protovec_siemens_driver.py", "snap7"),
    ("protovec_omron_driver", "protovec_omron_driver.py", "finscommand"),
    ("protovec_part_lookup", "db_client.py", "pymssql"),
    ("protovec_datalog_worker", "datalogger.py", None),
]

# Brand -> its one PRIVATE_LIBS entry — lets test_exe_builder.py's Quick
# Test EXE compile only the single brand a given build actually needs,
# instead of all three (that build is meant to be the fast one).
PRIVATE_LIB_BY_BRAND = {
    "mitsubishi": PRIVATE_LIBS[0],
    "siemens": PRIVATE_LIBS[1],
    "omron": PRIVATE_LIBS[2],
}

# build_id -> {status, log, exe_path, error, exe_name}
BUILDS: dict[str, dict] = {}


def _sanitize(name: str) -> str:
    name = re.sub(r"[^A-Za-z0-9]+", "_", name.strip())
    return name.strip("_") or "App"


def start_build(client_name: str, selection: dict) -> str:
    build_id = uuid.uuid4().hex[:12]
    BUILDS[build_id] = {"status": "queued", "log": "", "exe_path": None, "error": None, "exe_name": None}
    thread = threading.Thread(target=_run_build, args=(build_id, client_name, selection), daemon=True)
    thread.start()
    return build_id


def _run(cmd, cwd, timeout, log_parts, shell=False):
    proc = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, timeout=timeout, shell=shell)
    shown = cmd if isinstance(cmd, str) else " ".join(cmd)
    log_parts.append(f"$ {shown}\n{proc.stdout or ''}\n{proc.stderr or ''}")
    return proc.returncode


def compile_one_private_lib(pkg_dir: str, module_file: str, log_parts: list[str]) -> Path | None:
    """Nuitka-compiles ONE sanket_librarys/ package's module straight into
    BACKEND_DIR, right next to main.py — shared by both exe_builder.py (all
    of PRIVATE_LIBS) and test_exe_builder.py (just the one brand a Quick
    Test EXE build actually needs). See _compile_private_libs' docstring
    for why BACKEND_DIR specifically (shadows the plain-source editable
    install for this one build). Caller must delete the returned path once
    its own PyInstaller run is done. None if nuitka isn't installed, the
    source isn't present on this machine, or the compile itself failed —
    every case logged, never raised, so the build can fall back to "that
    feature stays dark" instead of failing outright."""
    if importlib.util.find_spec("nuitka") is None:
        log_parts.append("[private-libs] nuitka not installed in this venv — "
                          "skipping compile, PyInstaller will fall back to "
                          "whatever plain source is importable (if any).")
        return None
    src = SANKET_LIBRARYS_DIR / pkg_dir / module_file
    if not src.exists():
        log_parts.append(f"[private-libs] {pkg_dir} not present on this machine — skipped.")
        return None
    cmd = [
        sys.executable, "-m", "nuitka", "--module", "--mingw64",
        "--assume-yes-for-downloads",
        f"--output-dir={BACKEND_DIR}",
        str(src),
    ]
    rc = _run(cmd, src.parent, NUITKA_TIMEOUT_S, log_parts)
    module_name = Path(module_file).stem
    matches = list(BACKEND_DIR.glob(f"{module_name}.*.pyd"))
    if rc != 0 or not matches:
        log_parts.append(f"[private-libs] {pkg_dir} failed to compile (exit {rc}) — "
                          "that feature will stay dark in this build, same as a missing pymssql.")
        return None
    return matches[0]


def cleanup_compiled_lib(pyd: Path) -> None:
    """Nuitka's --module leaves more behind than just the .pyd — a matching
    .pyi type-stub file and a <module>.build/ directory of intermediate C
    sources, both right next to it in BACKEND_DIR. All three must go after
    a build, or backend-fastapi/ (the actual git-tracked tree) accumulates
    generated clutter and, worse, a build-only, source-shaped .build/
    directory that defeats the whole "no source in the repo" point if it
    were ever left there and committed."""
    module_name = pyd.name.split(".")[0]
    for path in (pyd, BACKEND_DIR / f"{module_name}.pyi"):
        try:
            path.unlink()
        except OSError:
            pass
    build_dir = BACKEND_DIR / f"{module_name}.build"
    if build_dir.is_dir():
        import shutil
        shutil.rmtree(build_dir, ignore_errors=True)


def _compile_private_libs(log_parts: list[str]) -> list[Path]:
    """Compiles every one of PRIVATE_LIBS present on this machine (see
    compile_one_private_lib) for the full app exe build — unlike
    test_exe_builder.py's Quick Test EXE, this one doesn't know in advance
    which PLC brand(s) a build will actually use, so it compiles them all;
    whichever aren't present/don't compile just stay dark, never aborting
    the rest. Returns the list of .pyd paths actually produced (for the
    caller to delete afterward)."""
    produced: list[Path] = []
    for pkg_dir, module_file, _extra_dep in PRIVATE_LIBS:
        pyd = compile_one_private_lib(pkg_dir, module_file, log_parts)
        if pyd is not None:
            produced.append(pyd)
    return produced


def _run_build(build_id: str, client_name: str, selection: dict) -> None:
    job = BUILDS[build_id]
    log_parts: list[str] = []
    try:
        job["status"] = "building"

        exe_name = f"{_sanitize(client_name or 'ProtovecSCADA')}_App"

        build_dir = BUILDS_DIR / build_id
        dist_dir = build_dir / "dist"
        work_dir = build_dir / "work"
        spec_dir = build_dir / "spec"
        seed_dir = build_dir / "seed_config"
        for d in (dist_dir, work_dir, spec_dir, seed_dir):
            d.mkdir(parents=True, exist_ok=True)

        # 1. Frontend, built fresh so the exe always ships current code.
        # shell=True: on Windows, `npm` resolves to npm.cmd, a batch file
        # that subprocess can't launch directly without going through a
        # shell (a well-known Windows-only gotcha with plain subprocess.run).
        rc = _run("npm run build", FRONTEND_DIR, NPM_TIMEOUT_S, log_parts, shell=True)
        job["log"] = "\n".join(log_parts)
        if rc != 0:
            job["status"] = "error"
            job["error"] = "Frontend build failed (npm run build)"
            return

        frontend_dist = FRONTEND_DIR / "dist"
        if not frontend_dist.is_dir():
            job["status"] = "error"
            job["error"] = "frontend/dist missing after build"
            return

        # 2. Seed everything the exe needs to start pre-configured — all
        # read back by config_store.py's seeding logic the first time the
        # exe runs. Only the page selection comes from this request's body
        # (it's chosen fresh on every build); everything else comes straight
        # from disk — whatever is currently saved in THIS dev app carries
        # over into the exe exactly as-is, including every tank/wagon tag's
        # name, PLC address, and data type (savedUserConfig.json).
        (seed_dir / "savedPageSelection.json").write_text(json.dumps(selection, indent=2), encoding="utf-8")
        for filename in ("savedPlcConfig.json", "savedUserConfig.json", "savedHeaderConfig.json", "savedDbConfig.json"):
            (seed_dir / filename).write_text(
                config_store.read_json_text(filename), encoding="utf-8"
            )
        # Private 3D tuning rules (see main.py's /api/private-3d-rules) —
        # same "only on this machine" guard as everything else in
        # sanket_librarys/: a build without it just ships the frontend's
        # own generic fallback defaults (rules3d.js), not a build failure.
        private_rules = SANKET_LIBRARYS_DIR / "protovec_3d_rules" / "rules.json"
        if private_rules.exists():
            (seed_dir / "private3dRules.json").write_text(
                private_rules.read_text(encoding="utf-8"), encoding="utf-8"
            )

        # 2b. Nuitka-compile our own private libs (PLC drivers, DB lookup,
        # data logger worker — sanket_librarys/, see CLAUDE.md) to native
        # .pyd right next to main.py, so the exe this is about to build
        # ships no .py source for any of that logic. Always cleaned up in
        # the finally block below, whatever happens next, so the dev venv's
        # normal plain-source editable install isn't left shadowed.
        compiled_pyds: list[Path] = []
        try:
            compiled_pyds = _compile_private_libs(log_parts)
            job["log"] = "\n".join(log_parts)

            # 3. PyInstaller. Explicit loop/http implementations (rather than
            # uvicorn's default "auto") sidestep a known PyInstaller pitfall:
            # uvicorn normally picks its event loop and HTTP implementation via
            # dynamic imports that PyInstaller's static analysis can't see, so
            # the frozen exe would otherwise fail to find them at startup.
            cmd = [
                sys.executable, "-m", "PyInstaller",
                "--onefile", "--clean", "--noconfirm",
                "--name", exe_name,
                "--add-data", f"{frontend_dist};frontend_dist",
                "--add-data", f"{seed_dir};seed_config",
                "--collect-all", "uvicorn",
                "--hidden-import", "uvicorn.loops.auto",
                "--hidden-import", "uvicorn.protocols.http.auto",
                "--hidden-import", "uvicorn.protocols.websockets.auto",
                "--hidden-import", "uvicorn.lifespan.on",
            ]
            # Every one of these wraps a C extension shipping its own DLLs
            # (FreeTDS for pymssql, etc.) that PyInstaller's static import
            # analysis finds the pure-Python half of but misses the bundled
            # binaries for — a built exe would otherwise start, the guarded
            # import in main.py/plc_publisher.py would silently fall back to
            # None, and that one feature would never work with nothing in
            # the console explaining why (this was the actual, confirmed
            # cause of a deployed exe's Part Number column always reading
            # empty — see CLAUDE.md's Gotcha #6). Each is only added when
            # actually installed in THIS venv, same resilience as today: a
            # build missing one of these just ships that feature dark
            # instead of failing the whole build.
            for dep in ("pymssql", "pymcprotocol", "snap7", "finscommand"):
                if importlib.util.find_spec(dep) is not None:
                    cmd += ["--collect-all", dep]
            cmd += [
                "--distpath", str(dist_dir),
                "--workpath", str(work_dir),
                "--specpath", str(spec_dir),
                "main.py",
            ]
            rc = _run(cmd, BACKEND_DIR, PYINSTALLER_TIMEOUT_S, log_parts)
        finally:
            for pyd in compiled_pyds:
                cleanup_compiled_lib(pyd)
        job["log"] = "\n".join(log_parts)

        exe_path = dist_dir / f"{exe_name}.exe"
        if rc == 0 and exe_path.exists():
            job["status"] = "done"
            job["exe_path"] = str(exe_path)
            job["exe_name"] = f"{exe_name}.exe"
        else:
            job["status"] = "error"
            job["error"] = f"PyInstaller exited {rc}"

    except subprocess.TimeoutExpired as e:
        job["status"] = "error"
        job["error"] = f"Timed out: {e}"
    except Exception as e:
        job["status"] = "error"
        job["error"] = f"{type(e).__name__}: {e}"


def get_build(build_id: str) -> dict | None:
    return BUILDS.get(build_id)
