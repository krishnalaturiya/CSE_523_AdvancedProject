"""
app.py — LaughLab FastAPI Server
"""

import asyncio
import sys

# asyncio.create_subprocess_exec requires ProactorEventLoop on Windows.
# SelectorEventLoop (which uvicorn reload=True switches to) raises
# NotImplementedError with an empty message when subprocess_exec is called.
if sys.platform == "win32":
    asyncio.set_event_loop_policy(asyncio.WindowsProactorEventLoopPolicy())

from dataclasses import asdict
from fastapi import FastAPI, UploadFile, File, Form, HTTPException
from fastapi.responses import FileResponse, JSONResponse, HTMLResponse
from fastapi.middleware.cors import CORSMiddleware
import uvicorn
import asyncio
import logging
import os
import json
import tempfile
import math
import hashlib
import re

from analysis import analyze
from analyze_segments import analyze_video_segments, download_video_file, load_cached_segment_analysis
from punchline_detector import load_cached_punchlines

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    datefmt="%H:%M:%S",
)
log = logging.getLogger("laughlab")

app = FastAPI(title="LaughLab API", version="2.0")


app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

DEFAULT_VIDEO_URL = "https://www.youtube.com/watch?v=WSx2gqeEyLE"

DEFAULT_SEGMENTS = [
    {"label": "Part 1", "start_s":  0,  "end_s":  51},
    {"label": "Part 2", "start_s": 52,  "end_s": 108},
    {"label": "Part 3", "start_s": 109, "end_s": 151},
    {"label": "Part 4", "start_s": 152, "end_s": 202},
    {"label": "Part 5", "start_s": 203, "end_s": 262},
]

VIDEO2_URL = "https://www.youtube.com/watch?v=faNCfJL9008"

VIDEO2_SEGMENTS = [
    {"label": "Part 1", "start_s":  82,  "end_s": 133},   # 01:22 – 02:13
    {"label": "Part 2", "start_s": 134,  "end_s": 174},   # 02:14 – 02:54
    {"label": "Part 3", "start_s": 175,  "end_s": 215},   # 02:55 – 03:35
    {"label": "Part 4", "start_s": 216,  "end_s": 272},   # 03:36 – 04:32
    {"label": "Part 5", "start_s": 273,  "end_s": 320},   # 04:33 – 05:20
]

VIDEO3_URL = "https://www.youtube.com/watch?v=q1GGUSgRvlk"

VIDEO3_SEGMENTS = [
    {"label": "Cleveland 1",  "start_s":  31,  "end_s":  206},
    {"label": "Lorain OH",    "start_s": 206,  "end_s":  547},
    {"label": "Nashville",    "start_s": 547,  "end_s":  950},
    {"label": "Pittsburgh",   "start_s": 950,  "end_s": 1141},
    {"label": "Cleveland 2",  "start_s": 1141, "end_s": 1383},
]

# One cache/output dir per video, so clips, video_full.mp4 and the punchline cache
# never collide. Any non-default URL goes to SHARED_OUT_DIR ("custom").
# /api/analyze/full downloads the MP4 here once so the audio task and the gesture
# subprocess (--video-file) don't make two simultaneous yt-dlp requests.
MEDIA_CACHE_ROOT = os.environ.get(
    "LAUGHLAB_MEDIA_CACHE_DIR",
    os.path.join(tempfile.gettempdir(), "laughlab_media"),
)
SHARED_OUT_DIR = os.path.join(MEDIA_CACHE_ROOT, "custom")
OUT_DIRS = {
    "video1": os.path.join(MEDIA_CACHE_ROOT, "video1"),
    "video2": os.path.join(MEDIA_CACHE_ROOT, "video2"),
    "video3": os.path.join(MEDIA_CACHE_ROOT, "video3"),
    "custom": SHARED_OUT_DIR,
}
URL_TO_ID = {DEFAULT_VIDEO_URL: "video1", VIDEO2_URL: "video2", VIDEO3_URL: "video3"}

# ── Gesture analysis paths ────────────────────────────────────────────────────
_HERE = os.path.dirname(os.path.abspath(__file__))
GESTURE_DIR     = os.path.normpath(os.path.join(_HERE, "..", "gestureanalysis"))
GESTURE_PYTHON  = os.path.join(GESTURE_DIR, "mediapipe_env", "Scripts", "python.exe")
GESTURE_SCRIPT  = os.path.join(GESTURE_DIR, "hand_body_movement_detectionnew.py")
GESTURE_RESULTS = os.path.join(GESTURE_DIR, "results.json")
GESTURE_CACHE_DIR = os.environ.get('LAUGHLAB_GESTURE_CACHE_DIR', os.path.join(GESTURE_DIR, 'cache'))
sys.path.insert(0, GESTURE_DIR)
from gesture_cache import PIPELINE_VERSION, read_cache, segment_view, write_json_atomic
from gesture_cache import read_evidence
from gesture_evidence import frame_image
FRAME_EXTRACTION_LIMIT = asyncio.Semaphore(2)

log.info("=== PATH CHECK ===")
log.info(f"  GESTURE_DIR     exists={os.path.isdir(GESTURE_DIR)}    : {GESTURE_DIR}")
log.info(f"  GESTURE_PYTHON  exists={os.path.isfile(GESTURE_PYTHON)} : {GESTURE_PYTHON}")
log.info(f"  GESTURE_SCRIPT  exists={os.path.isfile(GESTURE_SCRIPT)} : {GESTURE_SCRIPT}")
log.info(f"  GESTURE_RESULTS exists={os.path.isfile(GESTURE_RESULTS)}: {GESTURE_RESULTS}")
log.info("===================")


async def _run_gesture(url: str, segs: list, video_path: str = None, force: bool = False) -> dict:
    """Run the gesture pipeline in a subprocess and return parsed results.json."""
    ranges_view = [(float(s['start_s']), float(s['end_s'])) for s in segs]
    cached = None if force else read_cache(GESTURE_CACHE_DIR, url, video_path)
    if cached is not None:
        log.info('[GESTURE] Reusing full-video timeline; slicing %d segments', len(segs))
        result = segment_view(cached, ranges_view)
        result["_cache_hit"] = True
        write_json_atomic(GESTURE_RESULTS, result)
        return result
    import sys as _sys
    import platform as _platform
    import threading as _threading
    import traceback as _tb
    import stat as _stat
    import subprocess as _subprocess

    # ── Environment snapshot ────────────────────────────────────────────────
    log.info("[GESTURE] ============================================================")
    log.info("[GESTURE] _run_gesture() ENTRY")
    log.info(f"[GESTURE]   Python version : {_sys.version}")
    log.info(f"[GESTURE]   Platform       : {_platform.platform()}")
    log.info(f"[GESTURE]   Thread         : {_threading.current_thread().name}"
             f"  is_main={_threading.current_thread() is _threading.main_thread()}")
    try:
        _loop = asyncio.get_running_loop()
        log.info(f"[GESTURE]   Event loop type: {type(_loop).__name__}")
    except Exception as _le:
        log.error(f"[GESTURE]   get_running_loop() FAILED: {_le!r}")

    # ── Path diagnostics ────────────────────────────────────────────────────
    log.info("[GESTURE] --- PATH CHECKS ---")
    for _label, _p in [
        ("GESTURE_PYTHON",  GESTURE_PYTHON),
        ("GESTURE_SCRIPT",  GESTURE_SCRIPT),
        ("GESTURE_RESULTS", GESTURE_RESULTS),
        ("video_path",      video_path or "(not provided)"),
    ]:
        _exists = os.path.exists(_p) if _p else False
        _isfile = os.path.isfile(_p) if _p else False
        log.info(f"[GESTURE]   {_label}")
        log.info(f"[GESTURE]     path    : {_p!r}")
        log.info(f"[GESTURE]     exists  : {_exists}  isfile: {_isfile}")
        if _exists and _isfile:
            try:
                _st = os.stat(_p)
                log.info(f"[GESTURE]     size    : {_st.st_size} bytes")
                log.info(f"[GESTURE]     mode    : {oct(_stat.S_IMODE(_st.st_mode))}")
            except Exception as _se:
                log.error(f"[GESTURE]     stat() failed: {_se!r}")

    if not os.path.isfile(GESTURE_PYTHON):
        raise RuntimeError(f"Gesture Python not found: {GESTURE_PYTHON}")
    if not os.path.isfile(GESTURE_SCRIPT):
        raise RuntimeError(f"Gesture script not found: {GESTURE_SCRIPT}")

    # ── Quick sanity-check: can this Python executable actually run? ─────────
    log.info("[GESTURE] --- PYTHON EXECUTABLE SMOKE TEST (subprocess.run) ---")
    try:
        _tr = _subprocess.run(
            [GESTURE_PYTHON, "--version"],
            capture_output=True, text=True, timeout=15,
        )
        log.info(f"[GESTURE]   returncode : {_tr.returncode}")
        log.info(f"[GESTURE]   stdout     : {_tr.stdout.strip()!r}")
        log.info(f"[GESTURE]   stderr     : {_tr.stderr.strip()!r}")
    except Exception as _te:
        log.error(f"[GESTURE]   smoke test FAILED: {type(_te).__name__}: {_te!r}")
        log.error(f"[GESTURE]   traceback:\n{_tb.format_exc()}")

    # ── Build command ────────────────────────────────────────────────────────
    ranges = [f"{float(s['start_s'])}-{float(s['end_s'])}" for s in segs]
    log.info(f"[GESTURE] URL   : {url}")
    log.info(f"[GESTURE] Ranges: {ranges}")

    cmd = [GESTURE_PYTHON, GESTURE_SCRIPT, url, *ranges, "--output", GESTURE_RESULTS, "--cache-dir", GESTURE_CACHE_DIR]
    if force:
        cmd.append("--force-reanalyze")
    if video_path and os.path.isfile(video_path):
        cmd.extend(["--video-file", video_path])
        log.info(f"[GESTURE] Using pre-downloaded video: {video_path}")

    log.info(f"[GESTURE] --- FULL COMMAND ({len(cmd)} args) ---")
    for _i, _arg in enumerate(cmd):
        log.info(f"[GESTURE]   cmd[{_i}] = {_arg!r}")

    # ── Launch via asyncio.create_subprocess_exec ────────────────────────────
    log.info("[GESTURE] Calling asyncio.create_subprocess_exec() ...")
    try:
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        log.info(f"[GESTURE] Subprocess launched — PID={proc.pid}")
    except Exception as e:
        log.error("[GESTURE] *** asyncio.create_subprocess_exec() FAILED ***")
        log.error(f"[GESTURE]   type(e)   : {type(e).__name__}")
        log.error(f"[GESTURE]   repr(e)   : {repr(e)}")
        log.error(f"[GESTURE]   str(e)    : {str(e)!r}")
        log.error(f"[GESTURE]   e.args    : {e.args!r}")
        log.error(f"[GESTURE]   errno     : {getattr(e, 'errno', 'N/A')}")
        log.error(f"[GESTURE]   winerror  : {getattr(e, 'winerror', 'N/A')}")
        log.error(f"[GESTURE]   strerror  : {getattr(e, 'strerror', 'N/A')}")
        log.error(f"[GESTURE]   full traceback:\n{_tb.format_exc()}")
        raise RuntimeError(
            f"Could not launch gesture subprocess: {type(e).__name__}: {repr(e)}"
        )

    # ── Wait for completion ──────────────────────────────────────────────────
    log.info(f"[GESTURE] Waiting for PID={proc.pid} (timeout=3600s) ...")
    try:
        stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=3600)
    except asyncio.TimeoutError:
        proc.kill()
        log.error("[GESTURE] Subprocess timed out after 60 min")
        raise RuntimeError("Gesture analysis timed out (60-min limit).")

    stdout_text = stdout.decode("utf-8", errors="replace").strip()
    stderr_text = stderr.decode("utf-8", errors="replace").strip()

    log.info(f"[GESTURE] Return code : {proc.returncode}")
    log.info(f"[GESTURE] STDOUT ({len(stdout_text)} chars):\n{stdout_text}")
    if stderr_text:
        log.warning(f"[GESTURE] STDERR ({len(stderr_text)} chars):\n{stderr_text}")

    if proc.returncode != 0:
        raise RuntimeError(
            f"Gesture script exited {proc.returncode}.\n"
            f"STDERR: {stderr_text}\n"
            f"STDOUT: {stdout_text}"
        )

    if not os.path.exists(GESTURE_RESULTS):
        log.error(f"[GESTURE] results.json NOT FOUND at: {GESTURE_RESULTS}")
        raise RuntimeError("Gesture script produced no results.json.")

    log.info(f"[GESTURE] Loading results.json: {GESTURE_RESULTS}")
    with open(GESTURE_RESULTS, "r", encoding="utf-8") as f:
        raw = json.load(f)
    log.info(f"[GESTURE] Raw JSON top-level keys: {list(raw.keys())}")

    full = read_cache(GESTURE_CACHE_DIR, url, video_path)
    if full is None:
        raise RuntimeError('Gesture subprocess did not produce a valid full-video cache.')
    data = segment_view(full, ranges_view)

    seg_count = len(data.get("per_second_metrics", {}))
    log.info(f"[GESTURE] Done — {seg_count} segment(s) in per_second_metrics")
    log.info("[GESTURE] ============================================================")
    data["_cache_hit"] = False
    return data

@app.get("/")
def serve_dashboard():
    with open(os.path.join(_HERE, 'dashboard.html'), encoding='utf-8') as stream:
        html = stream.read()
    for asset in ('dashboard.css', 'dashboard.js', 'gesture-visuals.js', 'sync-playback.js'):
        with open(os.path.join(_HERE, asset), 'rb') as stream:
            version = hashlib.sha256(stream.read()).hexdigest()[:12]
        html = re.sub(r'(?<=")' + re.escape(asset) + r'(?:\?[^\"]*)?(?=")',
                      lambda match: f'{asset}?v={version}', html)
    return HTMLResponse(html, headers={'Cache-Control': 'no-store'})

@app.get("/dashboard.css")
def serve_css():
    return FileResponse(os.path.join(_HERE, 'dashboard.css'), media_type="text/css", headers={'Cache-Control': 'no-cache'})

@app.get("/dashboard.js")
def serve_js():
    return FileResponse(os.path.join(_HERE, 'dashboard.js'), media_type="application/javascript", headers={'Cache-Control': 'no-cache'})

@app.get("/sync-playback.js")
def serve_sync_playback():
    return FileResponse(os.path.join(_HERE, 'sync-playback.js'), media_type="application/javascript", headers={'Cache-Control': 'no-cache'})

@app.get("/api/analyze/default")
async def analyze_default():
    try:
        result = analyze(url=DEFAULT_VIDEO_URL)
        data = asdict(result)
        data["_source"] = "default"
        data["_default_url"] = DEFAULT_VIDEO_URL
        return JSONResponse(content=data)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/api/analyze/segments")
async def analyze_segments_default():
    try:
        result = analyze_video_segments(
            url=DEFAULT_VIDEO_URL,
            segments=DEFAULT_SEGMENTS,
            out_dir=OUT_DIRS["video1"],
            laugh_threshold=0.15,
            clip_prefix="video1",
        )
        return JSONResponse(content=result)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/api/analyze/segments/video2")
async def analyze_segments_video2():
    try:
        result = analyze_video_segments(
            url=VIDEO2_URL,
            segments=VIDEO2_SEGMENTS,
            out_dir=OUT_DIRS["video2"],
            laugh_threshold=0.15,
            clip_prefix="video2",
        )
        return JSONResponse(content=result)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/api/analyze/segments/video3")
async def analyze_segments_video3():
    try:
        result = analyze_video_segments(
            url=VIDEO3_URL,
            segments=VIDEO3_SEGMENTS,
            out_dir=OUT_DIRS["video3"],
            laugh_threshold=0.15,
            clip_prefix="video3",
        )
        return JSONResponse(content=result)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/api/analyze/segments/custom")
async def analyze_segments_custom(url: str = Form(...), segments: str = Form(...)):
    import json
    try:
        segs = json.loads(segments)
        result = analyze_video_segments(url=url, segments=segs)
        return JSONResponse(content=result)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/api/analyze/full")
async def analyze_full(url: str = Form(...), segments: str = Form(...), force_gesture: bool = Form(False)):
    """Run audio + gesture analysis concurrently; return merged results."""
    log.info("=== /api/analyze/full called ===")
    log.info(f"  URL     : {url}")
    log.info(f"  Segments: {segments[:200]}")

    try:
        segs = json.loads(segments)
    except Exception as e:
        log.error(f"  Bad segments JSON: {e}")
        raise HTTPException(status_code=400, detail="segments must be valid JSON.")
    if not segs:
        raise HTTPException(status_code=400, detail="No segments provided.")

    try:
        for seg in segs:
            start, end = float(seg['start_s']), float(seg['end_s'])
            if not math.isfinite(start) or not math.isfinite(end) or start < 0 or end <= start:
                raise ValueError('Invalid range')
            if 'label' not in seg:
                raise ValueError('Missing label')
    except (ValueError, TypeError, KeyError) as exc:
        raise HTTPException(status_code=400, detail='Segments must have a label and finite nonnegative start/end times with end > start.') from exc

    log.info(f"  Parsed {len(segs)} segment(s): {[s['label'] for s in segs]}")

    # Download the video MP4 once before launching either task.
    # - The audio task calls download_video_file internally; it finds the file
    #   already on disk and skips the network request entirely.
    # - The gesture subprocess receives --video-file and never calls yt-dlp.
    # This eliminates two simultaneous downloads of the same URL.
    video_id = URL_TO_ID.get(url, "custom")
    out_dir = OUT_DIRS[video_id]
    log.info(f"  video_id={video_id}  out_dir={out_dir}")

    log.info("[SHARED] Pre-downloading video...")
    shared_video = None
    try:
        shared_video = await asyncio.to_thread(
            lambda: download_video_file(url, out_dir)
        )
        log.info(f"[SHARED] Video ready: {shared_video}")
    except Exception as e:
        log.warning(f"[SHARED] Pre-download failed — tasks will download independently: {e}")

    cached_audio = await asyncio.to_thread(
        load_cached_segment_analysis, out_dir, url, segs
    )
    if cached_audio is not None:
        log.info("[AUDIO] Reusing complete saved segment analysis")
        audio_task = asyncio.sleep(0, result=cached_audio)
        audio_cache_hit = True
    else:
        log.info("[AUDIO] Starting audio analysis in thread...")
        audio_task = asyncio.to_thread(
            lambda: analyze_video_segments(url=url, segments=segs, out_dir=out_dir, clip_prefix=video_id)
        )
        audio_cache_hit = False

    log.info("[GESTURE] Starting gesture analysis...")
    gesture_task = _run_gesture(url, segs, video_path=shared_video, force=force_gesture)

    log.info("Waiting for both tasks to complete...")
    audio_result, gesture_result = await asyncio.gather(
        audio_task, gesture_task, return_exceptions=True
    )

    # Audio result
    if isinstance(audio_result, Exception):
        log.error(f"[AUDIO] FAILED: {audio_result}")
        raise HTTPException(status_code=500, detail=str(audio_result))
    log.info(f"[AUDIO] Success — {len(audio_result.get('segments', []))} segment(s) returned")

    # Gesture result
    if isinstance(gesture_result, Exception):
        log.error(f"[GESTURE] FAILED: {gesture_result}")
        payload = dict(audio_result)
        payload["gesture"] = None
        payload["gesture_error"] = str(gesture_result)
        payload["gesture_cache_hit"] = False
    else:
        log.info("[GESTURE] Success — merging into response")
        payload = dict(audio_result)
        payload["gesture_cache_hit"] = bool(gesture_result.pop("_cache_hit", False))
        payload["gesture"] = gesture_result

    payload["audio_cache_hit"] = audio_cache_hit

    log.info("=== /api/analyze/full complete ===")
    return JSONResponse(content=payload)

@app.post("/api/analyze/url")
async def analyze_url(url: str = Form(...)):
    if not url or not url.startswith("http"):
        raise HTTPException(status_code=400, detail="Invalid URL")
    try:
        result = analyze(url=url)
        data = asdict(result)
        data["_source"] = "url"
        return JSONResponse(content=data)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/api/analyze/upload")
async def analyze_upload(file: UploadFile = File(...)):
    allowed_types = ["video/mp4", "video/quicktime", "video/x-msvideo", "video/webm"]
    if file.content_type not in allowed_types:
        raise HTTPException(status_code=400, detail=f"Unsupported file type: {file.content_type}")
    try:
        file_bytes = await file.read()
        result = analyze(file_bytes=file_bytes, file_name=file.filename)
        data = asdict(result)
        data["_source"] = "upload"
        return JSONResponse(content=data)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/api/punchlines/video1")
async def get_punchlines_video1():
    cache_path = os.path.join(OUT_DIRS["video1"], "segment_analysis.json")
    if not os.path.exists(cache_path):
        raise HTTPException(status_code=404, detail="Run /api/analyze/segments first.")
    with open(cache_path) as f:
        data = json.load(f)
    pa = data.get("punchline_analysis", [])
    if not pa:
        raise HTTPException(status_code=404, detail="No punchline data found. Re-run analysis.")
    return JSONResponse(content={"punchline_analysis": pa})

@app.get("/api/punchlines/video2")
async def get_punchlines_video2():
    cache_path = os.path.join(OUT_DIRS["video2"], "segment_analysis.json")
    if not os.path.exists(cache_path):
        raise HTTPException(status_code=404, detail="Run /api/analyze/segments/video2 first.")
    with open(cache_path) as f:
        data = json.load(f)
    pa = data.get("punchline_analysis", [])
    if not pa:
        raise HTTPException(status_code=404, detail="No punchline data found. Re-run analysis.")
    return JSONResponse(content={"punchline_analysis": pa})

@app.get("/api/punchlines/video3")
async def get_punchlines_video3():
    cache_path = os.path.join(OUT_DIRS["video3"], "segment_analysis.json")
    if not os.path.exists(cache_path):
        raise HTTPException(status_code=404, detail="Run an analysis of video 3 first.")
    with open(cache_path) as f:
        data = json.load(f)
    pa = data.get("punchline_analysis", [])
    if not pa:
        raise HTTPException(status_code=404, detail="No punchline data found. Re-run analysis.")
    return JSONResponse(content={"punchline_analysis": pa})

@app.get("/api/clips/{video_id}/{filename}")
async def serve_clip(video_id: str, filename: str):
    """Serve a clip, scoped per video so same-named parts never collide."""
    out_dir = OUT_DIRS.get(video_id)
    if not out_dir:
        raise HTTPException(status_code=400, detail=f"Unknown video id: {video_id}")
    clip_path = os.path.join(out_dir, "clips", os.path.basename(filename))
    if os.path.exists(clip_path):
        return FileResponse(clip_path, media_type="video/mp4")
    raise HTTPException(status_code=404, detail=f"Clip not found: {filename}")


@app.get("/api/clips/{filename}")
async def serve_legacy_clip(filename: str):
    """Serve clips referenced by caches created before per-video URL scoping."""
    safe_name = os.path.basename(filename)
    for out_dir in OUT_DIRS.values():
        clip_path = os.path.join(out_dir, "clips", safe_name)
        if os.path.isfile(clip_path):
            return FileResponse(clip_path, media_type="video/mp4")
    raise HTTPException(status_code=404, detail=f"Clip not found: {filename}")

@app.get("/api/video/full")
async def serve_full_video(url: str):
    """Serve the already-downloaded source video for synchronized chart playback."""
    video_id = URL_TO_ID.get(url, "custom")
    video_path = os.path.join(OUT_DIRS[video_id], "video_full.mp4")
    if not os.path.isfile(video_path):
        raise HTTPException(status_code=404, detail="Analyze this video before opening synchronized playback.")
    return FileResponse(video_path, media_type="video/mp4", headers={"Cache-Control": "private, max-age=3600"})

@app.get("/api/gesture/results")
async def get_gesture_results(url: str = None, segments: str = None):
    """Return this video's complete cached timeline and requested segment views."""
    if url:
        full = read_cache(GESTURE_CACHE_DIR, url)
        if full is None:
            raise HTTPException(status_code=404, detail='No current full-video gesture cache for this URL. Run Analyze first.')
        try:
            requested = json.loads(segments) if segments else []
            ranges = [(float(s['start_s']), float(s['end_s'])) for s in requested]
            return JSONResponse(segment_view(full, ranges))
        except (ValueError, TypeError, KeyError) as exc:
            raise HTTPException(status_code=400, detail='Invalid gesture segment ranges.') from exc
    # Keep the legacy no-URL endpoint available for the debug dashboard.
    if not os.path.isfile(GESTURE_RESULTS):
        raise HTTPException(status_code=404, detail='Run gesture analysis first.')
    with open(GESTURE_RESULTS, 'r', encoding='utf-8') as stream:
        latest = json.load(stream)
    if latest.get('metadata', {}).get('pipeline_version') != PIPELINE_VERSION:
        raise HTTPException(status_code=404, detail='Legacy gesture results need full-video reanalysis.')
    return JSONResponse(latest)

@app.get("/api/health")
def health():
    return {"status": "ok", "service": "LaughLab", "default_video": DEFAULT_VIDEO_URL}


@app.get('/api/gesture/evidence')
async def get_frame_evidence(url: str, second: int):
    try:
        full, evidence = await asyncio.to_thread(read_evidence, GESTURE_CACHE_DIR, url, second)
        return JSONResponse(dict(evidence, summary=full['full_timeline'][second],
                                 generation=full['metadata']['evidence_generation']))
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except (ValueError, KeyError, TypeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get('/gesture-visuals.js')
async def serve_gesture_visuals():
    return FileResponse(os.path.join(_HERE, 'gesture-visuals.js'), media_type='application/javascript', headers={'Cache-Control': 'no-cache'})


@app.get('/api/gesture/frame')
async def get_frame_image(url: str, frame: int, generation: str):
    try:
        async with FRAME_EXTRACTION_LIMIT:
            path = await asyncio.to_thread(frame_image, GESTURE_CACHE_DIR, url, frame, generation)
        return FileResponse(path, media_type='image/jpeg', headers={'Cache-Control': 'private, max-age=86400'})
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except Exception as exc:
        log.exception('Frame extraction failed')
        raise HTTPException(status_code=500, detail='Could not extract the video frame.') from exc

if __name__ == "__main__":
    # reload=False is required on Windows — reload=True forces SelectorEventLoop
    # which raises NotImplementedError when asyncio.create_subprocess_exec is called.
    uvicorn.run("app:app", host="0.0.0.0", port=8000, reload=False)
