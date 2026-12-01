<p align="center">
  <img src="docs/assets/hero-banner.png" alt="SongSync Cutter — Sub-Millisecond Multi-Take Auto-Sync for Adobe Premiere Pro" width="100%" />
</p>

<p align="center">
  <img src="docs/assets/logo.png" alt="SongSync Cutter Logo" width="84" />
</p>

<h1 align="center">SongSync Cutter</h1>

<p align="center">
  <strong>Drop one continuous camera take and one master song into Premiere Pro.<br/>Get every single take auto-detected, sub-millisecond synced, razor-cut, and color-safely linked in seconds.</strong>
</p>

<p align="center">
  <a href="https://leightonr.github.io/SongSyncCutter/"><img src="https://img.shields.io/badge/Website-SongSync%20Cutter-2563EB?style=for-the-badge" alt="Product Website" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-3B82F6?style=for-the-badge" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/Premiere%20Pro-2022%20%E2%80%93%202027%2B%20%26%20Beta-8B5CF6?style=for-the-badge" alt="Premiere Pro 2022-2027+" />
  <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS-10B981?style=for-the-badge" alt="Windows & macOS" />
  <img src="https://img.shields.io/badge/Precision-48%20kHz%20Sub--Millisecond-06B6D4?style=for-the-badge" alt="48 kHz Sub-Millisecond" />
  <img src="https://img.shields.io/badge/100%25%20Offline-Zero%20Cloud%20Uploads-27272A?style=for-the-badge" alt="100% Offline" />
</p>

---

## Stop Manually Scrubbing Music Video & Dance Takes

When you roll continuously on set—shooting **5, 10, or 25 takes** of a track in one giant ProRes RAW / MP4 / MXF camera file—manually hunting down every start, lining up beats, trimming dead air, and syncing the master `.wav`/`.flac`/`.mp3` burns hours.

**SongSync Cutter** automates the entire sync-and-cut pipeline inside **Adobe Premiere Pro**:

- **Finds Every Single Take Automatically** — Even if one continuous camera clip contains multiple full or partial runs of the same track, started mid-song, stopped early, or interrupted by talking on set.
- **48 kHz Sub-Millisecond Precision** — Locks every take down to sub-sample / microsecond precision (`254,016,000,000` Premiere ticks/sec) using a 4-stage DSP pipeline (Log-Mel Spectral Discovery → 48 kHz Onset-Envelope Lock-In → Polarity-Invariant GCC-PHAT + Parabolic Sub-Sample Interpolation → Exact Start/End Boundary Tracing).
- **Immune to Electronic / 4-Bar Loops & On-Set Noise** — Resolves repeating chorus/beat ambiguity via 48 kHz phase correlation, automatically ignores silent SDI/recorder channels (e.g., 4-channel Atomos Shogun / Sony FX6 recordings), and handles room reverb & polarity inversion effortlessly.
- **Two Sync Modes + Color-Safe Playable Reel Flattener**:
  - **Stack Over Master Song (`V1–VN` over `A1`)** — Multicam-style stacked takes aligned directly over one master track, with camera scratch audio muted and take markers dropped automatically.
  - **Cut Reel + Paired Song (`V1 + A1`)** — Sequential cut takes with tick-exact paired song slices underneath each cut.
  - **Flatten & Link (100% Color-Safe)** — Turns any already-graded stacked sequence into a single-track `V1 + A1` natively linked playable reel while preserving **100% of Premiere Pro 27 Color stacks (`Adjust 1` / `CompoundComponent`), `ACEScct`, Lumetri Color, `ProRes RAW` source settings, and Adjustment Layers**—and automatically turns on hidden track eyeballs.
- **100% Local & Private** — Runs completely offline on your machine. No accounts, no subscriptions, no telemetry.

---

## How It Works

<p align="center">
  <img src="docs/assets/workflow-diagram.png" alt="SongSync Cutter 3-Step Workflow" width="100%" />
</p>

---

## Studio-Grade Premiere Pro Interface

<p align="center">
  <img src="docs/assets/ui-preview.png" alt="SongSync Cutter Studio UI" width="460" />
</p>

### Built to Work Reliably on Every Machine
- **Modern Floating Studio Bridge (`127.0.0.1`)**: Legacy Adobe CEP (`Chrome 99`) can suffer from blank-panel GPU compositing bugs on newer Windows 11 / RTX 50-series / high-DPI systems. SongSync Cutter solves this reflexively by running a live local Node.js bridge inside Premiere Pro and opening a crisp, frameless Premiere-themed studio window (`--app` mode) with **100% live 2-way ExtendScript control**—zero blank screens, ever.
- **Interactive Visual Timeline Sync Map**: See every detected take positioned proportionally across your song before cutting, and click any block to jump your Premiere Pro playhead straight to that take.
- **Universal Format Support**: Works with `.wav`, `.flac`, `.mp3`, `.m4a`, `.aac`, `.ogg`, `.aiff` songs and `.mov` (including ProRes RAW), `.mp4`, `.mxf`, `.mkv`, `.avi` camera footage.
- **Premiere XML Export**: Export any detected take alignment as an Adobe Premiere Pro-compatible Final Cut Pro 7 XML (`xmeml v4`) in one click.

---

## Installation (Windows & macOS)

### Prerequisites
- **Adobe Premiere Pro** `2022` through `2027+` (including Beta)
- **Python 3.9+** ([python.org](https://www.python.org/downloads/) — check *"Add Python to PATH"* on Windows)
- **FFmpeg** (automatically installed via `winget` on Windows or `brew` on macOS if missing)

### Windows (One-Click)
1. Download or clone this repository.
2. Double-click **`Install-Windows.bat`** (or run PowerShell):
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\install.ps1
   ```
   The installer automatically verifies Python 3.9+, locates/installs FFmpeg, bootstraps an isolated `.venv` if any DSP libraries (`numpy`, `scipy`, `librosa`, `soundfile`) are missing, installs the self-contained CEP extension, and enables `PlayerDebugMode` for `CSXS.10–15`.
3. Restart **Adobe Premiere Pro** and open **Window → Extensions → SongSync Cutter**.

### macOS (Apple Silicon & Intel)
```bash
git clone https://github.com/LeightonR/SongSyncCutter.git
cd SongSyncCutter
chmod +x install-macos.sh
./install-macos.sh
```
Restart **Adobe Premiere Pro** and open **Window → Extensions → SongSync Cutter**.

### Uninstall
- **Windows:** `powershell -ExecutionPolicy Bypass -File .\uninstall.ps1`
- **macOS:** `rm -rf "$HOME/Library/Application Support/Adobe/CEP/extensions/com.songsynccutter.premiere"`

---

## Quick Start Guide

1. **Bring Media Into Your Sequence**
   - Drop your camera footage on a video track (`V1`) and your master song (`.wav`, `.flac`, `.mp3`, `.m4a`) underneath it on an audio track (`A1`).
   - *(Or use the **Import & Logs** tab to browse directly from disk—SongSync Cutter imports the files and auto-creates a sequence matching your camera's native frame rate and resolution.)*
2. **Open SongSync Cutter**
   - Go to **Window → Extensions → SongSync Cutter**.
   - Confirm the auto-detected **Camera Footage Clip** and **Reference Master Song**.
3. **Sync & Auto-Cut**
   - Choose **Stack Over Master Song** or **Cut Reel + Paired Song**.
   - Click **Analyze & Auto-Cut** (or **Analyze Only** to inspect detected takes on the Visual Timeline Sync Map before applying).
   - Non-destructive cloning is ON by default—your original sequence is never overwritten.
4. **Optional: Flatten & Link Into a Color-Safe Playable Reel**
   - After color grading your stacked takes, switch to the **Flatten & Link** tab and click **Flatten Stacked Takes → Single-Track Playable Reel (V1 + A1 Linked)**.
   - Every take lands sequentially on `V1` natively linked to its exact synced song slice on `A1`, with all Premiere 27 Color stacks, `ACEScct`, Lumetri, and Adjustment Layers 100% preserved.

---

## Signal Processing Architecture

| Stage | Method | Purpose |
| :--- | :--- | :--- |
| **1. Audio Ingest** | `ffprobe` + 48 kHz `f32le` FFmpeg pipe + RMS auto-channel gate | Fast audio-only extraction even from 40+ GB ProRes RAW `.MOV` files; automatically drops silent SDI/recorder channels. |
| **2. Multi-Take Discovery** | 16 kHz 40-band z-normalized Log-Mel sliding FFT correlation + Top-6 peak offset clustering | Finds all full and partial takes regardless of reverb, EQ, talking over speakers, or polarity inversion. |
| **3. Sub-Millisecond Lock** | 48 kHz bandpass onset-envelope lock-in (`±350 ms`) → polarity-invariant `abs(GCC-PHAT)` (`±3 ms`) + parabolic interpolation | Eliminates room-reflection jumps, resolves repeating 4-bar electronic loops, and achieves sub-sample (~0.02–0.5 ms) accuracy. |
| **4. Boundary & Tick Sync** | 50 ms local envelope correlation + quiet-intro onset snap → `254,016,000,000` ticks/sec | Cuts exact start & end of each take and preserves micro-millisecond sync even across frame-snapped video cuts. |

---

## Standalone CLI Usage

You can also run the 48 kHz matching engine directly from any terminal or pipeline:

```bash
python backend/cli.py \
  --video "/path/to/footage.mov" \
  --song "/path/to/master_song.wav" \
  --min-duration 4 \
  --out-json results.json
```

And export a Premiere Pro XML sequence directly:

```bash
python backend/xml_export.py results.json output_sync.xml "My Shoot [SongSync]"
```

---

## Legal, License & Trademarks

- Released under the **[MIT License](./LICENSE)** — free for personal, commercial, studio, and open-source use.
- See **[THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)** for third-party open-source attributions and legal notices.
- *Adobe® and Adobe Premiere Pro® are registered trademarks of Adobe Inc. SongSync Cutter is an independent open-source project and is not affiliated with, endorsed by, or sponsored by Adobe Inc.*
