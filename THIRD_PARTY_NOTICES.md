# Third-Party Notices & Trademark Disclaimers

## Trademark Notice

**Adobe®** and **Adobe Premiere Pro®** are registered trademarks or trademarks of Adobe Inc. in the United States and/or other countries. **SongSync Cutter** is an independent, community-built open-source extension and is **not affiliated with, endorsed by, sponsored by, or officially supported by Adobe Inc.**

Apple®, ProRes®, and Final Cut Pro® are trademarks of Apple Inc., registered in the U.S. and other countries.

---

## Third-Party Open-Source Software

SongSync Cutter itself is licensed under the **MIT License** (see [LICENSE](./LICENSE)). At runtime, SongSync Cutter invokes or depends on the following open-source projects, each of which remains subject to its own license terms:

| Project | Role | License | Homepage |
| :--- | :--- | :--- | :--- |
| **FFmpeg / FFprobe** | External CLI tool invoked as a separate process for audio decoding (`ffmpeg` / `ffprobe`) — not statically linked or redistributed inside this repository. | LGPL v2.1+ / GPL v2+ (depending on user's installed build) | https://ffmpeg.org |
| **NumPy** | Numerical array computing & FFT operations | BSD-3-Clause | https://numpy.org |
| **SciPy** | Digital signal processing (Butterworth filters, peak detection, polyphase resampling) | BSD-3-Clause | https://scipy.org |
| **librosa** | Log-mel spectrogram feature extraction | ISC License | https://librosa.org |
| **PySoundFile (`soundfile`)** | Audio I/O library | BSD-3-Clause | https://python-soundfile.readthedocs.io |

### No Media or Copyrighted Audio Included

This repository contains **no copyrighted audio, video, LUTs, or third-party proprietary binaries**. Users supply their own media files locally; all audio analysis runs **100% offline** on the user's machine with zero telemetry or cloud uploads.
