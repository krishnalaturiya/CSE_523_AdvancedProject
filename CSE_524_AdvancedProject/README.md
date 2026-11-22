# LaughLab 🎤 — Stand-Up Comedy Analyzer

## Project Structure

```
laughlab/
├── dashboard.html   ← Frontend only (HTML/CSS/JS). Never touches video.
├── analysis.py      ← All Python analysis logic. This is where YOU work.
├── app.py           ← FastAPI server connecting frontend ↔ analysis.py
└── README.md
```

## Quick Start

### 1. Install dependencies
```bash
pip install fastapi uvicorn python-multipart
```

### 2. Run the server
```bash
.\venv\Scripts\Activate.ps1
uvicorn app:app --reload --port 8000
```

### 3. Open the dashboard
Visit http://localhost:8000 in your browser.

---

## Where to Add Your Analysis Logic

Everything is in `analysis.py`. Each function has a clear TODO comment:

| Function | What it does | Replace with |
|---|---|---|
| `download_video()` | Downloads from URL | `yt-dlp` |
| `extract_audio()` | Pulls audio from video | `ffmpeg` |
| `detect_laughter()` | Core laugh detection | `librosa`, `pyAudioAnalysis`, custom ML |
| `find_laugh_peaks()` | Finds peak moments | Already works once `detect_laughter` is real |
| `classify_crowd_emotions()` | Emotion categories | Audio classifier or Whisper |
| `generate_key_moments()` | Timestamps + descriptions | Whisper transcript + NLP |

## Recommended Python Libraries

```bash
pip install librosa          # Audio analysis
pip install openai-whisper   # Speech-to-text for transcript analysis  
pip install yt-dlp           # Download YouTube/Vimeo videos
pip install numpy scipy      # Numerical processing
# ffmpeg must be installed system-wide: brew install ffmpeg / apt install ffmpeg
```

## API Endpoints

| Method | Endpoint | Description |
|---|---|---|
| GET | `/` | Serves dashboard.html |
| POST | `/api/analyze/url` | Analyze video from URL |
| POST | `/api/analyze/upload` | Analyze uploaded video file |
| GET | `/api/health` | Health check |

Interactive API docs available at: http://localhost:8000/docs

## Full-video gesture analysis

The dashboard analyzes the entire video in one continuous MediaPipe pass.
Tracking and velocity history continue across seconds and segment boundaries.
Each second stores all 12 metrics. Unavailable measurements are `null`; a
detected hand count of zero remains `0`.

Each URL has a separate full timeline cache, identified by pipeline version and
source-file signature. Segments select seconds where `start_s <= second < end_s`.
Changing segment boundaries reuses saved gesture measurements. Audio analysis
keeps its existing behavior.

`POST /api/analyze/full` accepts the existing `url` and JSON `segments` form
fields, plus optional `force_gesture=true`. The dashboard exposes this as
**Reprocess full-video gestures**. Old segment-only caches are invalidated.
Failed or incomplete processing cannot replace a valid full-video cache.

`GET /api/gesture/results?url=...&segments=...` returns the requested video's
`metadata`, `full_timeline`, and segment views in `segments` and
`per_second_metrics`. The no-URL endpoint returns the latest completed result.
The bottom graph plots one line per selected metric across the complete original
video, including time outside selected segments. Missing measurements show gaps.

Each segment has one gesture chart with 12 metric checkboxes. Hover over a line
to view a representative original video frame with the saved pose/hand landmarks.
The panel distinguishes the individual frame value from the per-second summary
(mean for movement measurements, maximum for hand count). Click a point to pin
the panel, then use the slider or previous/next buttons to inspect that second's
frames. Velocity previews also show the preceding tracked frame. Red body points
indicate low landmark visibility; highlighted points and lines identify the
selected metric. These are model estimates, not ground-truth annotations.

The overall chart marks every segment start/end with a vertical dashed line and
labels the ranges; shaded gaps distinguish time outside the selected segments.

Pipeline version 3 stores per-frame evidence in an `evidence-<generation>` folder
beside the summary cache, one JSON file per second. Each frame records its source
frame index, timestamp, metrics, landmarks, visibility, crop transforms, and prior
tracked frame references. Existing version 2 caches require one reprocessing run.
`GET /api/gesture/evidence?url=...&second=...` returns that second's evidence.
`GET /api/gesture/frame?url=...&frame=...&generation=...` extracts an exact source
frame using FFmpeg and reuses the generated JPEG on later requests. Opening a
preview never reruns MediaPipe. Images are created on demand; inference evidence
uses disk space proportional to video length. Matching generation and source-file
checks prevent old landmarks from being displayed against a changed video.

The cache directory defaults to `gestureanalysis/cache`, configurable through
`LAUGHLAB_GESTURE_CACHE_DIR`. The workspace launcher uses
`.runtime/cache/gesture/videos/<URL hash>/gesture_full.json` and keeps a latest
snapshot at `.runtime/cache/gesture/results.json` for the debug dashboard.

Run regression checks from the workspace root:

```powershell
& .\CSE_523_AdvancedProject\gestureanalysis\mediapipe_env\Scripts\python.exe -m unittest discover -s .\CSE_523_AdvancedProject\gestureanalysis\tests -v
```
