# Contributing to SongSync Cutter

Contributions, bug reports, and feature ideas are welcome!

## Development Setup

1. Clone the repository and run the platform installer:
   - **Windows:** `.\install.ps1` (or double-click `Install-Windows.bat`)
   - **macOS:** `chmod +x ./install-macos.sh && ./install-macos.sh`
2. Test the 48 kHz matching backend directly from the command line:
   ```bash
   python backend/cli.py --video /path/to/camera.mov --song /path/to/song.wav
   ```
3. Preview the studio UI in any browser without Premiere Pro by serving `cep/ui_app.html` via the bridge and appending `?demo=1`.

## Pull Request Guidelines

- Keep `cep/jsx/host.jsx` strictly **ExtendScript ES3-compatible** (no `let`/`const`, no arrow functions, no template literals).
- Ensure all timeline mutations remain **non-destructive by default** (clone sequences via `SSC_cloneSequenceSafe` so a user's graded sequence is never overwritten).
- Never commit personal media files, `.prproj` files, or machine-specific paths.
- All contributions are submitted under the repository's [MIT License](./LICENSE).
