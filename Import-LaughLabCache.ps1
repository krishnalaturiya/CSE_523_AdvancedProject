[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)]
    [string]$ArchivePath,
    [string]$WorkspaceRoot
)

$ErrorActionPreference = 'Stop'

function Resolve-WorkspaceRoot([string]$Requested) {
    if ($Requested) { return [IO.Path]::GetFullPath($Requested) }
    $parent = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
    if (Test-Path -LiteralPath (Join-Path $parent '.runtime')) { return $parent }
    if (Test-Path -LiteralPath (Join-Path $PSScriptRoot '.runtime')) { return $PSScriptRoot }
    return $parent
}

function Copy-DirectoryContents([string]$Source,[string]$Destination) {
    New-Item -ItemType Directory -Force -Path $Destination | Out-Null
    Get-ChildItem -LiteralPath $Source -Force | ForEach-Object {
        Copy-Item -LiteralPath $_.FullName -Destination $Destination -Recurse -Force
    }
}

function Get-SourceSignature([IO.FileInfo]$File) {
    $epochTicks = [DateTime]::new(1970,1,1,0,0,0,[DateTimeKind]::Utc).Ticks
    $mtimeNs = [long](($File.LastWriteTimeUtc.Ticks - $epochTicks) * 100)
    return [pscustomobject]@{ size = [long]$File.Length; mtime_ns = $mtimeNs }
}

$workspace = Resolve-WorkspaceRoot $WorkspaceRoot
$archive = [IO.Path]::GetFullPath($ArchivePath)
if (-not (Test-Path -LiteralPath $archive -PathType Leaf)) { throw "Archive not found: $archive" }
$checksumPath = "$archive.sha256"
if (Test-Path -LiteralPath $checksumPath -PathType Leaf) {
    $expectedHash = ((Get-Content -LiteralPath $checksumPath -Raw).Trim() -split '\s+')[0].ToLowerInvariant()
    $actualHash = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($expectedHash -ne $actualHash) { throw 'Cache archive checksum verification failed. Copy the archive again.' }
    Write-Host 'Cache archive checksum verified.' -ForegroundColor Green
}
if (-not (Get-Command tar.exe -ErrorAction SilentlyContinue)) { throw 'Windows tar.exe was not found.' }
$runtime = Join-Path $workspace '.runtime'
$cacheRoot = Join-Path $runtime 'cache'
$staging = Join-Path $runtime ('.cache-import-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $staging | Out-Null

try {
    $listed = @(& tar.exe -tzf $archive)
    if ($LASTEXITCODE -ne 0) { throw 'Could not list the cache archive.' }
    foreach ($entry in $listed) {
        $normalized = ([string]$entry).Replace('\','/')
        if ($normalized.StartsWith('/') -or $normalized -match '^[A-Za-z]:' -or ($normalized.Split('/') -contains '..')) {
            throw "Unsafe archive entry: $entry"
        }
    }
    & tar.exe -xzf $archive -C $staging
    if ($LASTEXITCODE -ne 0) { throw "tar.exe extraction failed with exit code $LASTEXITCODE" }
    $manifestPath = Join-Path $staging '.laughlab-portable-cache-manifest.json'
    if (-not (Test-Path -LiteralPath $manifestPath)) { throw 'This is not a LaughLab portable cache archive: manifest missing.' }
    $manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
    if ($manifest.format_version -ne 1 -or -not $manifest.videos) { throw 'Unsupported or empty LaughLab cache manifest.' }

    New-Item -ItemType Directory -Force -Path $cacheRoot | Out-Null
    foreach ($item in $manifest.videos) {
        $sourceMedia = Join-Path $staging ([string]$item.media_path).Replace('/','\')
        $sourceGestureJson = Join-Path $staging ([string]$item.gesture_json).Replace('/','\')
        $sourceEvidence = Join-Path $staging ([string]$item.evidence_path).Replace('/','\')
        if (-not (Test-Path -LiteralPath (Join-Path $sourceMedia 'video_full.mp4'))) { throw "Archive is missing $($item.id) video_full.mp4" }
        if (-not (Test-Path -LiteralPath $sourceGestureJson)) { throw "Archive is missing $($item.id) gesture_full.json" }
        if (-not (Test-Path -LiteralPath $sourceEvidence -PathType Container)) { throw "Archive is missing $($item.id) evidence" }

        $targetMedia = Join-Path $cacheRoot ([string]$item.media_path).Replace('/','\')
        $targetGestureDir = Join-Path $cacheRoot ("gesture\videos\$($item.gesture_key)")
        Copy-DirectoryContents $sourceMedia $targetMedia
        New-Item -ItemType Directory -Force -Path $targetGestureDir | Out-Null
        Copy-Item -LiteralPath $sourceGestureJson -Destination (Join-Path $targetGestureDir 'gesture_full.json') -Force
        Copy-DirectoryContents $sourceEvidence (Join-Path $targetGestureDir ("evidence-$($item.evidence_generation)"))

        $targetVideo = Get-Item -LiteralPath (Join-Path $targetMedia 'video_full.mp4')
        $targetGestureJson = Join-Path $targetGestureDir 'gesture_full.json'
        $gesture = Get-Content -LiteralPath $targetGestureJson -Raw | ConvertFrom-Json
        if ($gesture.metadata.video_url -ne $item.url) { throw "Gesture URL mismatch for $($item.id)" }
        $gesture.metadata.source_video_path = $targetVideo.FullName
        $gesture.metadata.source_signature = Get-SourceSignature $targetVideo
        $expectedSeconds = [math]::Ceiling([double]$gesture.metadata.duration_s)
        $targetEvidence = Join-Path $targetGestureDir ("evidence-$($item.evidence_generation)")
        for ($second=0; $second -lt $expectedSeconds; $second++) {
            if (-not (Test-Path -LiteralPath (Join-Path $targetEvidence "$second.json"))) {
                throw "Evidence is incomplete for $($item.id): missing second $second"
            }
        }
        $temporaryJson = "$targetGestureJson.importing"
        [IO.File]::WriteAllText($temporaryJson, ($gesture | ConvertTo-Json -Depth 100), [Text.UTF8Encoding]::new($false))
        Move-Item -LiteralPath $temporaryJson -Destination $targetGestureJson -Force
        Write-Host "Imported $($item.id): audio, video, clips, movement, and evidence" -ForegroundColor Cyan
    }
    Write-Host "LaughLab cache import completed in: $cacheRoot" -ForegroundColor Green
    Write-Host 'Start LaughLab normally, then choose View Analysis for a saved video.'
} finally {
    Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue
}
