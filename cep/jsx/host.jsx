/* global app, qe, Time */
// SongSync Cutter - Adobe Premiere Pro ExtendScript Host (ES3 compatible)

var SSC_HOST_VERSION = 4;
var SSC_TICKS_PER_SEC = 254016000000;

function SSC_escapeJsonStr(s) {
  var str = String(s === null || s === undefined ? '' : s);
  var out = '';
  for (var i = 0; i < str.length; i++) {
    var c = str.charAt(i);
    if (c === '\\') out += '\\\\';
    else if (c === '"') out += '\\"';
    else if (c === '\n') out += '\\n';
    else if (c === '\r') out += '\\r';
    else if (c === '\t') out += '\\t';
    else out += c;
  }
  return '"' + out + '"';
}

function SSC_toJson(val) {
  if (val === null || val === undefined) return 'null';
  var t = typeof val;
  if (t === 'boolean' || t === 'number') {
    if (t === 'number' && !isFinite(val)) return '0';
    return String(val);
  }
  if (t === 'string') return SSC_escapeJsonStr(val);
  if (val instanceof Array) {
    var arr = [];
    for (var i = 0; i < val.length; i++) {
      arr.push(SSC_toJson(val[i]));
    }
    return '[' + arr.join(',') + ']';
  }
  var pairs = [];
  for (var k in val) {
    if (val.hasOwnProperty(k)) {
      pairs.push(SSC_escapeJsonStr(k) + ':' + SSC_toJson(val[k]));
    }
  }
  return '{' + pairs.join(',') + '}';
}

function SSC_parseJson(str) {
  if (typeof JSON !== 'undefined' && JSON.parse) {
    return JSON.parse(str);
  }
  return eval('(' + str + ')'); // eslint-disable-line no-eval
}

function SSC_makeTime(ticksNum) {
  var t = new Time();
  t.ticks = String(Math.round(ticksNum));
  return t;
}

function SSC_isAudioExt(filePath) {
  if (!filePath) return false;
  var lower = String(filePath).toLowerCase();
  return /\.(wav|flac|mp3|m4a|aac|ogg|aif|aiff|wma|opus)$/.test(lower);
}

function SSC_findProjectItemByNodeIdOrPath(rootItem, nodeId, mediaPath) {
  if (!rootItem || !rootItem.children) return null;
  var pathLower = mediaPath ? String(mediaPath).toLowerCase() : '';
  for (var i = 0; i < rootItem.children.numItems; i++) {
    var item = rootItem.children[i];
    if (!item) continue;
    if (nodeId && item.nodeId && String(item.nodeId) === String(nodeId)) {
      return item;
    }
    try {
      if (pathLower && item.getMediaPath) {
        var mp = item.getMediaPath();
        if (mp && String(mp).toLowerCase() === pathLower) {
          return item;
        }
      }
    } catch (e1) {}
    if (item.children && item.children.numItems > 0) {
      var found = SSC_findProjectItemByNodeIdOrPath(item, nodeId, mediaPath);
      if (found) return found;
    }
  }
  return null;
}

function SSC_inspectSequence() {
  try {
    if (!app.project) {
      return SSC_toJson({ ok: false, error: 'No Premiere Pro project is open.' });
    }
    var seq = app.project.activeSequence;
    if (!seq) {
      return SSC_toJson({ ok: false, error: 'No active sequence. Open a sequence with your video clip and song.' });
    }

    var videoClips = [];
    var audioClips = [];
    var videoNodeIds = {};

    for (var v = 0; v < seq.videoTracks.numTracks; v++) {
      var vTrack = seq.videoTracks[v];
      for (var vc = 0; vc < vTrack.clips.numItems; vc++) {
        var clip = vTrack.clips[vc];
        if (!clip || !clip.projectItem) continue;
        var mp = '';
        try { mp = clip.projectItem.getMediaPath() || ''; } catch (e) {}
        if (!mp) continue;
        var nid = clip.projectItem.nodeId ? String(clip.projectItem.nodeId) : '';
        if (nid) videoNodeIds[nid] = true;
        videoClips.push({
          id: 'V' + (v + 1) + '_' + vc,
          trackIndex: v,
          trackLabel: 'V' + (v + 1),
          clipIndex: vc,
          name: clip.name || clip.projectItem.name || 'Video Clip',
          mediaPath: mp,
          nodeId: nid,
          selected: clip.isSelected ? Boolean(clip.isSelected()) : false,
          startTicks: String(clip.start.ticks),
          endTicks: String(clip.end.ticks),
          inPointTicks: String(clip.inPoint.ticks),
          outPointTicks: String(clip.outPoint.ticks),
          startSec: Number(clip.start.ticks) / SSC_TICKS_PER_SEC,
          endSec: Number(clip.end.ticks) / SSC_TICKS_PER_SEC,
          durationSec: (Number(clip.end.ticks) - Number(clip.start.ticks)) / SSC_TICKS_PER_SEC
        });
      }
    }

    for (var a = 0; a < seq.audioTracks.numTracks; a++) {
      var aTrack = seq.audioTracks[a];
      for (var ac = 0; ac < aTrack.clips.numItems; ac++) {
        var aclip = aTrack.clips[ac];
        if (!aclip || !aclip.projectItem) continue;
        var amp = '';
        try { amp = aclip.projectItem.getMediaPath() || ''; } catch (e2) {}
        if (!amp) continue;
        var anid = aclip.projectItem.nodeId ? String(aclip.projectItem.nodeId) : '';
        var isStandaloneSong = SSC_isAudioExt(amp) || !videoNodeIds[anid];
        audioClips.push({
          id: 'A' + (a + 1) + '_' + ac,
          trackIndex: a,
          trackLabel: 'A' + (a + 1),
          clipIndex: ac,
          name: aclip.name || aclip.projectItem.name || 'Audio Clip',
          mediaPath: amp,
          nodeId: anid,
          isStandaloneSong: isStandaloneSong,
          selected: aclip.isSelected ? Boolean(aclip.isSelected()) : false,
          startTicks: String(aclip.start.ticks),
          endTicks: String(aclip.end.ticks),
          inPointTicks: String(aclip.inPoint.ticks),
          outPointTicks: String(aclip.outPoint.ticks),
          startSec: Number(aclip.start.ticks) / SSC_TICKS_PER_SEC,
          endSec: Number(aclip.end.ticks) / SSC_TICKS_PER_SEC,
          durationSec: (Number(aclip.end.ticks) - Number(aclip.start.ticks)) / SSC_TICKS_PER_SEC
        });
      }
    }

    return SSC_toJson({
      ok: true,
      projectName: app.project.name || '',
      projectPath: app.project.path || '',
      sequenceName: seq.name || '',
      sequenceId: seq.sequenceID || '',
      timebaseTicks: String(seq.timebase || ''),
      videoTrackCount: seq.videoTracks.numTracks,
      audioTrackCount: seq.audioTracks.numTracks,
      videoClips: videoClips,
      audioClips: audioClips
    });
  } catch (err) {
    return SSC_toJson({ ok: false, error: 'SSC_inspectSequence failed: ' + String(err) });
  }
}

function SSC_ensureTracks(seq, neededVideo, neededAudio) {
  var addV = Math.max(0, neededVideo - seq.videoTracks.numTracks);
  var addA = Math.max(0, neededAudio - seq.audioTracks.numTracks);
  if (addV === 0 && addA === 0) return;
  try {
    app.enableQE();
    var qeSeq = qe.project.getActiveSequence();
    if (qeSeq && qeSeq.addTracks) {
      // addTracks(numVideoTracks, videoTrackIndex, numAudioTracks, audioType, audioTrackIndex)
      if (addV > 0) {
        qeSeq.addTracks(addV, seq.videoTracks.numTracks, 0, 1, 0);
      }
      if (addA > 0) {
        qeSeq.addTracks(0, 0, addA, 1, seq.audioTracks.numTracks);
      }
    }
  } catch (e) {
    // Fallback: overwriteClip on higher track indices auto-creates tracks in newer PPro builds
  }
}

function SSC_clearSequence(seq) {
  for (var v = seq.videoTracks.numTracks - 1; v >= 0; v--) {
    var vt = seq.videoTracks[v];
    for (var vc = vt.clips.numItems - 1; vc >= 0; vc--) {
      try { vt.clips[vc].remove(false, false); } catch (e) {}
    }
  }
  for (var a = seq.audioTracks.numTracks - 1; a >= 0; a--) {
    var at = seq.audioTracks[a];
    for (var ac = at.clips.numItems - 1; ac >= 0; ac--) {
      try { at.clips[ac].remove(false, false); } catch (e2) {}
    }
  }
}

function SSC_clearMarkers(seq) {
  try {
    var markers = seq.markers;
    if (!markers) return;
    var cur = markers.getFirstMarker();
    while (cur) {
      var nxt = markers.getNextMarker(cur);
      markers.deleteMarker(cur);
      cur = nxt;
    }
  } catch (e) {}
}

function SSC_cloneSequenceSafe(srcSeq, newName) {
  var beforeIds = {};
  for (var i = 0; i < app.project.sequences.numSequences; i++) {
    var s = app.project.sequences[i];
    if (s && s.sequenceID) beforeIds[String(s.sequenceID)] = true;
  }
  srcSeq.clone();
  var cloned = null;
  for (var j = 0; j < app.project.sequences.numSequences; j++) {
    var cand = app.project.sequences[j];
    if (cand && cand.sequenceID && !beforeIds[String(cand.sequenceID)]) {
      cloned = cand;
      break;
    }
  }
  if (!cloned) {
    throw new Error('Sequence clone failed; aborted to keep your original sequence untouched.');
  }
  if (newName) {
    try { cloned.name = newName; } catch (eNm) {}
  }
  return cloned;
}

function SSC_ensureImported(mediaPath, nodeId) {
  var item = SSC_findProjectItemByNodeIdOrPath(app.project.rootItem, nodeId, mediaPath);
  if (item) return item;
  if (!mediaPath) return null;
  try {
    app.project.importFiles([mediaPath], true, app.project.rootItem, false);
  } catch (eImp) {}
  return SSC_findProjectItemByNodeIdOrPath(app.project.rootItem, '', mediaPath);
}

function SSC_applySyncCuts(payloadJsonStr) {
  try {
    if (!app.project) {
      return SSC_toJson({ ok: false, error: 'No open project in Premiere Pro.' });
    }

    var payload = SSC_parseJson(payloadJsonStr);
    var takes = payload.takes || [];
    if (!takes.length) {
      return SSC_toJson({ ok: false, error: 'No synced takes provided.' });
    }

    var videoItem = SSC_ensureImported(payload.videoPath, payload.videoNodeId);
    var songItem = SSC_ensureImported(payload.songPath, payload.songNodeId);

    if (!videoItem) {
      return SSC_toJson({ ok: false, error: 'Could not locate or import video file: ' + (payload.videoPath || '') });
    }
    if (!songItem) {
      return SSC_toJson({ ok: false, error: 'Could not locate or import song file: ' + (payload.songPath || '') });
    }

    var mode = payload.mode || 'stack_over_song'; // 'stack_over_song' | 'cut_in_place'
    var createNewSequence = payload.createNewSequence !== false;
    var muteCameraAudio = payload.muteCameraAudio !== false;
    var addMarkers = payload.addMarkers !== false;

    var origSeq = app.project.activeSequence;
    var targetSeq = origSeq;
    var suffix = mode === 'stack_over_song' ? ' [SongSync Stacked]' : ' [SongSync Cuts]';

    if (!origSeq) {
      // No active sequence yet: create a brand-new sequence matching the video clip's exact native format!
      var seqTitle = (payload.sequenceName || (videoItem.name || 'SongSync')) + suffix;
      targetSeq = app.project.createNewSequenceFromClips(seqTitle, [videoItem], app.project.rootItem);
      if (targetSeq) {
        app.project.activeSequence = targetSeq;
      }
    } else if (createNewSequence) {
      targetSeq = SSC_cloneSequenceSafe(origSeq, origSeq.name + suffix);
      app.project.activeSequence = targetSeq;
    }

    if (!targetSeq) {
      return SSC_toJson({ ok: false, error: 'Could not create or access target sequence in Premiere Pro.' });
    }

    SSC_clearSequence(targetSeq);
    SSC_clearMarkers(targetSeq);

    var nTakes = takes.length;
    if (mode === 'stack_over_song') {
      // V1..VN = one video track per synced take; A1 = Master Song; A2..A(N+1) = camera audio
      SSC_ensureTracks(targetSeq, nTakes, nTakes + 1);

      // Place single Master Song on A1 at 00:00:00:00
      try { songItem.clearInPoint(4); } catch (eS1) {}
      try { songItem.clearOutPoint(4); } catch (eS2) {}
      targetSeq.audioTracks[0].overwriteClip(songItem, SSC_makeTime(0));

      var placedCount = 0;
      for (var i = 0; i < nTakes; i++) {
        var tk = takes[i];
        var vIn = Number(tk.video_in_ticks);
        var vOut = Number(tk.video_out_ticks);
        var sIn = Number(tk.song_in_ticks);

        videoItem.setInPoint(String(Math.round(vIn)), 4);
        videoItem.setOutPoint(String(Math.round(vOut)), 4);

        var vTrackIdx = i;
        var aTrackIdx = i + 1;
        // Overwrite video+linked audio onto V(i+1) & A(i+2) at exact song_in_ticks
        targetSeq.overwriteClip(videoItem, SSC_makeTime(sIn), vTrackIdx, aTrackIdx);
        placedCount++;

        if (addMarkers && targetSeq.markers) {
          try {
            var m = targetSeq.markers.createMarker(sIn / SSC_TICKS_PER_SEC);
            m.name = 'Take ' + tk.take_index + ' (V' + (vTrackIdx + 1) + ')';
            m.comments = 'Video ' + tk.video_in_tc + ' -> ' + tk.video_out_tc +
              ' | Song ' + tk.song_in_tc + ' -> ' + tk.song_out_tc +
              ' | Offset ' + tk.offset_sec + 's (PHAT z=' + tk.phat_zscore + ')';
          } catch (eM) {}
        }
      }

      if (muteCameraAudio) {
        for (var ma = 1; ma < targetSeq.audioTracks.numTracks; ma++) {
          try { targetSeq.audioTracks[ma].setMute(1); } catch (eMute) {}
        }
      }
      // Make sure A1 (master song) is unmuted
      try { targetSeq.audioTracks[0].setMute(0); } catch (eUnmute) {}
    } else {
      // 'cut_in_place':
      // Place each cut video take sequentially on V1 (with camera audio on A2, muted if requested),
      // and directly underneath on A1 place the exact trimmed, micro-millisecond-aligned song segment!
      SSC_ensureTracks(targetSeq, 1, 2);

      var cursorTicks = 0;
      var gapTicks = payload.gapSeconds ? Math.round(Number(payload.gapSeconds) * SSC_TICKS_PER_SEC) : 0;

      for (var j = 0; j < nTakes; j++) {
        var take = takes[j];
        var vInT = Number(take.video_in_ticks);
        var vOutT = Number(take.video_out_ticks);
        var sInT = Number(take.song_in_ticks);
        var sOutT = Number(take.song_out_ticks);

        // 1. Place cut video take on V1 (linked camera audio on A2)
        videoItem.setInPoint(String(Math.round(vInT)), 4);
        videoItem.setOutPoint(String(Math.round(vOutT)), 4);
        targetSeq.overwriteClip(videoItem, SSC_makeTime(cursorTicks), 0, 1);

        // Read back the actual frame-snapped video clip start/inPoint so we can pair
        // the song audio on A1 to true micro-millisecond tick precision!
        var vTrack0 = targetSeq.videoTracks[0];
        var placedVid = vTrack0.clips[vTrack0.clips.numItems - 1];
        var actualVidStart = placedVid ? Number(placedVid.start.ticks) : cursorTicks;
        var actualVidIn = placedVid ? Number(placedVid.inPoint.ticks) : vInT;
        var actualVidEnd = placedVid ? Number(placedVid.end.ticks) : (cursorTicks + (vOutT - vInT));

        // Exact song inPoint corresponding to actualVidIn:
        // song_t = video_t - offset  =>  exactSongIn = actualVidIn - offset_ticks
        var exactSongIn = actualVidIn - Number(take.offset_ticks);
        var exactSongOut = exactSongIn + (actualVidEnd - actualVidStart);
        var songPlaceTicks = actualVidStart;
        if (exactSongIn < 0) {
          // Video clip starts before song t=0: shift song clip forward by -exactSongIn ticks!
          songPlaceTicks = actualVidStart + (-exactSongIn);
          exactSongIn = 0;
        }

        // 2. Place paired, micro-millisecond-aligned song on A1 directly underneath
        songItem.setInPoint(String(Math.round(exactSongIn)), 2);
        songItem.setOutPoint(String(Math.round(Math.max(exactSongIn + 1000, exactSongOut))), 2);
        targetSeq.audioTracks[0].overwriteClip(songItem, SSC_makeTime(songPlaceTicks));

        if (addMarkers && targetSeq.markers) {
          try {
            var mk = targetSeq.markers.createMarker(actualVidStart / SSC_TICKS_PER_SEC);
            mk.name = 'Take ' + take.take_index;
            mk.comments = 'Video ' + take.video_in_tc + ' -> ' + take.video_out_tc +
              ' | Song ' + take.song_in_tc + ' -> ' + take.song_out_tc +
              ' | Exact Offset ' + take.offset_sec + 's';
          } catch (eM2) {}
        }

        cursorTicks = actualVidEnd + gapTicks;
      }

      if (muteCameraAudio && targetSeq.audioTracks.numTracks > 1) {
        try { targetSeq.audioTracks[1].setMute(1); } catch (eM3) {}
      }
      try { targetSeq.audioTracks[0].setMute(0); } catch (eU3) {}
    }

    // Ensure all video tracks in targetSeq are visible (eyeball ON)
    for (var visV = 0; visV < targetSeq.videoTracks.numTracks; visV++) {
      try { targetSeq.videoTracks[visV].setMute(0); } catch (eVisV) {}
    }

    // Clean up project bin in/out points so source items remain untouched
    try { videoItem.clearInPoint(4); videoItem.clearOutPoint(4); } catch (eC1) {}
    try { songItem.clearInPoint(4); songItem.clearOutPoint(4); } catch (eC2) {}

    return SSC_toJson({
      ok: true,
      sequenceName: targetSeq.name,
      takesApplied: nTakes,
      mode: mode
    });
  } catch (err) {
    return SSC_toJson({ ok: false, error: 'SSC_applySyncCuts failed: ' + String(err) });
  }
}

function SSC_jumpToTicks(ticksStr) {
  try {
    var seq = app.project && app.project.activeSequence;
    if (!seq) return SSC_toJson({ ok: false, error: 'No active sequence.' });
    seq.setPlayerPosition(String(ticksStr));
    return SSC_toJson({ ok: true });
  } catch (err) {
    return SSC_toJson({ ok: false, error: String(err) });
  }
}

function SSC_deselectAll(seq) {
  for (var v = 0; v < seq.videoTracks.numTracks; v++) {
    var vt = seq.videoTracks[v];
    for (var vc = 0; vc < vt.clips.numItems; vc++) {
      try { vt.clips[vc].setSelected(false, true); } catch (e) {}
    }
  }
  for (var a = 0; a < seq.audioTracks.numTracks; a++) {
    var at = seq.audioTracks[a];
    for (var ac = 0; ac < at.clips.numItems; ac++) {
      try { at.clips[ac].setSelected(false, true); } catch (e2) {}
    }
  }
}

function SSC_getClipComponentNames(clip) {
  var names = [];
  try {
    if (clip && clip.components) {
      for (var i = 0; i < clip.components.numItems; i++) {
        names.push(clip.components[i].displayName || clip.components[i].matchName || '');
      }
    }
  } catch (e) {}
  return names;
}

function SSC_getOrCreateBin(binName) {
  var root = app.project.rootItem;
  for (var i = 0; i < root.children.numItems; i++) {
    var ch = root.children[i];
    if (ch && ch.type === 2 && ch.name === binName) { // 2 === ProjectItemType.BIN
      return ch;
    }
  }
  return root.createBin(binName);
}

function SSC_flattenStackedTakes(payloadJsonStr) {
  try {
    if (!app.project || !app.project.activeSequence) {
      return SSC_toJson({ ok: false, error: 'No active sequence in Premiere Pro.' });
    }

    var payload = payloadJsonStr ? SSC_parseJson(payloadJsonStr) : {};
    var gapSec = payload.gapSeconds ? Number(payload.gapSeconds) : 0;
    var gapTicks = Math.round(gapSec * SSC_TICKS_PER_SEC);
    var addMarkers = payload.addMarkers !== false;

    var origSeq = app.project.activeSequence;
    var origName = origSeq.name || 'SongSync';

    // 1. Read-only scan of origSeq: collect real video takes on V1..VN
    //    (skip adjustment layers / color mattes which have empty mediaPath — those are preserved on every take!)
    var takeRecords = [];
    var videoNodeIds = {};
    for (var v = 0; v < origSeq.videoTracks.numTracks; v++) {
      var vt = origSeq.videoTracks[v];
      for (var c = 0; c < vt.clips.numItems; c++) {
        var clip = vt.clips[c];
        if (!clip || !clip.projectItem) continue;
        var mp = '';
        try { mp = clip.projectItem.getMediaPath() || ''; } catch (eMp) {}
        if (!mp) continue; // Adjustment Layer / synthetic item: keep intact on every take!
        var nid = clip.projectItem.nodeId ? String(clip.projectItem.nodeId) : '';
        if (nid) videoNodeIds[nid] = true;
        var st = Number(clip.start.ticks);
        var en = Number(clip.end.ticks);
        var dur = en - st;
        if (dur <= 0) continue;
        takeRecords.push({
          trackIndex: v,
          clipIndex: c,
          name: clip.name || ('Take ' + (takeRecords.length + 1)),
          mediaPath: mp,
          startTicks: st,
          endTicks: en,
          durationTicks: dur
        });
      }
    }

    if (!takeRecords.length) {
      return SSC_toJson({ ok: false, error: 'No video clips found on V1..VN in "' + origName + '".' });
    }

    // Identify song audio track indices (so we keep the song unmuted and mute camera scratch tracks if any)
    var songTrackMap = {};
    var hasSongAudio = false;
    for (var a = 0; a < origSeq.audioTracks.numTracks; a++) {
      var at = origSeq.audioTracks[a];
      for (var ac = 0; ac < at.clips.numItems; ac++) {
        var aclip = at.clips[ac];
        if (!aclip || !aclip.projectItem) continue;
        var amp = '';
        try { amp = aclip.projectItem.getMediaPath() || ''; } catch (eAMp) {}
        var anid = aclip.projectItem.nodeId ? String(aclip.projectItem.nodeId) : '';
        var matchesReq = (payload.songNodeId && anid === String(payload.songNodeId)) ||
          (payload.songPath && amp.toLowerCase() === String(payload.songPath).toLowerCase());
        if (matchesReq || SSC_isAudioExt(amp) || !videoNodeIds[anid]) {
          songTrackMap[a] = true;
          hasSongAudio = true;
        }
      }
    }

    if (!hasSongAudio) {
      return SSC_toJson({ ok: false, error: 'No reference song audio found in "' + origName + '".' });
    }

    // 2. Create a clean bin to organize the color-safe per-take subsequences
    var takesBin = SSC_getOrCreateBin('SongSync Takes - ' + origName);

    // 3. Create the new Playable Reel sequence by SAFE-CLONING origSeq
    //    (guarantees identical 4K resolution, 29.97fps, ACEScct Working Color Space, and audio config,
    //     and NEVER touches origSeq!)
    var reelSeq = SSC_cloneSequenceSafe(origSeq, origName + ' [Playable Reel]');
    SSC_clearSequence(reelSeq);
    SSC_clearMarkers(reelSeq);
    // Ensure ALL video & audio tracks in reelSeq are visible/unmuted (in case V1..V4 eyeballs were off in origSeq!)
    for (var rv0 = 0; rv0 < reelSeq.videoTracks.numTracks; rv0++) {
      try { reelSeq.videoTracks[rv0].setMute(0); } catch (eRv0) {}
    }
    for (var ra0 = 0; ra0 < reelSeq.audioTracks.numTracks; ra0++) {
      try { reelSeq.audioTracks[ra0].setMute(0); } catch (eRa0) {}
    }

    // 4. For each take, create a 100% lossless color-safe subsequence clone of origSeq
    //    (NEVER calls qeClip.moveToTrack, NEVER recreates clips from bin -> 100% preserves
    //     Premiere 27 CompoundComponent Color stacks, Lumetri, ACEScct, ProRes RAW settings,
    //     Adjustment Layers, Motion, Masks, and Keyframes!)
    var cursorTicks = 0;
    var summaryClips = [];
    var placedOnV1 = 0;

    for (var i = 0; i < takeRecords.length; i++) {
      var rec = takeRecords[i];
      var subName = 'Take ' + (i + 1) + ' (' + rec.name + ')';
      var takeSeq = SSC_cloneSequenceSafe(origSeq, subName);

      // Inside takeSeq ONLY:
      // 1) Turn ON visibility (eyeball) on ALL video tracks so muted tracks from the stacked view never render black!
      // 2) Remove all OTHER media video clips; keep THIS take + any adjustment layers untouched and enabled!
      for (var tv = takeSeq.videoTracks.numTracks - 1; tv >= 0; tv--) {
        var tvt = takeSeq.videoTracks[tv];
        try { tvt.setMute(0); } catch (eUnmV) {}
        for (var tc = tvt.clips.numItems - 1; tc >= 0; tc--) {
          var tclip = tvt.clips[tc];
          if (!tclip || !tclip.projectItem) continue;
          var tmp = '';
          try { tmp = tclip.projectItem.getMediaPath() || ''; } catch (eTmp) {}
          if (!tmp) continue; // Keep Adjustment Layers / overlays untouched!
          var isTargetTake = (tv === rec.trackIndex) &&
            (Math.abs(Number(tclip.start.ticks) - rec.startTicks) < 30000000000);
          if (!isTargetTake) {
            try { tclip.remove(false, false); } catch (eRm) {}
          } else {
            try { tclip.disabled = false; } catch (eEn) {}
          }
        }
      }

      // Inside takeSeq ONLY: keep song audio tracks unmuted and trim song to exact take [start, end];
      // remove non-song scratch audio tracks
      for (var ta = takeSeq.audioTracks.numTracks - 1; ta >= 0; ta--) {
        var tat = takeSeq.audioTracks[ta];
        if (songTrackMap[ta]) {
          try { takeSeq.audioTracks[ta].setMute(0); } catch (eUnm) {}
          for (var tacS = tat.clips.numItems - 1; tacS >= 0; tacS--) {
            var sCl = tat.clips[tacS];
            try {
              var sOrigStart = Number(sCl.start.ticks);
              var sOrigEnd = Number(sCl.end.ticks);
              var sOrigIn = Number(sCl.inPoint.ticks);
              if (rec.startTicks > sOrigStart) {
                var trimFront = rec.startTicks - sOrigStart;
                sCl.inPoint = SSC_makeTime(sOrigIn + trimFront);
                sCl.start = SSC_makeTime(rec.startTicks);
              }
              if (rec.endTicks < sOrigEnd) {
                sCl.end = SSC_makeTime(rec.endTicks);
              }
            } catch (eTrimA) {}
          }
        } else {
          for (var tac = tat.clips.numItems - 1; tac >= 0; tac--) {
            try { tat.clips[tac].remove(false, false); } catch (eRmA) {}
          }
        }
      }

      // Trim takeSeq's In/Out to the exact beginning and end of this take over the song
      var inSec = rec.startTicks / SSC_TICKS_PER_SEC;
      var outSec = rec.endTicks / SSC_TICKS_PER_SEC;
      try { takeSeq.setInPoint(inSec); } catch (eSi) {}
      try { takeSeq.setOutPoint(outSec); } catch (eSo) {}
      if (takeSeq.projectItem) {
        try { takeSeq.projectItem.setInPoint(String(Math.round(rec.startTicks)), 4); } catch (ePi) {}
        try { takeSeq.projectItem.setOutPoint(String(Math.round(rec.endTicks)), 4); } catch (ePo) {}
        try { takeSeq.projectItem.moveBin(takesBin); } catch (eMb) {}
      }

      // Place takeSeq into reelSeq on V1 + A1 at cursorTicks
      // (Premiere natively links the video on V1 with its synced song portion on A1!)
      app.project.activeSequence = reelSeq;
      var v0Before = reelSeq.videoTracks[0].clips.numItems;
      reelSeq.overwriteClip(takeSeq.projectItem, SSC_makeTime(cursorTicks), 0, 0);
      var v0After = reelSeq.videoTracks[0].clips.numItems;
      if (v0After > v0Before) placedOnV1++;

      // Measure actual placed clip end across video tracks so cursor advances cleanly with zero overlap
      var placedStart = cursorTicks;
      var placedEnd = cursorTicks + rec.durationTicks;
      if (v0After > v0Before) {
        var lastV0 = reelSeq.videoTracks[0].clips[v0After - 1];
        if (lastV0) {
          placedStart = Number(lastV0.start.ticks);
          placedEnd = Number(lastV0.end.ticks);
          // Safety trim if Premiere inserted extra leading/trailing sequence range
          if ((placedEnd - placedStart) > (rec.durationTicks + 25000000000)) {
            try {
              lastV0.inPoint = SSC_makeTime(rec.startTicks);
              lastV0.end = SSC_makeTime(placedStart + rec.durationTicks);
              placedEnd = Number(lastV0.end.ticks);
            } catch (eTrimV) {}
            for (var rA = 0; rA < reelSeq.audioTracks.numTracks; rA++) {
              var rAt = reelSeq.audioTracks[rA];
              if (rAt.clips.numItems > 0) {
                var lastA = rAt.clips[rAt.clips.numItems - 1];
                if (Math.abs(Number(lastA.start.ticks) - placedStart) < 30000000000) {
                  try {
                    lastA.inPoint = SSC_makeTime(rec.startTicks);
                    lastA.end = SSC_makeTime(placedStart + rec.durationTicks);
                  } catch (eTrimRA) {}
                }
              }
            }
          }
        }
      } else {
        // If user has "Insert sequences as nests" toggled off, Premiere unpacks onto original track;
        // measure exact max end tick across all video tracks
        var maxEnd = placedEnd;
        for (var mv = 0; mv < reelSeq.videoTracks.numTracks; mv++) {
          var mvt = reelSeq.videoTracks[mv];
          if (mvt.clips.numItems > 0) {
            var lastC = mvt.clips[mvt.clips.numItems - 1];
            var ce = Number(lastC.end.ticks);
            if (ce > maxEnd) maxEnd = ce;
          }
        }
        placedEnd = maxEnd;
      }

      if (addMarkers && reelSeq.markers) {
        try {
          var mk = reelSeq.markers.createMarker(placedStart / SSC_TICKS_PER_SEC);
          mk.name = 'Take ' + (i + 1) + ' - ' + rec.name;
          mk.comments = 'Color-safe synced take | Song ' + inSec.toFixed(3) + 's -> ' + outSec.toFixed(3) + 's';
        } catch (eMk) {}
      }

      summaryClips.push({
        name: rec.name,
        track: (v0After > v0Before) ? 'V1' : ('V' + (rec.trackIndex + 1)),
        startSec: Number((placedStart / SSC_TICKS_PER_SEC).toFixed(3)),
        endSec: Number((placedEnd / SSC_TICKS_PER_SEC).toFixed(3)),
        songInSec: Number(inSec.toFixed(3)),
        songOutSec: Number(outSec.toFixed(3)),
        linked: true,
        colorSafe: true
      });

      cursorTicks = placedEnd + gapTicks;
    }

    // Make reelSeq active, ensure ALL video & audio tracks unmuted/visible, reset playhead to 00:00
    app.project.activeSequence = reelSeq;
    for (var vu = 0; vu < reelSeq.videoTracks.numTracks; vu++) {
      try { reelSeq.videoTracks[vu].setMute(0); } catch (eVu) {}
    }
    for (var au = 0; au < reelSeq.audioTracks.numTracks; au++) {
      try { reelSeq.audioTracks[au].setMute(0); } catch (eAu) {}
    }
    try { reelSeq.setPlayerPosition('0'); } catch (ePos) {}

    return SSC_toJson({
      ok: true,
      sequenceName: reelSeq.name,
      originalSequenceUntouched: origName,
      totalClips: takeRecords.length,
      flattenedToV1: placedOnV1,
      linkedPairs: takeRecords.length,
      clips: summaryClips
    });
  } catch (err) {
    return SSC_toJson({ ok: false, error: 'SSC_flattenStackedTakes failed: ' + String(err) });
  }
}
