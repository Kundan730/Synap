"""
Modal serverless function that renders Manim scripts to MP4 with AST safety checks,
constant-time auth, stripped subprocess env, timeout caps, and TeX caching.
"""

import ast
import base64
import hmac
import os
import re
import subprocess
import tempfile
from pathlib import Path

import modal
from fastapi import Request
from fastapi.responses import JSONResponse

app = modal.App("synap-manim")

manim_image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install(
        "build-essential",
        "libcairo2-dev",
        "libpango1.0-dev",
        "libglib2.0-dev",
        "pkg-config",
        "ffmpeg",
        "sox",
        "texlive",
        "texlive-latex-extra",
        "texlive-fonts-extra",
        "texlive-science",
        "dvisvgm",
    )
    .pip_install("manim==0.18.1", "fastapi[standard]")
)

tex_cache_volume = modal.Volume.from_name("synap-manim-tex-cache", create_if_missing=True)

ALLOWED_IMPORTS = {
    "manim",
    "numpy",
    "math",
    "random",
    "itertools",
    "functools",
    "typing",
    "collections",
    "colorsys",
    "decimal",
    "fractions",
    "dataclasses",
    "enum",
    "operator",
    "string",
}

FORBIDDEN_CALLS = {
    "open",
    "exec",
    "eval",
    "__import__",
    "compile",
    "globals",
    "locals",
    "vars",
    "getattr",
    "setattr",
    "delattr",
    "breakpoint",
    "input",
}

SAFE_SCENE_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,63}$")
SAFE_DUNDERS = {"__init__", "__str__", "__repr__"}
MAX_CODE_CHARS = 24_000
MAX_VIDEO_BYTES = 12 * 1024 * 1024
SUBPROCESS_TIMEOUT_SEC = 75


def validate_manim_ast(code: str) -> str | None:
    if len(code) > MAX_CODE_CHARS:
        return "Code exceeds maximum allowed length"
    try:
        tree = ast.parse(code)
    except SyntaxError as exc:
        return f"Syntax error on line {exc.lineno}: {exc.msg}"

    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                root = alias.name.split(".")[0]
                if root not in ALLOWED_IMPORTS:
                    return f"Disallowed import: {root}"
        elif isinstance(node, ast.ImportFrom):
            root = (node.module or "").split(".")[0]
            if root not in ALLOWED_IMPORTS:
                return f"Disallowed import: {root}"
        elif isinstance(node, ast.Call):
            if isinstance(node.func, ast.Name) and node.func.id in FORBIDDEN_CALLS:
                return f"Disallowed function call: {node.func.id}"
        elif isinstance(node, ast.Attribute):
            if node.attr.startswith("__") and node.attr.endswith("__") and node.attr not in SAFE_DUNDERS:
                return f"Disallowed attribute access: {node.attr}"
        elif isinstance(node, ast.Name):
            if node.id.startswith("__") and node.id.endswith("__") and node.id not in SAFE_DUNDERS:
                return f"Disallowed identifier: {node.id}"

    return None


@app.function(
    image=manim_image,
    timeout=120,
    scaledown_window=120,
    volumes={"/cache/tex": tex_cache_volume},
    secrets=[modal.Secret.from_name("synap-manim")],
)
@modal.fastapi_endpoint(method="POST")
async def render_manim(req: Request):
    """
    Render a validated Manim scene.
    Accepts `Authorization: Bearer <token>` (preferred) or legacy `token` JSON field.
    """
    expected_token = os.environ.get("MODAL_MANIM_TOKEN")
    if not expected_token:
        return JSONResponse(status_code=500, content={"error": "Server secret is not configured"})

    try:
        body = await req.json()
    except Exception:
        return JSONResponse(status_code=400, content={"error": "Invalid JSON body"})

    if not isinstance(body, dict):
        return JSONResponse(status_code=400, content={"error": "Expected JSON object"})

    auth_header = req.headers.get("authorization", "")
    provided_token = ""
    if auth_header.lower().startswith("bearer "):
        provided_token = auth_header[7:].strip()
    elif isinstance(body.get("token"), str):
        provided_token = body["token"]

    if not provided_token or not hmac.compare_digest(provided_token, expected_token):
        return JSONResponse(status_code=401, content={"error": "unauthorized"})

    code = body.get("code")
    scene_name = body.get("scene_name", "Scene")
    quality = body.get("quality", "l")
    if quality not in ("l", "m", "h"):
        quality = "l"

    if not isinstance(code, str) or not code.strip():
        return JSONResponse(status_code=400, content={"error": "missing code"})
    if not isinstance(scene_name, str) or not SAFE_SCENE_RE.match(scene_name):
        return JSONResponse(status_code=400, content={"error": "invalid scene_name"})

    ast_err = validate_manim_ast(code)
    if ast_err:
        return JSONResponse(status_code=400, content={"error": ast_err})

    with tempfile.TemporaryDirectory() as tmpdir:
        tmp = Path(tmpdir)
        script = tmp / "scene.py"
        script.write_text(code, encoding="utf-8")

        # Strip all secrets (including MODAL_MANIM_TOKEN) from the subprocess environment.
        safe_env = {
            "PATH": os.environ.get("PATH", "/usr/local/bin:/usr/bin:/bin"),
            "HOME": tmpdir,
            "TMPDIR": tmpdir,
            "LANG": "C.UTF-8",
            "LC_ALL": "C.UTF-8",
            "TEXMFCACHE": "/cache/tex",
            "MPLCONFIGDIR": tmpdir,
        }

        cmd = [
            "manim",
            f"-q{quality}",
            "--media_dir",
            str(tmp),
            "-o",
            "out",
            str(script),
            scene_name,
        ]

        try:
            proc = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=SUBPROCESS_TIMEOUT_SEC,
                cwd=tmpdir,
                env=safe_env,
            )
        except subprocess.TimeoutExpired:
            return JSONResponse(
                status_code=504,
                content={"error": f"Manim render timed out after {SUBPROCESS_TIMEOUT_SEC}s"},
            )

        if proc.returncode != 0:
            # Return concise sanitized diagnostic lines only (no raw env/source preview).
            err_lines = [
                line.strip()
                for line in (proc.stderr or "").splitlines()
                if re.search(r"(Error|Exception|Played 0 animations|SyntaxError|ValueError|NameError)", line)
            ]
            summary = " | ".join(err_lines[-3:])[:400] if err_lines else "Manim compilation failed"
            return JSONResponse(
                status_code=500,
                content={"error": "manim render failed", "diagnostic": summary},
            )

        candidates = list(tmp.glob("videos/**/out.mp4"))
        if not candidates:
            return JSONResponse(
                status_code=500,
                content={"error": "render succeeded but output file not found"},
            )

        video_path = candidates[0]
        size_bytes = video_path.stat().st_size
        if size_bytes <= 0 or size_bytes > MAX_VIDEO_BYTES:
            return JSONResponse(
                status_code=413,
                content={"error": f"Rendered video size out of bounds ({size_bytes} bytes)"},
            )

        video_bytes = video_path.read_bytes()
        return {
            "video_b64": base64.b64encode(video_bytes).decode("ascii"),
            "scene_name": scene_name,
            "size_bytes": size_bytes,
        }
