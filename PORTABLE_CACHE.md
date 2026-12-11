# Moving saved LaughLab results to another computer

The three prepared videos use local caches that are too large for the Git repository. The export and import scripts move the current audio results, downloaded videos, clips, movement timelines, and frame evidence in one archive.

## On the current computer

Open PowerShell in the repository root and run:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\Export-LaughLabCache.ps1
```

The default output is `LaughLab-Portable-Cache.tar.gz` in the workspace folder containing `.runtime`. Copy that archive and its `.sha256` checksum file to Google Drive, OneDrive, or a USB drive.

## On the new computer

First clone and set up LaughLab so the workspace contains the repository and `.runtime`. Then copy the archive onto the computer and run this from the repository root:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\Import-LaughLabCache.ps1 -ArchivePath "C:\path\to\LaughLab-Portable-Cache.tar.gz"
```

When the checksum file is beside the archive, the importer verifies that the transfer was not corrupted. The importer then detects the workspace, installs the cache, and rewrites the movement cache paths and file signatures for the new computer. Start LaughLab normally and click **View Analysis**. The prepared videos should report that saved audio and movement results were loaded.

The archive is deliberately ignored by Git. Do not commit it: it contains large downloaded media and generated analysis evidence.
