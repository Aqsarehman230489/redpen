"""What can this machine really run? The dashboard only offers what exists."""
import json
import os
import shutil
import subprocess
from functools import lru_cache

from .. import config

mode_binaries = {
    "sequential": "rp_sequential",
    "pthreads": "rp_pthreads",
    "openmp": "rp_openmp",
    "mpi": "rp_mpi",
    "hybrid": "rp_hybrid",
    "cuda": "rp_cuda",
}


def _run(cmd: list[str]) -> str:
    try:
        return subprocess.run(cmd, capture_output=True, text=True, timeout=20).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""


@lru_cache(maxsize=1)
def capabilities() -> dict:
    cores = os.cpu_count() or 1
    mpirun = shutil.which("mpirun") or shutil.which("mpiexec")
    cuda = {"cuda": False, "reason": "rp_cuda was not built (needs the CUDA toolkit: make cuda)"}
    if (config.bin_dir / "rp_cuda").exists():
        try:
            cuda = json.loads(_run([str(config.bin_dir / "rp_cuda"), "--probe"]).splitlines()[-1])
        except (IndexError, ValueError):
            cuda = {"cuda": False, "reason": "the CUDA probe failed"}
    modes = {}
    for mode, binary in mode_binaries.items():
        reason = ""
        if not (config.bin_dir / binary).exists() or not (config.bin_dir / "rp_supervisor").exists():
            reason = "not built, run make" if mode != "cuda" else cuda.get("reason", "not built")
        elif mode in ("mpi", "hybrid") and not mpirun:
            reason = "mpirun not found, install OpenMPI"
        elif mode == "cuda" and not cuda.get("cuda"):
            reason = cuda.get("reason", "no GPU")
        modes[mode] = {"available": not reason, "reason": reason}
    version = _run(["tesseract", "--version"]).splitlines()
    return {
        "cores": cores,
        "modes": modes,
        "gpu": cuda,
        "mpirun": mpirun or "",
        "tesseract": version[0] if version else "not found",
    }


def engine_command(mode: str, manifest: str, opts: dict, forward: bool = False) -> list[str]:
    """Builds the exact command line for one engine."""
    cmd = [str(config.bin_dir / mode_binaries[mode]), "--manifest", manifest]
    workers = int(opts.get("workers", 2))
    threads = int(opts.get("threads", 2))
    schedule = opts.get("schedule", "dynamic")
    chunk = int(opts.get("chunk", 1))
    if mode == "pthreads":
        cmd += ["--workers", str(workers)]
    elif mode == "openmp":
        cmd += ["--threads", str(threads), "--schedule", schedule, "--chunk", str(chunk),
                "--level", opts.get("level", "sheet")]
    elif mode in ("mpi", "hybrid"):
        cmd += ["--schedule", "static" if schedule == "static" else "dynamic", "--chunk", str(chunk)]
        if mode == "hybrid":
            cmd += ["--threads", str(threads)]
        launcher = [capabilities()["mpirun"], "--oversubscribe", "--bind-to", "none", "-np", str(workers + 1)]
        if hasattr(os, "geteuid") and os.geteuid() == 0:
            launcher.insert(1, "--allow-run-as-root")
        if forward:           # ranks on other machines need the model's key too
            launcher += ["-x", "RP_MODEL_KEY"]
        cmd = launcher + cmd
    elif mode == "cuda":
        cmd += ["--variant", opts.get("variant", "tiled"), "--block", str(int(opts.get("block", 256)))]
    for key in ("fail_worker", "fail_after", "crash_after", "timeout_ms"):
        if opts.get(key) is not None:
            cmd += [f"--{key.replace('_', '-')}", str(int(opts[key]))]
    return cmd


def supervisor_command(engine: list[str], checkpoint: str, every: int,
                       stall_s: int | None = None) -> list[str]:
    """Wraps an engine in the C supervisor (checkpoint, restart, pause, cancel)."""
    return [str(config.bin_dir / "rp_supervisor"), "--checkpoint", checkpoint, "--every", str(every),
            "--stall-ms", str((stall_s or config.stall_timeout_s) * 1000), "--max-restarts", str(config.max_restarts),
            "--"] + engine


def parallel_units(mode: str, opts: dict) -> int:
    """p in the speedup formulas. The MPI master only coordinates, so it is not counted."""
    if mode == "pthreads" or mode == "mpi":
        return int(opts.get("workers", 2))
    if mode == "openmp":
        return int(opts.get("threads", 2))
    if mode == "hybrid":
        return int(opts.get("workers", 2)) * int(opts.get("threads", 2))
    return 1
