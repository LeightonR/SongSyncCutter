<#
.SYNOPSIS
  Universal Windows Installer for SongSync Cutter (Adobe Premiere Pro 2022-2027+ / Beta).
.DESCRIPTION
  Reflexively verifies Python 3.9+, installs any missing audio-DSP dependencies
  into an isolated virtual environment (without polluting global Python), locates
  FFmpeg/FFprobe, installs the self-contained Premiere Pro CEP extension, and
  enables Adobe CEP PlayerDebugMode for CSXS 10-15.
#>
param(
    [switch]$ForceVenv,
    [switch]$SkipDepCheck
)

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$ExtId = "com.songsynccutter.premiere"
$LegacyExtId = "com.antigravity.songsynccutter"
$CepRoot = Join-Path $env:APPDATA "Adobe\CEP\extensions"
$TargetDir = Join-Path $CepRoot $ExtId
$LegacyDir = Join-Path $CepRoot $LegacyExtId

Write-Host ""
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "   SongSync Cutter v1.0.0 — Premiere Pro Studio Installer " -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host ""

# 1. Resolve Python 3.9+
function Find-Python {
    foreach ($candidate in @("python", "py")) {
        $cmd = Get-Command $candidate -ErrorAction SilentlyContinue
        if ($cmd) {
            $args = if ($candidate -eq "py") { @("-3", "-c", "import sys; print(sys.executable); print(sys.version_info >= (3,9))") }
                    else { @("-c", "import sys; print(sys.executable); print(sys.version_info >= (3,9))") }
            $out = & $cmd.Source @args 2>$null
            if ($LASTEXITCODE -eq 0 -and $out.Count -ge 2 -and $out[1].Trim() -eq "True") {
                return $out[0].Trim()
            }
        }
    }
    return $null
}

$PythonExe = Find-Python
if (-not $PythonExe) {
    Write-Host "[!] Python 3.9+ was not found on PATH." -ForegroundColor Yellow
    $winget = Get-Command winget -ErrorAction SilentlyContinue
    if ($winget) {
        Write-Host "    Tip: Run 'winget install Python.Python.3.12' and re-run this installer." -ForegroundColor Yellow
    } else {
        Write-Host "    Please install Python 3.10+ from https://www.python.org/downloads/ (check 'Add to PATH')." -ForegroundColor Yellow
    }
    throw "Python 3.9+ is required."
}
Write-Host "[OK] Found Python: $PythonExe" -ForegroundColor Green

# 2. Check FFmpeg & FFprobe
$FfmpegCmd = Get-Command ffmpeg -ErrorAction SilentlyContinue
$FfprobeCmd = Get-Command ffprobe -ErrorAction SilentlyContinue
if (-not $FfmpegCmd -or -not $FfprobeCmd) {
    Write-Host "[!] FFmpeg / FFprobe not found on PATH." -ForegroundColor Yellow
    $winget = Get-Command winget -ErrorAction SilentlyContinue
    if ($winget) {
        Write-Host "    Installing FFmpeg automatically via winget (Gyan.FFmpeg)..." -ForegroundColor Cyan
        & winget install --id Gyan.FFmpeg -e --accept-source-agreements --accept-package-agreements
        $env:PATH = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path", "User")
        $FfmpegCmd = Get-Command ffmpeg -ErrorAction SilentlyContinue
    }
    if (-not $FfmpegCmd) {
        throw "FFmpeg is required. Install it via 'winget install Gyan.FFmpeg' or https://ffmpeg.org/download.html and re-run."
    }
}
$ExtraPath = Split-Path -Parent $FfmpegCmd.Source
Write-Host "[OK] Found FFmpeg: $($FfmpegCmd.Source)" -ForegroundColor Green

# 3. Clean up any legacy pre-1.0 extension ID to avoid duplicate menu items
if (Test-Path $LegacyDir) {
    Write-Host "[..] Removing legacy extension folder ($LegacyExtId)..." -ForegroundColor DarkGray
    Remove-Item -Recurse -Force $LegacyDir -ErrorAction SilentlyContinue
}

# 4. Copy CEP UI, assets, ExtendScript host, and Python backend
if (-not (Test-Path $CepRoot)) {
    New-Item -ItemType Directory -Force -Path $CepRoot | Out-Null
}
if (Test-Path $TargetDir) {
    # Preserve existing .venv if reinstalling
    Get-ChildItem $TargetDir -Exclude ".venv" | Remove-Item -Recurse -Force
} else {
    New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null
}

Copy-Item -Recurse -Force (Join-Path $ProjectRoot "cep\*") $TargetDir

$BackendTarget = Join-Path $TargetDir "backend"
New-Item -ItemType Directory -Force -Path $BackendTarget | Out-Null
foreach ($f in @("engine.py", "cli.py", "xml_export.py")) {
    $srcF = Join-Path $ProjectRoot "backend\$f"
    if (Test-Path $srcF) { Copy-Item -Force $srcF $BackendTarget }
}

# 5. Verify Python DSP libraries (or auto-bootstrap isolated .venv)
$ChosenPython = $PythonExe
if (-not $SkipDepCheck) {
    $checkCode = "import numpy, scipy, librosa, soundfile; print('OK')"
    $depsOk = $false
    if (-not $ForceVenv) {
        $chk = & $PythonExe -c $checkCode 2>$null
        if ($LASTEXITCODE -eq 0 -and ($chk -join "").Trim() -eq "OK") {
            $depsOk = $true
            Write-Host "[OK] Python audio DSP dependencies verified (numpy, scipy, librosa, soundfile)." -ForegroundColor Green
        }
    }

    if (-not $depsOk) {
        $VenvDir = Join-Path $TargetDir ".venv"
        $VenvPy = Join-Path $VenvDir "Scripts\python.exe"
        if (-not (Test-Path $VenvPy)) {
            Write-Host "[..] Creating isolated Python virtual environment in $VenvDir..." -ForegroundColor Cyan
            & $PythonExe -m venv $VenvDir
        }
        Write-Host "[..] Installing SongSync Cutter DSP dependencies into isolated .venv..." -ForegroundColor Cyan
        & $VenvPy -m pip install --upgrade pip --quiet
        & $VenvPy -m pip install -r (Join-Path $ProjectRoot "requirements.txt")
        $ChosenPython = $VenvPy
        Write-Host "[OK] Isolated .venv ready: $ChosenPython" -ForegroundColor Green
    }
}

# 6. Write UTF-8 (no BOM) runtime_config.json
$RuntimeCfg = @{
    python     = $ChosenPython
    cli_path   = (Join-Path $BackendTarget "cli.py")
    extra_path = $ExtraPath
    version    = "1.0.0"
}
$RuntimeJson = $RuntimeCfg | ConvertTo-Json -Depth 4
[System.IO.File]::WriteAllText((Join-Path $TargetDir "runtime_config.json"), $RuntimeJson, [System.Text.UTF8Encoding]::new($false))

# 7. Enable Adobe CEP PlayerDebugMode for CSXS 10-15 (Premiere Pro 2022 - 2027+ / Beta)
foreach ($ver in @("CSXS.10", "CSXS.11", "CSXS.12", "CSXS.13", "CSXS.14", "CSXS.15")) {
    $regPath = "HKCU:\Software\Adobe\$ver"
    if (-not (Test-Path $regPath)) {
        New-Item -Path $regPath -Force | Out-Null
    }
    New-ItemProperty -Path $regPath -Name "PlayerDebugMode" -Value "1" -PropertyType String -Force | Out-Null
}

Write-Host ""
Write-Host "[SUCCESS] SongSync Cutter v1.0.0 installed to:" -ForegroundColor Green
Write-Host "          $TargetDir" -ForegroundColor White
Write-Host ""
Write-Host "Next Steps:" -ForegroundColor Cyan
Write-Host "  1. Restart Adobe Premiere Pro."
Write-Host "  2. Open Window -> Extensions -> SongSync Cutter."
Write-Host ""
