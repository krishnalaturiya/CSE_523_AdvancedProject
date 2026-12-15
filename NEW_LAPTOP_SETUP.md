# LaughLab: complete setup on a new Windows laptop

This guide recreates the working LaughLab environment from a clean Windows 10/11 laptop. It uses two Python 3.11 environments because the audio pipeline and MediaPipe pipeline require different dependency sets.

## What you need

- Windows 10 or Windows 11, 64-bit
- At least 20 GB of free disk space
- A stable internet connection for the first installation
- Your Groq API key
- Optional: `LaughLab-Portable-Cache.tar.gz` and its `.sha256` file from the original laptop

Run every command in **PowerShell**. Commands marked “new PowerShell” require closing and reopening PowerShell first.

## 1. Install Git, Python 3.11, and FFmpeg

Open PowerShell and run:

```powershell
winget install --id Git.Git --exact --source winget --accept-package-agreements --accept-source-agreements
winget install --id Python.Python.3.11 --exact --source winget --accept-package-agreements --accept-source-agreements
winget install --id Gyan.FFmpeg --exact --source winget --accept-package-agreements --accept-source-agreements
```

Close PowerShell and open a **new PowerShell window** so the updated `PATH` is loaded. Verify the tools:

```powershell
git --version
py -3.11 --version
ffmpeg -version
```

Python must report version `3.11.x`. Do not use Python 3.12 or 3.13 for this project.

If `winget` is unavailable, install Git, 64-bit Python 3.11, and FFmpeg manually, then make sure `git`, `py`, and `ffmpeg` work from a new PowerShell window.

## 2. Clone the repository

The following commands reproduce the same folder layout used by the working laptop:

```powershell
New-Item -ItemType Directory -Force -Path "$HOME\CSE524" | Out-Null
Set-Location "$HOME\CSE524"
git clone https://github.com/krishnalaturiya/CSE_523_AdvancedProject.git
Set-Location .\CSE_523_AdvancedProject
git switch main
git pull origin main
```

Verify the current branch:

```powershell
git status --short --branch
```

It should show `main...origin/main` without modified project files.

## 3. Allow project scripts in this PowerShell session

This changes policy only for the current PowerShell process:

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
```

## 4. Create the main audio/server environment

From the repository root (`CSE_523_AdvancedProject`), run:

```powershell
py -3.11 -m venv .\CSE_524_AdvancedProject\venv
& .\CSE_524_AdvancedProject\venv\Scripts\python.exe -m pip install --upgrade pip wheel "setuptools==80.9.0"
& .\CSE_524_AdvancedProject\venv\Scripts\python.exe -m pip install "numpy==1.26.4" "tensorflow==2.15.1" "tensorflow-hub==0.16.1" "tf-keras==2.15.1"
& .\CSE_524_AdvancedProject\venv\Scripts\python.exe -m pip install -r .\CSE_524_AdvancedProject\requirements.txt
```

This environment runs FastAPI, Whisper, YAMNet, audio processing, Groq punchline detection, and the dashboard server.

Verify the important imports:

```powershell
& .\CSE_524_AdvancedProject\venv\Scripts\python.exe -c "import fastapi, whisper, librosa, tensorflow, tensorflow_hub, groq; print('Audio/server environment OK')"
```

## 5. Create the separate MediaPipe environment

Run:

```powershell
py -3.11 -m venv .\gestureanalysis\mediapipe_env
& .\gestureanalysis\mediapipe_env\Scripts\python.exe -m pip install --upgrade pip wheel setuptools
& .\gestureanalysis\mediapipe_env\Scripts\python.exe -m pip install "numpy==1.26.4" "protobuf==4.25.9" "mediapipe==0.10.14" "opencv-contrib-python==4.11.0.86" "yt-dlp==2026.8.19"
```

Verify it:

```powershell
& .\gestureanalysis\mediapipe_env\Scripts\python.exe -c "import cv2, mediapipe, numpy; print('MediaPipe environment OK:', mediapipe.__version__)"
```

It should print MediaPipe `0.10.14`.

## 6. Save the Groq API key outside Git

The launcher reads the key from `CSE524\apikey`, which is outside the repository. Run this from the repository root:

```powershell
$secureKey = Read-Host "Paste the Groq API key" -AsSecureString
$key = [Net.NetworkCredential]::new('', $secureKey).Password
[IO.File]::WriteAllText((Join-Path (Resolve-Path '..') 'apikey'), $key, [Text.UTF8Encoding]::new($false))
Remove-Variable key,secureKey
```

Do not add the `apikey` file to Git.

## 7. Import the prepared cached results

Skip this section if you want to process all videos from scratch.

Copy both files from the original laptop or cloud storage onto the new laptop:

- `LaughLab-Portable-Cache.tar.gz`
- `LaughLab-Portable-Cache.tar.gz.sha256`

Keep both files in the same folder. From the repository root, run:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\Import-LaughLabCache.ps1 -ArchivePath "C:\path\to\LaughLab-Portable-Cache.tar.gz"
```

The importer will:

1. Verify the SHA-256 checksum.
2. Restore the three downloaded videos.
3. Restore audio results and punchline clips.
4. Restore full-video movement results and frame evidence.
5. Rewrite absolute paths and video signatures for the new laptop.

A successful import ends with:

```text
LaughLab cache import completed
```

## 8. Run the regression tests

Run the movement tests before the presentation:

```powershell
& .\gestureanalysis\mediapipe_env\Scripts\python.exe -m unittest discover -s .\gestureanalysis\tests -v
```

The expected result is:

```text
Ran 19 tests
OK
```

Check that the server source imports successfully:

```powershell
& .\CSE_524_AdvancedProject\venv\Scripts\python.exe -m py_compile .\CSE_524_AdvancedProject\app.py
```

## 9. Start LaughLab

From the repository root, run:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\Start-LaughLab.ps1
```

Keep that PowerShell window open. When startup finishes, open:

```text
http://localhost:8000
```

You can also open it from PowerShell:

```powershell
Start-Process "http://localhost:8000"
```

Stop the server with `Ctrl+C` in its PowerShell window.

## 10. Verify cached results in the dashboard

1. Open `http://localhost:8000`.
2. Select Video 1, Video 2, or Video 3.
3. Click **Analyze**.
4. Confirm the dashboard reports that saved audio and movement results were loaded.
5. Open **Audience Reaction Over Time**, **Movement Over Time**, and **Show It All Together**.
6. Confirm video playback, moving playhead, graph seeking, metric selection, and evidence frames work.

The first request can take a few seconds while Python imports TensorFlow. Cached videos should not rerun Whisper, YAMNet, or MediaPipe.

## 11. Analyze a new YouTube video

Use the **Try a New Video** tab and enter its URL and performance timestamps. The first new analysis may download:

- The YouTube video through `yt-dlp`
- The Whisper model
- YAMNet from TensorFlow Hub
- The NLTK VADER lexicon

This requires internet access and can take several minutes. Later runs reuse local files under:

```text
CSE524\.runtime\cache
```

## Updating the project later

Stop the server, open PowerShell in the repository, and run:

```powershell
git switch main
git pull origin main
```

If `requirements.txt` changed, update the main environment:

```powershell
& .\CSE_524_AdvancedProject\venv\Scripts\python.exe -m pip install -r .\CSE_524_AdvancedProject\requirements.txt
```

## Common problems

### Port 8000 is already in use

Find the process:

```powershell
Get-NetTCPConnection -LocalPort 8000 -State Listen | Select-Object LocalAddress,LocalPort,OwningProcess
```

If it is an old LaughLab server, stop that PID and restart:

```powershell
Stop-Process -Id <PID>
powershell -NoProfile -ExecutionPolicy Bypass -File .\Start-LaughLab.ps1
```

### `ffmpeg` is not recognized

Close PowerShell and open a new window, then run:

```powershell
ffmpeg -version
```

If it still fails, reinstall FFmpeg or add its `bin` folder to the Windows `PATH`.

### PowerShell blocks a script

Run it with the explicit bypass form:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\Start-LaughLab.ps1
```

### The cache importer reports a checksum failure

Copy both archive files again. Keep the `.tar.gz` and `.sha256` files together without renaming only one of them.

### The dashboard processes a prepared video again

Check that the import completed under:

```text
CSE524\.runtime\cache\media
CSE524\.runtime\cache\gesture\videos
```

Then restart LaughLab and use exactly the prepared Video 1, Video 2, or Video 3 tab with its existing timestamps.

### Groq authentication fails

Recreate `CSE524\apikey`, ensure it contains only the API key, and restart the server.

## Minimal command checklist

After Git, Python 3.11, and FFmpeg are installed, the essential command order is:

```powershell
Set-Location "$HOME\CSE524"
git clone https://github.com/krishnalaturiya/CSE_523_AdvancedProject.git
Set-Location .\CSE_523_AdvancedProject
py -3.11 -m venv .\CSE_524_AdvancedProject\venv
& .\CSE_524_AdvancedProject\venv\Scripts\python.exe -m pip install --upgrade pip wheel "setuptools==80.9.0"
& .\CSE_524_AdvancedProject\venv\Scripts\python.exe -m pip install "numpy==1.26.4" "tensorflow==2.15.1" "tensorflow-hub==0.16.1" "tf-keras==2.15.1"
& .\CSE_524_AdvancedProject\venv\Scripts\python.exe -m pip install -r .\CSE_524_AdvancedProject\requirements.txt
py -3.11 -m venv .\gestureanalysis\mediapipe_env
& .\gestureanalysis\mediapipe_env\Scripts\python.exe -m pip install --upgrade pip wheel setuptools
& .\gestureanalysis\mediapipe_env\Scripts\python.exe -m pip install "numpy==1.26.4" "protobuf==4.25.9" "mediapipe==0.10.14" "opencv-contrib-python==4.11.0.86" "yt-dlp==2026.8.19"
powershell -NoProfile -ExecutionPolicy Bypass -File .\Import-LaughLabCache.ps1 -ArchivePath "C:\path\to\LaughLab-Portable-Cache.tar.gz"
powershell -NoProfile -ExecutionPolicy Bypass -File .\Start-LaughLab.ps1
```
