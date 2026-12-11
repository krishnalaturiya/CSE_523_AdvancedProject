[CmdletBinding()]
param(
    [string]$ArchivePath,
    [string]$WorkspaceRoot,
    [ValidateSet('video1','video2','video3')]
    [string[]]$VideoIds = @('video1','video2','video3')
)

$ErrorActionPreference = 'Stop'

function Resolve-WorkspaceRoot([string]$Requested) {
    if ($Requested) { return [IO.Path]::GetFullPath($Requested) }
    $parent = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
    if (Test-Path -LiteralPath (Join-Path $parent '.runtime\cache')) { return $parent }
    if (Test-Path -LiteralPath (Join-Path $PSScriptRoot '.runtime\cache')) { return $PSScriptRoot }
    throw 'Could not find .runtime\cache. Pass -WorkspaceRoot with the folder containing .runtime.'
}

function Get-UrlKey([string]$Url) {
    $sha = [Security.Cryptography.SHA256]::Create()
    try { $bytes = $sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($Url)) }
    finally { $sha.Dispose() }
    return ([BitConverter]::ToString($bytes).Replace('-','').ToLowerInvariant()).Substring(0,16)
}

$workspace = Resolve-WorkspaceRoot $WorkspaceRoot
$cacheRoot = Join-Path $workspace '.runtime\cache'
if (-not $ArchivePath) { $ArchivePath = Join-Path $workspace 'LaughLab-Portable-Cache.tar.gz' }
$archive = [IO.Path]::GetFullPath($ArchivePath)
if (Test-Path -LiteralPath $archive) {
    throw "Archive already exists: $archive`nMove it, delete it, or pass a different -ArchivePath."
}
$archiveParent = Split-Path -Parent $archive
New-Item -ItemType Directory -Force -Path $archiveParent | Out-Null
if (-not (Get-Command tar.exe -ErrorAction SilentlyContinue)) { throw 'Windows tar.exe was not found.' }

$catalog = @{
    video1 = 'https://www.youtube.com/watch?v=WSx2gqeEyLE'
    video2 = 'https://www.youtube.com/watch?v=faNCfJL9008'
    video3 = 'https://www.youtube.com/watch?v=q1GGUSgRvlk'
}
$entries = [Collections.Generic.List[string]]::new()
$manifestVideos = @()
foreach ($id in $VideoIds) {
    $url = $catalog[$id]
    $key = Get-UrlKey $url
    $mediaRelative = "media/$id"
    $gestureJsonRelative = "gesture/videos/$key/gesture_full.json"
    $media = Join-Path $cacheRoot ($mediaRelative.Replace('/','\'))
    $gestureJson = Join-Path $cacheRoot ($gestureJsonRelative.Replace('/','\'))
    if (-not (Test-Path -LiteralPath (Join-Path $media 'video_full.mp4'))) { throw "Missing cached video: $media\video_full.mp4" }
    if (-not (Test-Path -LiteralPath $gestureJson)) { throw "Missing gesture cache: $gestureJson" }
    $gesture = Get-Content -LiteralPath $gestureJson -Raw | ConvertFrom-Json
    if ($gesture.metadata.video_url -ne $url) { throw "Gesture URL mismatch in $gestureJson" }
    $generation = [string]$gesture.metadata.evidence_generation
    if ($generation -notmatch '^[0-9a-f]{32}$') { throw "Invalid evidence generation in $gestureJson" }
    $evidenceRelative = "gesture/videos/$key/evidence-$generation"
    $evidence = Join-Path $cacheRoot ($evidenceRelative.Replace('/','\'))
    if (-not (Test-Path -LiteralPath $evidence -PathType Container)) { throw "Missing evidence folder: $evidence" }
    $entries.Add($mediaRelative)
    $entries.Add($gestureJsonRelative)
    $entries.Add($evidenceRelative)
    $manifestVideos += [pscustomobject]@{
        id = $id; url = $url; gesture_key = $key; evidence_generation = $generation
        media_path = $mediaRelative; gesture_json = $gestureJsonRelative; evidence_path = $evidenceRelative
    }
}

$manifestName = '.laughlab-portable-cache-manifest.json'
$manifestPath = Join-Path $cacheRoot $manifestName
$manifest = [pscustomobject]@{
    format_version = 1
    created_utc = [DateTime]::UtcNow.ToString('o')
    project = 'LaughLab'
    videos = $manifestVideos
}
try {
    [IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json -Depth 8), [Text.UTF8Encoding]::new($false))
    Push-Location $cacheRoot
    try {
        & tar.exe -czf $archive $manifestName @entries
        if ($LASTEXITCODE -ne 0) { throw "tar.exe failed with exit code $LASTEXITCODE" }
    } finally { Pop-Location }
} finally {
    Remove-Item -LiteralPath $manifestPath -Force -ErrorAction SilentlyContinue
}
$size = [math]::Round((Get-Item -LiteralPath $archive).Length / 1MB, 1)
$hash = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant()
$checksumPath = "$archive.sha256"
[IO.File]::WriteAllText($checksumPath, "$hash  $([IO.Path]::GetFileName($archive))`n", [Text.UTF8Encoding]::new($false))
Write-Host "Portable LaughLab cache created: $archive" -ForegroundColor Green
Write-Host "Archive size: $size MB | Videos: $($VideoIds -join ', ')"
Write-Host "SHA-256 checksum: $checksumPath"
