"""
CLI entrypoint for SongSync Cutter backend (called by Premiere Pro CEP panel or terminal).
Streams newline-delimited JSON messages:
  {"type": "progress", "pct": 45, "msg": "..."}
  {"type": "result", "data": { ... }}
  {"type": "error", "error": "..."}
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import traceback

from engine import match_song_in_video


def emit(obj: dict) -> None:
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def main() -> int:
    parser = argparse.ArgumentParser(description="SongSync Cutter Audio Matching CLI")
    parser.add_argument("--video", required=True, help="Path to video (or camera audio) file")
    parser.add_argument("--song", required=True, help="Path to reference song file (.wav/.flac/.mp3/.m4a/...)")
    parser.add_argument("--min-duration", type=float, default=4.0, help="Minimum take duration in seconds")
    parser.add_argument("--out-json", default="", help="Optional path to write final JSON result")
    args = parser.parse_args()

    try:
        if not os.path.isfile(args.video):
            raise FileNotFoundError(f"Video file not found: {args.video}")
        if not os.path.isfile(args.song):
            raise FileNotFoundError(f"Song file not found: {args.song}")

        def on_progress(pct: int, msg: str) -> None:
            emit({"type": "progress", "pct": pct, "msg": msg})

        result = match_song_in_video(
            video_path=args.video,
            song_path=args.song,
            min_take_duration_sec=args.min_duration,
            progress_cb=on_progress,
        )

        if args.out_json:
            os.makedirs(os.path.dirname(os.path.abspath(args.out_json)), exist_ok=True)
            with open(args.out_json, "w", encoding="utf-8") as f:
                json.dump(result, f, indent=2)

        emit({"type": "result", "data": result})
        return 0
    except Exception as exc:
        emit({
            "type": "error",
            "error": str(exc),
            "traceback": traceback.format_exc(),
        })
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
