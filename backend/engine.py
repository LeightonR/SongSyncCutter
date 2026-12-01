"""
SongSync Cutter - Sub-Millisecond Multi-Take Audio Matching Engine
================================================================
Finds every occurrence (full or partial take) of a reference song inside a
video/audio recording, aligns each take to sub-millisecond (microsecond)
precision at 48 kHz, and detects the exact beginning and end of each take.
"""

from __future__ import annotations

import json
import math
import os
import subprocess
import sys
import time
from dataclasses import dataclass, asdict
from typing import Callable, List, Optional, Tuple

import librosa
import numpy as np
from scipy.signal import butter, filtfilt, find_peaks, resample_poly

TICKS_PER_SECOND = 254016000000
TARGET_SR = 48000
COARSE_SR = 16000


def sec_to_ticks(sec: float) -> str:
    return str(int(round(sec * TICKS_PER_SECOND)))


def format_tc(sec: float) -> str:
    neg = sec < 0
    s = abs(sec)
    hrs = int(s // 3600)
    mins = int((s % 3600) // 60)
    rem = s % 60
    prefix = "-" if neg else ""
    if hrs > 0:
        return f"{prefix}{hrs:02d}:{mins:02d}:{rem:06.3f}"
    return f"{prefix}{mins:02d}:{rem:06.3f}"


@dataclass
class MediaInfo:
    path: str
    duration: float
    audio_channels: int
    audio_sample_rate: int
    video_fps: Optional[float]
    has_video: bool
    video_width: Optional[int] = None
    video_height: Optional[int] = None


@dataclass
class TakeMatch:
    take_index: int
    # Exact video_time - song_time in seconds (sub-millisecond / microsecond precision)
    offset_sec: float
    offset_ms: float
    offset_ticks: str
    # Exact video clip in/out points (beginning and end of when the track played)
    video_in_sec: float
    video_out_sec: float
    video_in_ticks: str
    video_out_ticks: str
    # Corresponding song in/out points
    song_in_sec: float
    song_out_sec: float
    song_in_ticks: str
    song_out_ticks: str
    duration_sec: float
    # Quality / diagnostic metrics
    mel_score: float
    env_zscore: float
    phat_zscore: float
    env_phat_diff_ms: float
    polarity_inverted: bool
    refinement_method: str
    # Human-readable timecodes
    video_in_tc: str
    video_out_tc: str
    song_in_tc: str
    song_out_tc: str


def _emit(cb: Optional[Callable[[int, str], None]], pct: int, msg: str) -> None:
    if cb is not None:
        cb(pct, msg)


def probe_media(path: str) -> MediaInfo:
    cmd = [
        "ffprobe",
        "-v", "error",
        "-show_entries", "format=duration",
        "-show_entries", "stream=codec_type,channels,sample_rate,r_frame_rate,avg_frame_rate,width,height",
        "-of", "json",
        path,
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, check=True)
    data = json.loads(res.stdout)
    duration = float(data.get("format", {}).get("duration", 0.0) or 0.0)
    audio_channels = 0
    audio_sr = TARGET_SR
    video_fps = None
    video_width = None
    video_height = None
    has_video = False

    for st in data.get("streams", []):
        ctype = st.get("codec_type")
        if ctype == "audio" and audio_channels == 0:
            audio_channels = int(st.get("channels", 1) or 1)
            audio_sr = int(st.get("sample_rate", TARGET_SR) or TARGET_SR)
        elif ctype == "video" and not has_video:
            has_video = True
            if st.get("width"):
                video_width = int(st["width"])
            if st.get("height"):
                video_height = int(st["height"])
            fr = st.get("r_frame_rate") or st.get("avg_frame_rate") or ""
            if "/" in fr:
                num, den = fr.split("/", 1)
                if float(den) > 0:
                    video_fps = float(num) / float(den)

    return MediaInfo(
        path=path,
        duration=duration,
        audio_channels=audio_channels,
        audio_sample_rate=audio_sr,
        video_fps=video_fps,
        has_video=has_video,
        video_width=video_width,
        video_height=video_height,
    )


def extract_audio_48k(
    path: str,
    channels: int = 1,
    start_sec: Optional[float] = None,
    duration_sec: Optional[float] = None,
) -> np.ndarray:
    """
    Extract audio at 48,000 Hz float32 via ffmpeg directly into a numpy array.
    If channels > 1, returns shape (N, channels) and auto-mixes active channels.
    """
    cmd = ["ffmpeg", "-v", "error"]
    if start_sec is not None and start_sec > 0:
        cmd += ["-ss", f"{start_sec:.6f}"]
    cmd += ["-i", path]
    if duration_sec is not None and duration_sec > 0:
        cmd += ["-t", f"{duration_sec:.6f}"]
    cmd += ["-vn", "-map", "0:a:0", "-ar", str(TARGET_SR)]
    if channels <= 1 or channels > 8:
        cmd += ["-ac", "1"]
        out_ch = 1
    else:
        out_ch = channels
    cmd += ["-f", "f32le", "pipe:1"]

    res = subprocess.run(cmd, capture_output=True, check=True)
    raw = np.frombuffer(res.stdout, dtype=np.float32)
    if out_ch == 1:
        return raw.copy()

    n_frames = len(raw) // out_ch
    arr = raw[: n_frames * out_ch].reshape(n_frames, out_ch)

    # Auto-select active channels (ignore dead/noise-floor channels like unused SDI/Shogun channels)
    rms = np.sqrt(np.mean(arr.astype(np.float64) ** 2, axis=0))
    max_rms = float(np.max(rms)) if len(rms) else 0.0
    if max_rms <= 1e-9:
        return arr[:, 0].copy()

    active = [i for i, r in enumerate(rms) if r >= 0.15 * max_rms]
    if not active:
        active = [int(np.argmax(rms))]

    # Align polarity/average active channels
    mono = np.mean(arr[:, active], axis=1).astype(np.float32)
    return mono


def _compute_norm_log_mel(audio_16k: np.ndarray, hop_length: int = 512) -> np.ndarray:
    mel = librosa.feature.melspectrogram(
        y=audio_16k,
        sr=COARSE_SR,
        n_fft=2048,
        hop_length=hop_length,
        n_mels=40,
        fmin=60.0,
        fmax=6000.0,
    )
    lm = np.log1p(10.0 * mel).astype(np.float32)
    mean = lm.mean(axis=0, keepdims=True)
    std = lm.std(axis=0, keepdims=True) + 1e-6
    return (lm - mean) / std


def _discover_candidate_offsets(
    vid_16k: np.ndarray,
    song_16k: np.ndarray,
    min_take_duration_sec: float = 4.0,
) -> Tuple[List[dict], np.ndarray, np.ndarray, float]:
    """
    Stage 1: Log-mel spectrogram sliding-window correlation with top-K peak voting
    and offset clustering. Handles multiple takes, partial takes, repeating beats,
    room reverb, polarity inversion, and speech over music.
    """
    hop_length = 512
    hop_s = hop_length / float(COARSE_SR)  # 0.032s

    ls = _compute_norm_log_mel(song_16k, hop_length=hop_length)  # (40, n_s)
    lv = _compute_norm_log_mel(vid_16k, hop_length=hop_length)   # (40, n_v)

    n_bands, n_s = ls.shape
    n_v = lv.shape[1]

    win_sec = min(4.5, max(2.5, min_take_duration_sec * 0.8))
    win = int(round(win_sec / hop_s))
    win = min(win, n_s, n_v)
    step = max(1, int(round(1.0 / hop_s)))  # 1.0s hop across video

    n_fft = 1 << int(math.ceil(math.log2(n_s + win)))
    S_fft = np.fft.rfft(ls, n_fft, axis=1)  # (40, n_fft//2+1)

    valid_len = n_s - win + 1
    peak_dist = max(1, int(round(2.0 / hop_s)))

    # Collect votes: (vid_sec, song_sec, offset_sec, score)
    votes: List[Tuple[float, float, float, float]] = []
    denom = float(win * n_bands)

    for vi in range(0, n_v - win + 1, step):
        v_patch = lv[:, vi : vi + win]
        V_fft = np.fft.rfft(v_patch[:, ::-1], n_fft, axis=1)
        corr = np.fft.irfft(np.sum(S_fft * V_fft, axis=0), n_fft)[win - 1 : n_s] / denom

        # Take top-6 local peaks above 0.55 so repeating loops don't hide the true offset
        pks, props = find_peaks(corr, height=0.55, distance=peak_dist)
        if len(pks) == 0:
            best = int(np.argmax(corr))
            if corr[best] >= 0.55:
                pks = np.array([best])
                heights = np.array([corr[best]])
            else:
                continue
        else:
            heights = props["peak_heights"]

        order = np.argsort(heights)[::-1][:6]
        vt = vi * hop_s
        for idx in order:
            si = int(pks[idx])
            sc = float(corr[si])
            st = si * hop_s
            votes.append((vt, st, vt - st, sc))

    if not votes:
        return [], ls, lv, hop_s

    # Cluster offsets using fine histogram (0.12s bins) + greedy peak merging
    offsets = np.array([v[2] for v in votes], dtype=np.float64)
    scores = np.array([v[3] for v in votes], dtype=np.float64)
    vtimes = np.array([v[0] for v in votes], dtype=np.float64)

    # Sort unique candidate centers by weighted vote density within +/- 0.25s
    tol = 0.25
    used = np.zeros(len(votes), dtype=bool)
    clusters: List[dict] = []

    # Build dense grid of candidate centers from vote offsets
    bin_w = 0.12
    o_min, o_max = float(offsets.min()) - 0.5, float(offsets.max()) + 0.5
    bins = np.arange(o_min, o_max + bin_w, bin_w)
    hist, edges = np.histogram(offsets, bins=bins, weights=scores)
    # Smooth histogram across adjacent bins (3-bin window = 0.36s)
    smooth_hist = np.convolve(hist, [0.5, 1.0, 0.5], mode="same")

    # Greedily extract peaks
    while True:
        best_bin = int(np.argmax(smooth_hist))
        if smooth_hist[best_bin] < 1.5:
            break
        center = 0.5 * (edges[best_bin] + edges[best_bin + 1])
        mask = (~used) & (np.abs(offsets - center) <= tol)
        if np.sum(mask) < 2:
            smooth_hist[best_bin] = 0.0
            continue

        # Refine center as weighted mean of cluster votes
        c_offs = offsets[mask]
        c_scs = scores[mask]
        c_vts = vtimes[mask]
        refined_off = float(np.sum(c_offs * c_scs) / np.sum(c_scs))

        # Re-select within tol of refined_off
        mask = (~used) & (np.abs(offsets - refined_off) <= tol)
        c_offs = offsets[mask]
        c_scs = scores[mask]
        c_vts = vtimes[mask]
        used |= mask

        # Zero out nearby bins in smooth_hist
        bin_centers = 0.5 * (edges[:-1] + edges[1:])
        smooth_hist[np.abs(bin_centers - refined_off) <= 0.6] = 0.0

        clusters.append({
            "offset": float(np.sum(c_offs * c_scs) / np.sum(c_scs)),
            "vote_count": int(len(c_vts)),
            "vote_weight": float(np.sum(c_scs)),
            "min_vt": float(np.min(c_vts)),
            "max_vt": float(np.max(c_vts)) + win_sec,
            "mean_score": float(np.mean(c_scs)),
        })

    return clusters, ls, lv, hop_s


def _trace_take_boundaries(
    offset_sec: float,
    ls: np.ndarray,
    lv: np.ndarray,
    hop_s: float,
    vid_dur: float,
    song_dur: float,
    min_take_duration_sec: float = 4.0,
) -> List[dict]:
    """
    Given a candidate offset, compute frame-by-frame mel similarity along the
    exact diagonal (song_t = vid_t - offset) and return ALL contiguous active
    islands (so a later accidental overlap with another take can never shadow
    the true take on the same diagonal).
    """
    n_s = ls.shape[1]
    n_v = lv.shape[1]
    off_frames = int(round(offset_sec / hop_s))

    v_start_f = max(0, off_frames)
    v_end_f = min(n_v, n_s + off_frames)
    if v_end_f - v_start_f < int(round(min_take_duration_sec / hop_s)):
        return []

    s_start_f = v_start_f - off_frames
    s_end_f = v_end_f - off_frames

    frame_sim = np.mean(lv[:, v_start_f:v_end_f] * ls[:, s_start_f:s_end_f], axis=0)

    k_smooth = 21
    sim_smooth = np.convolve(frame_sim, np.ones(k_smooth, dtype=np.float32) / k_smooth, mode="same")

    k_wide = 47
    sim_wide = np.convolve(frame_sim, np.ones(k_wide, dtype=np.float32) / k_wide, mode="same")

    active = sim_wide >= 0.58
    if not np.any(active):
        return []

    max_gap = int(round(2.5 / hop_s))
    idx = np.where(active)[0]
    islands = []
    cur_s = int(idx[0])
    cur_e = int(idx[0])
    for i in idx[1:]:
        if i - cur_e <= max_gap:
            cur_e = int(i)
        else:
            islands.append((cur_s, cur_e))
            cur_s = int(i)
            cur_e = int(i)
    islands.append((cur_s, cur_e))

    results: List[dict] = []
    for isl_s, isl_e in islands:
        while isl_s > 0 and sim_smooth[isl_s - 1] >= 0.48:
            isl_s -= 1
        while isl_e < len(sim_smooth) - 1 and sim_smooth[isl_e + 1] >= 0.48:
            isl_e += 1
        while isl_s < isl_e and sim_smooth[isl_s] < 0.48:
            isl_s += 1
        while isl_e > isl_s and sim_smooth[isl_e] < 0.48:
            isl_e -= 1

        dur = (isl_e - isl_s + 1) * hop_s
        if dur < min_take_duration_sec:
            continue

        mean_sim = float(np.mean(frame_sim[isl_s : isl_e + 1]))
        if mean_sim < 0.62:
            continue

        vid_in = (v_start_f + isl_s) * hop_s
        vid_out = min(vid_dur, (v_start_f + isl_e + 1) * hop_s)
        song_in = vid_in - offset_sec
        song_out = vid_out - offset_sec

        results.append({
            "offset": offset_sec,
            "vid_in": max(0.0, vid_in),
            "vid_out": min(vid_dur, vid_out),
            "song_in": max(0.0, song_in),
            "song_out": min(song_dur, song_out),
            "mean_sim": mean_sim,
            "integrated_sim": float(np.sum(frame_sim[isl_s : isl_e + 1])) * hop_s,
        })

    return results


def _refine_offset_48k(
    vid_48k: np.ndarray,
    song_48k: np.ndarray,
    approx_offset: float,
    vid_in: float,
    vid_out: float,
) -> Tuple[float, float, float, float, bool, str]:
    """
    Stage 2 & 3: Sub-millisecond (microsecond) alignment at 48,000 Hz.
    1. Onset-envelope cross-correlation (+/- 0.35s) -> locks onto unimodal direct-sound
       transient peak, immune to polarity inversion & room reflections.
    2. Polarity-invariant abs(GCC-PHAT) within +/- 3.0 ms of envelope peak + parabolic
       sub-sample interpolation -> microsecond-level precision!
    Returns: (exact_offset, env_z, phat_z, diff_ms, polarity_inverted, method)
    """
    sr = TARGET_SR
    # Use core active region (skip outer 0.5s edges if take > 6s)
    pad = 0.5 if (vid_out - vid_in) > 6.0 else 0.0
    t0 = vid_in + pad
    t1 = vid_out - pad
    # Cap correlation segment at 45s of highest-energy core for speed & minimal drift smearing
    if t1 - t0 > 45.0:
        t1 = t0 + 45.0

    search_win = 0.35
    margin = int(round(search_win * sr))
    vs = max(0, int(round(t0 * sr)))
    ve = min(len(vid_48k), int(round(t1 * sr)))
    ss = int(round((t0 - approx_offset) * sr)) - margin
    se = ss + (ve - vs) + 2 * margin

    if ss < 0:
        shift = -ss
        vs += shift
        ss = 0
    if se > len(song_48k):
        se = len(song_48k)
        ve = min(ve, vs + (se - ss) - 2 * margin)

    if ve - vs < sr:  # less than 1 second
        return approx_offset, 0.0, 0.0, 0.0, False, "coarse_mel"

    v_seg = vid_48k[vs:ve].astype(np.float64)
    s_seg = song_48k[ss:se].astype(np.float64)

    # --- Step 2: 48 kHz Onset-Envelope Lock-In ---
    b_bp, a_bp = butter(4, [200.0 / (sr / 2.0), 4000.0 / (sr / 2.0)], btype="band")
    b_lp, a_lp = butter(4, 60.0 / (sr / 2.0), btype="low")

    v_env = filtfilt(b_lp, a_lp, np.abs(filtfilt(b_bp, a_bp, v_seg)))
    s_env = filtfilt(b_lp, a_lp, np.abs(filtfilt(b_bp, a_bp, s_seg)))
    v_env = np.maximum(0.0, np.diff(v_env, prepend=v_env[0]))
    s_env = np.maximum(0.0, np.diff(s_env, prepend=s_env[0]))
    v_env -= np.mean(v_env)
    s_env -= np.mean(s_env)

    n = 1 << int(math.ceil(math.log2(len(v_env) + len(s_env))))
    cc_env = np.fft.irfft(np.fft.rfft(v_env, n) * np.conj(np.fft.rfft(s_env, n)), n)

    search_lags = np.arange(-2 * margin, 1)
    vals_env = cc_env[search_lags % n]
    best_i = int(np.argmax(vals_env))
    if 0 < best_i < len(vals_env) - 1:
        y0, y1, y2 = vals_env[best_i - 1], vals_env[best_i], vals_env[best_i + 1]
        denom = y0 - 2.0 * y1 + y2
        sub_env = 0.5 * (y0 - y2) / denom if abs(denom) > 1e-18 else 0.0
    else:
        sub_env = 0.0

    env_lag = float(search_lags[best_i]) + sub_env
    offset_env = (vs - (ss - env_lag)) / float(sr)
    env_z = float((vals_env[best_i] - np.mean(vals_env)) / (np.std(vals_env) + 1e-12))

    # --- Step 3: 48 kHz Polarity-Invariant GCC-PHAT within +/- 3.0 ms ---
    V = np.fft.rfft(v_seg, n)
    S = np.fft.rfft(s_seg, n)
    freqs = np.fft.rfftfreq(n, 1.0 / sr)
    mask = (freqs >= 80.0) & (freqs <= 6000.0)
    R = V * np.conj(S)
    R_phat = np.zeros_like(R)
    R_phat[mask] = R[mask] / (np.abs(R[mask]) + 1e-9)
    cc_phat = np.fft.irfft(R_phat, n)

    # Background noise stats across the +/- 0.35s search window
    bg_vals = cc_phat[search_lags % n]
    bg_mean = float(np.mean(bg_vals))
    bg_std = float(np.std(bg_vals)) + 1e-12

    # Tight +/- 3.0 ms window around onset-envelope lag
    tight_rad = int(round(0.003 * sr))  # 144 samples
    center_lag = int(round(env_lag))
    tight_lags = np.arange(center_lag - tight_rad, center_lag + tight_rad + 1)
    tight_vals = cc_phat[tight_lags % n]

    best_p = int(np.argmax(np.abs(tight_vals)))
    peak_val = float(tight_vals[best_p])
    phat_z = float((abs(peak_val) - abs(bg_mean)) / bg_std)
    polarity_inverted = peak_val < 0.0

    if 0 < best_p < len(tight_vals) - 1:
        y0, y1, y2 = tight_vals[best_p - 1], tight_vals[best_p], tight_vals[best_p + 1]
        denom = y0 - 2.0 * y1 + y2
        sub_p = 0.5 * (y0 - y2) / denom if abs(denom) > 1e-18 else 0.0
    else:
        sub_p = 0.0

    phat_lag = float(tight_lags[best_p]) + sub_p
    offset_phat = (vs - (ss - phat_lag)) / float(sr)
    diff_ms = (offset_phat - offset_env) * 1000.0

    if phat_z >= 4.5:
        return offset_phat, env_z, phat_z, diff_ms, polarity_inverted, "gcc_phat_48k_parabolic"
    elif env_z >= 3.5:
        return offset_env, env_z, phat_z, diff_ms, polarity_inverted, "onset_env_48k_parabolic"
    else:
        return approx_offset, env_z, phat_z, diff_ms, polarity_inverted, "coarse_mel"


def _refine_boundaries_fine(
    vid_48k: np.ndarray,
    song_48k: np.ndarray,
    exact_offset: float,
    coarse_vid_in: float,
    coarse_vid_out: float,
    vid_dur: float,
    song_dur: float,
) -> Tuple[float, float, float, float]:
    """
    Stage 4: Refine the exact beginning and end of each take using 50ms-hop
    short-time spectral/envelope correlation + intro snap when playback started
    at song t=0.
    """
    sr = TARGET_SR
    # Compute 20ms-hop energy correlation in a +/- 6s window around coarse_vid_in and coarse_vid_out
    # First check if playback started right at the beginning of the song (song_t == 0):
    # Many songs have a quiet intro/count-in; if coarse_song_in <= 5.0s and exact_offset >= 0,
    # check the video RMS and local correlation back to exact_offset (song_t = 0.0).
    song_in_coarse = coarse_vid_in - exact_offset
    song_out_coarse = coarse_vid_out - exact_offset

    # Measure song's first main-level audio timestamp (handles quiet intros/fades cleanly)
    song_rms = float(np.sqrt(np.mean(song_48k.astype(np.float64) ** 2))) + 1e-9
    win_samp = int(0.10 * sr)
    song_main_onset = 0.0
    for i in range(0, min(len(song_48k), int(25 * sr)), win_samp):
        if float(np.sqrt(np.mean(song_48k[i : i + win_samp].astype(np.float64) ** 2))) >= 0.25 * song_rms:
            song_main_onset = i / float(sr)
            break

    # Measure song's last main-level audio timestamp (handles quiet outros/fades)
    song_main_outro = song_dur
    for i in range(len(song_48k) - win_samp, max(0, len(song_48k) - int(25 * sr)), -win_samp):
        if float(np.sqrt(np.mean(song_48k[i : i + win_samp].astype(np.float64) ** 2))) >= 0.15 * song_rms:
            song_main_outro = min(song_dur, (i + win_samp) / float(sr))
            break

    # Helper: compute local 0.7s bandpass-envelope correlation along exact_offset
    b_bp, a_bp = butter(3, [150.0 / (sr / 2.0), 4500.0 / (sr / 2.0)], btype="band")

    def local_corr_at(vt_center: float, half_w: float = 0.35) -> float:
        st_center = vt_center - exact_offset
        vs = int(round((vt_center - half_w) * sr))
        ve = int(round((vt_center + half_w) * sr))
        ss = int(round((st_center - half_w) * sr))
        se = int(round((st_center + half_w) * sr))
        if vs < 0 or ss < 0 or ve > len(vid_48k) or se > len(song_48k) or ve - vs < 2000:
            return -1.0
        v_s = np.abs(filtfilt(b_bp, a_bp, vid_48k[vs:ve].astype(np.float64)))
        s_s = np.abs(filtfilt(b_bp, a_bp, song_48k[ss:se].astype(np.float64)))
        n_m = len(v_s) // 48
        v_e = v_s[: n_m * 48].reshape(n_m, 48).mean(axis=1)
        s_e = s_s[: n_m * 48].reshape(n_m, 48).mean(axis=1)
        v_e -= v_e.mean()
        s_e -= s_e.mean()
        denom = float(np.linalg.norm(v_e) * np.linalg.norm(s_e))
        if denom < 1e-12:
            return 0.0
        return float(np.dot(v_e, s_e) / denom)

    # Walk backward from coarse_vid_in in 0.1s steps to find exact start of playback
    vid_in = coarse_vid_in
    t = coarse_vid_in
    min_t = max(0.0, exact_offset)
    while t - 0.1 >= min_t:
        c = local_corr_at(t - 0.1)
        if c >= 0.22:
            vid_in = t - 0.1
            t -= 0.1
        else:
            break

    # If playback was detected at/before the song's main intro onset (and exact_offset >= 0),
    # the track started from song t=0.0 -> snap cleanly to exact_offset!
    if exact_offset >= 0.0 and (vid_in - exact_offset) <= (song_main_onset + 1.5):
        vid_in = exact_offset
    elif exact_offset < 0.0 and vid_in <= 1.5:
        # Camera started rolling mid-song -> snap to video start 0.0
        vid_in = 0.0

    # Walk forward from coarse_vid_out in 0.1s steps to find exact end of playback
    vid_out = coarse_vid_out
    t = coarse_vid_out
    max_t = min(vid_dur, exact_offset + song_dur)
    while t + 0.1 <= max_t:
        c = local_corr_at(t + 0.1)
        if c >= 0.22:
            vid_out = t + 0.1
            t += 0.1
        else:
            break

    # If vid_out reached the song's main outro, snap cleanly to exact_offset + song_dur
    if (vid_out - exact_offset) >= (song_main_outro - 1.5) and (exact_offset + song_dur) <= vid_dur:
        vid_out = exact_offset + song_dur

    vid_in = max(0.0, min(vid_dur, vid_in))
    vid_out = max(vid_in, min(vid_dur, vid_out))
    song_in = max(0.0, vid_in - exact_offset)
    song_out = min(song_dur, vid_out - exact_offset)

    return vid_in, vid_out, song_in, song_out


def match_song_in_video(
    video_path: str,
    song_path: str,
    min_take_duration_sec: float = 4.0,
    progress_cb: Optional[Callable[[int, str], None]] = None,
) -> dict:
    """
    Full pipeline: probe, extract 48kHz audio, discover all takes, refine to
    sub-millisecond precision, detect exact start/end boundaries, and return
    structured result dict ready for Premiere Pro ExtendScript.
    """
    t_start = time.perf_counter()

    _emit(progress_cb, 5, "Probing media files...")
    vid_info = probe_media(video_path)
    song_info = probe_media(song_path)

    if vid_info.audio_channels == 0:
        raise ValueError(f"Video file has no audio track: {video_path}")
    if song_info.audio_channels == 0:
        raise ValueError(f"Song file has no audio track: {song_path}")

    _emit(progress_cb, 15, f"Extracting reference song audio ({format_tc(song_info.duration)})...")
    song_48k = extract_audio_48k(song_path, channels=1)
    song_dur = len(song_48k) / float(TARGET_SR)

    _emit(progress_cb, 30, f"Extracting camera audio ({vid_info.audio_channels} ch, {format_tc(vid_info.duration)})...")
    vid_48k = extract_audio_48k(video_path, channels=vid_info.audio_channels)
    vid_dur = len(vid_48k) / float(TARGET_SR)

    _emit(progress_cb, 45, "Downsampling for multi-take spectral discovery...")
    song_16k = resample_poly(song_48k, 1, 3).astype(np.float32)
    vid_16k = resample_poly(vid_48k, 1, 3).astype(np.float32)

    _emit(progress_cb, 55, "Scanning for all occurrences of the song...")
    clusters, ls, lv, hop_s = _discover_candidate_offsets(
        vid_16k, song_16k, min_take_duration_sec=min_take_duration_sec
    )

    _emit(progress_cb, 70, f"Tracing boundaries for {len(clusters)} candidate offset(s)...")
    traced: List[dict] = []
    for cl in clusters:
        trs = _trace_take_boundaries(
            cl["offset"], ls, lv, hop_s, vid_dur, song_dur,
            min_take_duration_sec=min_take_duration_sec,
        )
        if trs:
            traced.extend(trs)

    # Group overlapping video-time candidates so we can resolve repeating-loop ambiguities
    # (e.g. a 4-bar electronic loop shifted by 7.5s) using 48 kHz GCC-PHAT!
    def _rank_key(x: dict) -> float:
        dur = max(0.1, x["vid_out"] - x["vid_in"])
        return (x["mean_sim"] ** 3) * math.sqrt(dur)

    traced.sort(key=_rank_key, reverse=True)
    groups: List[List[dict]] = []
    for cand in traced:
        placed = False
        for grp in groups:
            rep = grp[0]
            ov_start = max(cand["vid_in"], rep["vid_in"])
            ov_end = min(cand["vid_out"], rep["vid_out"])
            if ov_end > ov_start:
                ov_len = ov_end - ov_start
                min_len = min(cand["vid_out"] - cand["vid_in"], rep["vid_out"] - rep["vid_in"])
                if ov_len > 0.30 * min_len:
                    grp.append(cand)
                    placed = True
                    break
        if not placed:
            groups.append([cand])

    # Sort groups chronologically by representative video start time
    groups.sort(key=lambda g: g[0]["vid_in"])

    # Compute overall active video RMS (90th percentile of 1s windows) to reject silent false positives
    win1s = TARGET_SR
    n_1s = len(vid_48k) // win1s
    if n_1s > 0:
        rms_1s = np.sqrt(np.mean(vid_48k[: n_1s * win1s].reshape(n_1s, win1s).astype(np.float64) ** 2, axis=1))
        ref_vid_rms = float(np.percentile(rms_1s, 90))
    else:
        ref_vid_rms = float(np.sqrt(np.mean(vid_48k.astype(np.float64) ** 2)))

    takes: List[TakeMatch] = []
    for idx, grp in enumerate(groups, start=1):
        pct = 75 + int(20 * idx / max(1, len(groups)))
        _emit(progress_cb, pct, f"Sub-millisecond 48 kHz lock-in for Take {idx}/{len(groups)}...")

        rep = grp[0]
        vs_i = max(0, int(rep["vid_in"] * TARGET_SR))
        ve_i = min(len(vid_48k), int(rep["vid_out"] * TARGET_SR))
        take_rms = float(np.sqrt(np.mean(vid_48k[vs_i:ve_i].astype(np.float64) ** 2))) if ve_i > vs_i else 0.0
        if ref_vid_rms > 1e-6 and take_rms < 0.08 * ref_vid_rms:
            continue

        # Evaluate top 5 distinct-offset candidates in this overlapping group at 48 kHz
        # so 48 kHz GCC-PHAT resolves any repeating-bar/chorus ambiguity!
        distinct_cands: List[dict] = []
        for c in grp:
            if all(abs(c["offset"] - d["offset"]) > 0.5 for d in distinct_cands):
                distinct_cands.append(c)
            if len(distinct_cands) >= 5:
                break

        best_tuple = None
        best_score = -1.0
        for cand in distinct_cands:
            res_48k = _refine_offset_48k(
                vid_48k, song_48k, cand["offset"], cand["vid_in"], cand["vid_out"]
            )
            exact_off, env_z, phat_z, diff_ms, pol_inv, method = res_48k
            # Combined 48 kHz lock quality score: PHAT z-score strongly discriminates exact bar vs repeated loop
            cand_score = phat_z + 0.5 * env_z + 4.0 * cand["mean_sim"]
            if cand_score > best_score:
                best_score = cand_score
                best_tuple = (cand, res_48k)

        if best_tuple is None:
            continue

        item, (exact_off, env_z, phat_z, diff_ms, pol_inv, method) = best_tuple

        # Require genuine 48 kHz lock-in (either strong GCC-PHAT peak OR very high mel + envelope lock)
        if phat_z < 5.0 and not (item["mean_sim"] >= 0.76 and env_z >= 5.0):
            continue

        vid_in, vid_out, song_in, song_out = _refine_boundaries_fine(
            vid_48k, song_48k, exact_off, item["vid_in"], item["vid_out"], vid_dur, song_dur
        )

        takes.append(
            TakeMatch(
                take_index=len(takes) + 1,
                offset_sec=round(exact_off, 6),
                offset_ms=round(exact_off * 1000.0, 3),
                offset_ticks=sec_to_ticks(exact_off),
                video_in_sec=round(vid_in, 6),
                video_out_sec=round(vid_out, 6),
                video_in_ticks=sec_to_ticks(vid_in),
                video_out_ticks=sec_to_ticks(vid_out),
                song_in_sec=round(song_in, 6),
                song_out_sec=round(song_out, 6),
                song_in_ticks=sec_to_ticks(song_in),
                song_out_ticks=sec_to_ticks(song_out),
                duration_sec=round(vid_out - vid_in, 6),
                mel_score=round(item["mean_sim"], 4),
                env_zscore=round(env_z, 2),
                phat_zscore=round(phat_z, 2),
                env_phat_diff_ms=round(diff_ms, 3),
                polarity_inverted=pol_inv,
                refinement_method=method,
                video_in_tc=format_tc(vid_in),
                video_out_tc=format_tc(vid_out),
                song_in_tc=format_tc(song_in),
                song_out_tc=format_tc(song_out),
            )
        )

    elapsed = time.perf_counter() - t_start
    _emit(progress_cb, 100, f"Found {len(takes)} synced take(s) in {elapsed:.1f}s.")

    return {
        "ok": True,
        "elapsed_sec": round(elapsed, 2),
        "video": asdict(vid_info),
        "song": asdict(song_info),
        "take_count": len(takes),
        "takes": [asdict(t) for t in takes],
    }
