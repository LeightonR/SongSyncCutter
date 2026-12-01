"""
Generate an Adobe Premiere Pro-compatible Final Cut Pro 7 XML (xmeml v4)
containing the synced sequence with all detected video takes cut to exact
beginning/end boundaries and lined up over the master reference song.
"""

from __future__ import annotations

import json
import os
import urllib.parse
import xml.etree.ElementTree as ET
from xml.dom import minidom


def path_to_file_url(path: str) -> str:
    abs_p = os.path.abspath(path).replace("\\", "/")
    # Premiere Pro on Windows expects file://localhost/C%3a/... or file:///C:/...
    encoded = urllib.parse.quote(abs_p, safe="/:")
    return "file://localhost/" + encoded


def sec_to_frames(sec: float, fps: float) -> int:
    return int(round(sec * fps))


def _rate_el(parent: ET.Element, timebase: int, ntsc: bool) -> ET.Element:
    rate = ET.SubElement(parent, "rate")
    ET.SubElement(rate, "timebase").text = str(timebase)
    ET.SubElement(rate, "ntsc").text = "TRUE" if ntsc else "FALSE"
    return rate


def build_premiere_xml(result: dict, seq_name: str = "SongSync - Stacked Takes") -> str:
    vid = result["video"]
    song = result["song"]
    takes = result["takes"]

    fps = float(vid.get("video_fps") or 29.97002997002997)
    is_ntsc = abs(fps - 29.97002997) < 0.05 or abs(fps - 23.976023976) < 0.05 or abs(fps - 59.94005994) < 0.05
    timebase = int(round(fps))

    vid_path = vid["path"]
    song_path = song["path"]
    vid_name = os.path.basename(vid_path)
    song_name = os.path.basename(song_path)
    vid_dur_f = sec_to_frames(float(vid["duration"]), fps)
    song_dur_f = sec_to_frames(float(song["duration"]), fps)
    seq_dur_f = max(song_dur_f, max((sec_to_frames(t["song_out_sec"], fps) for t in takes), default=song_dur_f))

    xmeml = ET.Element("xmeml", version="4")
    seq = ET.SubElement(xmeml, "sequence", id="seq-songsync-1")
    ET.SubElement(seq, "name").text = seq_name
    ET.SubElement(seq, "duration").text = str(seq_dur_f)
    _rate_el(seq, timebase, is_ntsc)

    tc = ET.SubElement(seq, "timecode")
    _rate_el(tc, timebase, is_ntsc)
    ET.SubElement(tc, "string").text = "00:00:00;00" if is_ntsc else "00:00:00:00"
    ET.SubElement(tc, "frame").text = "0"
    ET.SubElement(tc, "displayformat").text = "DF" if is_ntsc else "NDF"

    vid_width = str(int(vid.get("video_width") or 1920))
    vid_height = str(int(vid.get("video_height") or 1080))

    media = ET.SubElement(seq, "media")
    video_el = ET.SubElement(media, "video")
    vfmt = ET.SubElement(video_el, "format")
    vsc = ET.SubElement(vfmt, "samplecharacteristics")
    _rate_el(vsc, timebase, is_ntsc)
    ET.SubElement(vsc, "width").text = vid_width
    ET.SubElement(vsc, "height").text = vid_height
    ET.SubElement(vsc, "anamorphic").text = "FALSE"
    ET.SubElement(vsc, "pixelaspectratio").text = "square"
    ET.SubElement(vsc, "fielddominance").text = "none"

    vid_file_defined = False
    for idx, tk in enumerate(takes, start=1):
        track = ET.SubElement(video_el, "track")
        ci = ET.SubElement(track, "clipitem", id=f"clip-vid-take-{idx}")
        ET.SubElement(ci, "name").text = f"{vid_name} [Take {tk['take_index']}]"
        ET.SubElement(ci, "enabled").text = "TRUE"
        ET.SubElement(ci, "duration").text = str(vid_dur_f)
        _rate_el(ci, timebase, is_ntsc)

        start_f = sec_to_frames(tk["song_in_sec"], fps)
        in_f = sec_to_frames(tk["video_in_sec"], fps)
        out_f = sec_to_frames(tk["video_out_sec"], fps)
        end_f = start_f + (out_f - in_f)

        ET.SubElement(ci, "start").text = str(start_f)
        ET.SubElement(ci, "end").text = str(end_f)
        ET.SubElement(ci, "in").text = str(in_f)
        ET.SubElement(ci, "out").text = str(out_f)

        f_el = ET.SubElement(ci, "file", id="file-video-1")
        if not vid_file_defined:
            vid_file_defined = True
            ET.SubElement(f_el, "name").text = vid_name
            ET.SubElement(f_el, "pathurl").text = path_to_file_url(vid_path)
            _rate_el(f_el, timebase, is_ntsc)
            ET.SubElement(f_el, "duration").text = str(vid_dur_f)
            fm = ET.SubElement(f_el, "media")
            fv = ET.SubElement(fm, "video")
            fvs = ET.SubElement(fv, "samplecharacteristics")
            _rate_el(fvs, timebase, is_ntsc)
            ET.SubElement(fvs, "width").text = vid_width
            ET.SubElement(fvs, "height").text = vid_height
            fa = ET.SubElement(fm, "audio")
            ET.SubElement(fa, "channelcount").text = str(vid.get("audio_channels", 2))
            fas = ET.SubElement(fa, "samplecharacteristics")
            ET.SubElement(fas, "depth").text = "24"
            ET.SubElement(fas, "samplerate").text = str(vid.get("audio_sample_rate", 48000))

        st_el = ET.SubElement(ci, "sourcetrack")
        ET.SubElement(st_el, "mediatype").text = "video"
        ET.SubElement(st_el, "trackindex").text = "1"

        ET.SubElement(track, "enabled").text = "TRUE"
        ET.SubElement(track, "locked").text = "FALSE"

    # Audio section: A1+A2 = Master Song (stereo)
    audio_el = ET.SubElement(media, "audio")
    ET.SubElement(audio_el, "numOutputChannels").text = "2"
    afmt = ET.SubElement(audio_el, "format")
    asc = ET.SubElement(afmt, "samplecharacteristics")
    ET.SubElement(asc, "depth").text = "16"
    ET.SubElement(asc, "samplerate").text = "48000"

    song_file_defined = False
    for ch in (1, 2):
        atrack = ET.SubElement(audio_el, "track")
        aci = ET.SubElement(atrack, "clipitem", id=f"clip-song-ch{ch}")
        ET.SubElement(aci, "name").text = song_name
        ET.SubElement(aci, "enabled").text = "TRUE"
        ET.SubElement(aci, "duration").text = str(song_dur_f)
        _rate_el(aci, timebase, is_ntsc)
        ET.SubElement(aci, "start").text = "0"
        ET.SubElement(aci, "end").text = str(song_dur_f)
        ET.SubElement(aci, "in").text = "0"
        ET.SubElement(aci, "out").text = str(song_dur_f)

        sf_el = ET.SubElement(aci, "file", id="file-song-1")
        if not song_file_defined:
            song_file_defined = True
            ET.SubElement(sf_el, "name").text = song_name
            ET.SubElement(sf_el, "pathurl").text = path_to_file_url(song_path)
            _rate_el(sf_el, timebase, is_ntsc)
            ET.SubElement(sf_el, "duration").text = str(song_dur_f)
            sfm = ET.SubElement(sf_el, "media")
            sfa = ET.SubElement(sfm, "audio")
            ET.SubElement(sfa, "channelcount").text = str(song.get("audio_channels", 2))
            sfas = ET.SubElement(sfa, "samplecharacteristics")
            ET.SubElement(sfas, "depth").text = "16"
            ET.SubElement(sfas, "samplerate").text = str(song.get("audio_sample_rate", 44100))

        ast = ET.SubElement(aci, "sourcetrack")
        ET.SubElement(ast, "mediatype").text = "audio"
        ET.SubElement(ast, "trackindex").text = str(ch)

        for link_ch in (1, 2):
            lnk = ET.SubElement(aci, "link")
            ET.SubElement(lnk, "linkclipref").text = f"clip-song-ch{link_ch}"
            ET.SubElement(lnk, "mediatype").text = "audio"
            ET.SubElement(lnk, "trackindex").text = str(link_ch)
            ET.SubElement(lnk, "clipindex").text = "1"
            ET.SubElement(lnk, "groupindex").text = "1"

        ET.SubElement(atrack, "enabled").text = "TRUE"
        ET.SubElement(atrack, "locked").text = "FALSE"
        ET.SubElement(atrack, "outputchannelindex").text = str(ch)

    # Sequence markers for every take
    for tk in takes:
        mk = ET.SubElement(seq, "marker")
        ET.SubElement(mk, "comment").text = (
            f"Vid {tk['video_in_tc']}->{tk['video_out_tc']} | "
            f"Song {tk['song_in_tc']}->{tk['song_out_tc']} | "
            f"Offset {tk['offset_sec']}s (PHAT z={tk['phat_zscore']})"
        )
        ET.SubElement(mk, "name").text = f"Take {tk['take_index']} (V{tk['take_index']})"
        ET.SubElement(mk, "in").text = str(sec_to_frames(tk["song_in_sec"], fps))
        ET.SubElement(mk, "out").text = "-1"

    raw = ET.tostring(xmeml, encoding="utf-8")
    pretty = minidom.parseString(raw).toprettyxml(indent="  ", encoding="utf-8")
    return pretty.decode("utf-8")


if __name__ == "__main__":
    import sys

    res_path = sys.argv[1]
    out_xml = sys.argv[2]
    seq_title = sys.argv[3] if len(sys.argv) > 3 else "SongSync - Stacked Takes"
    with open(res_path, "r", encoding="utf-8") as f:
        data = json.load(f)
    xml_str = build_premiere_xml(data, seq_name=seq_title)
    with open(out_xml, "w", encoding="utf-8") as f:
        f.write(xml_str)
    print(f"Wrote Premiere XML: {out_xml} ({len(xml_str)} bytes)")
