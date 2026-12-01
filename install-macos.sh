#!/usr/bin/env bash
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "$0")" && pwd)"
EXT_ID="com.songsynccutter.premiere"
CEP_ROOT="$HOME/Library/Application Support/Adobe/CEP/extensions"
TARGET_DIR="$CEP_ROOT/$EXT_ID"

echo ""
echo "=========================================================="
echo "   SongSync Cutter v1.0.0 — macOS Premiere Pro Installer  "
echo "=========================================================="
echo ""

export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

if ! command -v python3 >/dev/null 2>&1; then
  echo "[!] Python 3.9+ not found. Install via Homebrew (brew install python) or https://www.python.org/"
  exit 1
fi
PYTHON_BIN="$(command -v python3)"
echo "[OK] Found Python: $PYTHON_BIN"

if ! command -v ffmpeg >/dev/null 2>&1 || ! command -v ffprobe >/dev/null 2>&1; then
  echo "[!] FFmpeg / FFprobe not found."
  if command -v brew >/dev/null 2>&1; then
    echo "[..] Installing FFmpeg via Homebrew..."
    brew install ffmpeg
  else
    echo "    Please install FFmpeg via Homebrew ('brew install ffmpeg') and re-run."
    exit 1
  fi
fi
FFMPEG_DIR="$(dirname "$(command -v ffmpeg)")"
echo "[OK] Found FFmpeg: $(command -v ffmpeg)"

mkdir -p "$TARGET_DIR/backend"
cp -R "$PROJECT_ROOT/cep/"* "$TARGET_DIR/"
cp "$PROJECT_ROOT/backend/engine.py" "$PROJECT_ROOT/backend/cli.py" "$PROJECT_ROOT/backend/xml_export.py" "$TARGET_DIR/backend/"

CHOSEN_PY="$PYTHON_BIN"
if ! "$PYTHON_BIN" -c "import numpy, scipy, librosa, soundfile" >/dev/null 2>&1; then
  VENV_DIR="$TARGET_DIR/.venv"
  if [ ! -x "$VENV_DIR/bin/python3" ]; then
    echo "[..] Creating isolated Python virtual environment in $VENV_DIR..."
    "$PYTHON_BIN" -m venv "$VENV_DIR"
  fi
  echo "[..] Installing audio DSP dependencies..."
  "$VENV_DIR/bin/python3" -m pip install --upgrade pip --quiet
  "$VENV_DIR/bin/python3" -m pip install -r "$PROJECT_ROOT/requirements.txt"
  CHOSEN_PY="$VENV_DIR/bin/python3"
fi
echo "[OK] Python runtime ready: $CHOSEN_PY"

cat > "$TARGET_DIR/runtime_config.json" <<EOF
{
  "python": "$CHOSEN_PY",
  "cli_path": "$TARGET_DIR/backend/cli.py",
  "extra_path": "$FFMPEG_DIR",
  "version": "1.0.0"
}
EOF

for ver in 10 11 12 13 14 15; do
  defaults write "com.adobe.CSXS.$ver" PlayerDebugMode 1 || true
done

echo ""
echo "[SUCCESS] SongSync Cutter v1.0.0 installed to:"
echo "          $TARGET_DIR"
echo ""
echo "Next Steps:"
echo "  1. Restart Adobe Premiere Pro."
echo "  2. Open Window -> Extensions -> SongSync Cutter."
echo ""
