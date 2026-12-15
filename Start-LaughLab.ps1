[CmdletBinding()]
param([int]$Port = 8000)

$ErrorActionPreference = 'Stop'
$repoRoot = $PSScriptRoot
$workspaceRoot = [IO.Path]::GetFullPath((Join-Path $repoRoot '..'))
$project = Join-Path $repoRoot 'CSE_524_AdvancedProject'
$python = Join-Path $project 'venv\Scripts\python.exe'
$gesturePython = Join-Path $repoRoot 'gestureanalysis\mediapipe_env\Scripts\python.exe'

if (-not (Test-Path -LiteralPath $python)) { throw "Main environment missing: $python`nFollow NEW_LAPTOP_SETUP.md first." }
if (-not (Test-Path -LiteralPath $gesturePython)) { throw "MediaPipe environment missing: $gesturePython`nFollow NEW_LAPTOP_SETUP.md first." }
$ffmpeg = Get-Command ffmpeg.exe -ErrorAction SilentlyContinue
$ffmpegPath = if ($ffmpeg) { $ffmpeg.Source } else { $null }
if (-not $ffmpegPath) {
    $bundledFfmpeg = Get-ChildItem -LiteralPath (Join-Path $workspaceRoot '.runtime\ffmpeg') -Filter ffmpeg.exe -File -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($bundledFfmpeg) { $ffmpegPath = $bundledFfmpeg.FullName }
}
if (-not $ffmpegPath) { throw 'FFmpeg was not found on PATH or in .runtime\ffmpeg. Install it and open a new PowerShell window.' }

$keyCandidates = @((Join-Path $workspaceRoot 'apikey'),(Join-Path $repoRoot 'apikey'))
$keyFile = $keyCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if ($keyFile) {
    $keyValue = (Get-Content -LiteralPath $keyFile -Raw -Encoding UTF8).Trim()
    if ($keyValue.StartsWith('GROQ_API_KEY=')) { $keyValue = $keyValue.Split('=',2)[1].Trim() }
    $keyValue = $keyValue.Trim('"').Trim("'")
    if ($keyValue) { $env:GROQ_API_KEY = $keyValue }
}

$cache = Join-Path $workspaceRoot '.runtime\cache'
New-Item -ItemType Directory -Force -Path $cache | Out-Null
$env:PATH = "$(Split-Path -Parent $ffmpegPath);$env:PATH"
$env:PYTHONUTF8 = '1'
$env:PYTHONIOENCODING = 'utf-8'
$env:OMP_NUM_THREADS = '4'
$env:XDG_CACHE_HOME = $cache
$env:TFHUB_CACHE_DIR = Join-Path $cache 'tfhub'
$env:NLTK_DATA = Join-Path $cache 'nltk_data'
$env:MPLCONFIGDIR = Join-Path $cache 'matplotlib'
$env:LAUGHLAB_MEDIA_CACHE_DIR = Join-Path $cache 'media'
$env:LAUGHLAB_GESTURE_CACHE_DIR = Join-Path $cache 'gesture\videos'

Write-Host "LaughLab project: $project"
Write-Host "Media cache: $env:LAUGHLAB_MEDIA_CACHE_DIR"
Write-Host "Gesture cache: $env:LAUGHLAB_GESTURE_CACHE_DIR"
Write-Host "Dashboard: http://localhost:$Port" -ForegroundColor Green
Set-Location -LiteralPath $project
& $python -m uvicorn app:app --host 0.0.0.0 --port $Port
