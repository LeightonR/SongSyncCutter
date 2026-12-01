$ErrorActionPreference = "Stop"
foreach ($id in @("com.songsynccutter.premiere", "com.antigravity.songsynccutter")) {
    $dir = Join-Path $env:APPDATA "Adobe\CEP\extensions\$id"
    if (Test-Path $dir) {
        Remove-Item -Recurse -Force $dir
        Write-Host "Removed $dir" -ForegroundColor Green
    }
}
Write-Host "SongSync Cutter uninstalled cleanly." -ForegroundColor Cyan
