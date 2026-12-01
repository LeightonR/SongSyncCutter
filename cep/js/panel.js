/* global __adobe_cep__ */
(function () {
  'use strict';

  var fs = require('fs');
  var os = require('os');
  var path = require('path');
  var http = require('http');
  var childProcess = require('child_process');

  var DEFAULT_PORT = 17425;
  var HOST = '127.0.0.1';
  var HOST_JSX_VERSION = 4;

  // In CEP --mixed-context, __dirname is the extension root; in standalone Node, it is <extRoot>/js
  var extRoot = fs.existsSync(path.join(__dirname, 'ui_app.html'))
    ? __dirname
    : path.join(__dirname, '..');

  var runtimeConfigPath = path.join(extRoot, 'runtime_config.json');
  var uiHtmlPath = path.join(extRoot, 'ui_app.html');
  var assetsDir = path.join(extRoot, 'assets');
  var hostJsxPath = path.join(extRoot, 'jsx', 'host.jsx');
  var xmlExportPath = path.join(extRoot, 'backend', 'xml_export.py');
  var debugLogFile = path.join(os.tmpdir(), 'songsynccutter_panel_debug.log');

  var server = null;
  var boundPort = DEFAULT_PORT;
  var activeChild = null;
  var jobs = {};
  var jobCounter = 0;

  function writeDebug(msg) {
    try {
      fs.appendFileSync(debugLogFile, '[' + new Date().toISOString() + '] ' + msg + '\n', 'utf8');
    } catch (e) {}
  }

  function loadRuntimeConfig() {
    var defaultPy = process.platform === 'win32' ? 'python' : 'python3';
    var cfg = {
      python: defaultPy,
      cli_path: path.join(extRoot, 'backend', 'cli.py'),
      extra_path: ''
    };
    try {
      if (fs.existsSync(runtimeConfigPath)) {
        var parsed = JSON.parse(fs.readFileSync(runtimeConfigPath, 'utf8').replace(/^\uFEFF/, ''));
        if (parsed.python) cfg.python = parsed.python;
        if (parsed.cli_path && fs.existsSync(parsed.cli_path)) cfg.cli_path = parsed.cli_path;
        if (parsed.extra_path) cfg.extra_path = parsed.extra_path;
      }
    } catch (e) {
      writeDebug('runtime_config error: ' + e.message);
    }
    // Reflexive fallback: if configured python path was moved/deleted, fall back to bundled .venv or PATH
    if (cfg.python !== defaultPy && !fs.existsSync(cfg.python)) {
      var venvPy = process.platform === 'win32'
        ? path.join(extRoot, '.venv', 'Scripts', 'python.exe')
        : path.join(extRoot, '.venv', 'bin', 'python3');
      cfg.python = fs.existsSync(venvPy) ? venvPy : defaultPy;
    }
    return cfg;
  }

  var runtime = loadRuntimeConfig();

  function hasCepHost() {
    return typeof window !== 'undefined' && typeof window.__adobe_cep__ !== 'undefined';
  }

  function evalHostRaw(script) {
    return new Promise(function (resolve, reject) {
      if (!hasCepHost()) {
        reject(new Error('Premiere Pro CEP host is not connected. Open Window -> Extensions -> SongSync Cutter inside Premiere Pro.'));
        return;
      }
      try {
        window.__adobe_cep__.evalScript(script, function (res) {
          resolve(res);
        });
      } catch (err) {
        reject(err);
      }
    });
  }

  async function ensureHostLoaded() {
    var jsxForward = hostJsxPath.replace(/\\/g, '/');
    var check = await evalHostRaw('(typeof SSC_HOST_VERSION !== "undefined" && SSC_HOST_VERSION >= ' + HOST_JSX_VERSION + ') ? "ok" : "reload"');
    if (check !== 'ok') {
      writeDebug('Injecting host.jsx v' + HOST_JSX_VERSION + ': ' + jsxForward);
      await evalHostRaw('$.evalFile(' + JSON.stringify(jsxForward) + '); "ok";');
    }
  }

  async function callPremiere(fnName, argObj) {
    await ensureHostLoaded();
    var expr = argObj === undefined
      ? (fnName + '()')
      : (fnName + '(' + JSON.stringify(JSON.stringify(argObj)) + ')');
    var raw = await evalHostRaw(expr);
    var parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      throw new Error(fnName + ' returned invalid JSON: ' + String(raw).slice(0, 240));
    }
    if (!parsed || parsed.ok === false) {
      throw new Error((parsed && parsed.error) || (fnName + ' failed.'));
    }
    return parsed;
  }

  function sendJson(res, statusCode, obj) {
    var body = JSON.stringify(obj);
    res.writeHead(statusCode, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    res.end(body);
  }

  function readBody(req) {
    return new Promise(function (resolve, reject) {
      var chunks = [];
      req.on('data', function (c) { chunks.push(c); });
      req.on('end', function () {
        var str = Buffer.concat(chunks).toString('utf8');
        if (!str) return resolve({});
        try { resolve(JSON.parse(str)); } catch (e) { reject(e); }
      });
      req.on('error', reject);
    });
  }

  function buildSpawnEnv() {
    var env = Object.assign({}, process.env);
    var extra = [];
    if (runtime.extra_path) extra.push(runtime.extra_path);
    if (process.platform === 'darwin') {
      extra.push('/opt/homebrew/bin', '/usr/local/bin');
    }
    if (extra.length) {
      env.PATH = extra.join(path.delimiter) + path.delimiter + (env.PATH || '');
    }
    return env;
  }

  function startAnalyzeJob(videoPath, songPath, minDuration) {
    if (activeChild) {
      try { activeChild.kill(); } catch (e) {}
      activeChild = null;
    }
    jobCounter++;
    var id = 'job_' + Date.now() + '_' + jobCounter;
    var job = {
      id: id,
      state: 'running',
      pct: 2,
      message: 'Starting 48 kHz sub-millisecond matching engine...',
      logs: [],
      result: null,
      error: null
    };
    jobs[id] = job;

    var args = [
      runtime.cli_path,
      '--video', String(videoPath),
      '--song', String(songPath),
      '--min-duration', String(minDuration || 4)
    ];

    writeDebug('Spawning engine: ' + runtime.python + ' ' + args.join(' '));
    var child = childProcess.spawn(runtime.python, args, { env: buildSpawnEnv(), windowsHide: true });
    activeChild = child;

    var buf = '';
    child.stdout.on('data', function (chunk) {
      buf += chunk.toString('utf8');
      var lines = buf.split(/\r?\n/);
      buf = lines.pop();
      lines.forEach(function (line) {
        if (!line.trim()) return;
        try {
          var msg = JSON.parse(line);
          if (msg.type === 'progress') {
            job.pct = msg.pct;
            job.message = msg.msg;
            job.logs.push('[' + msg.pct + '%] ' + msg.msg);
          } else if (msg.type === 'result') {
            job.result = msg.data;
          } else if (msg.type === 'error') {
            job.error = msg.error;
            job.logs.push('ERROR: ' + msg.error);
          }
        } catch (e) {
          job.logs.push(line);
        }
      });
    });

    child.stderr.on('data', function (chunk) {
      var txt = chunk.toString('utf8').trim();
      if (txt) job.logs.push('stderr: ' + txt);
    });

    child.on('error', function (err) {
      activeChild = null;
      job.state = 'error';
      job.error = 'Could not launch Python (' + runtime.python + '): ' + err.message;
    });

    child.on('close', function (code) {
      activeChild = null;
      if (job.state === 'cancelled') return;
      if (code === 0 && job.result) {
        job.state = 'done';
        job.pct = 100;
        job.message = 'Found ' + (job.result.take_count || 0) + ' synced take(s) in ' + job.result.elapsed_sec + 's.';
      } else {
        job.state = 'error';
        job.error = job.error || ('Engine exited with code ' + code);
      }
    });

    return job;
  }

  function nativeBrowseFile(kind) {
    return new Promise(function (resolve, reject) {
      if (process.platform === 'win32') {
        var filter = kind === 'song'
          ? 'Audio Files (*.wav;*.flac;*.mp3;*.m4a;*.aac;*.ogg;*.aiff)|*.wav;*.flac;*.mp3;*.m4a;*.aac;*.ogg;*.aiff|All Files (*.*)|*.*'
          : 'Video Files (*.mov;*.mp4;*.mxf;*.mkv;*.avi;*.mts)|*.mov;*.mp4;*.mxf;*.mkv;*.avi;*.mts|All Files (*.*)|*.*';
        var ps = [
          'Add-Type -AssemblyName System.Windows.Forms;',
          '$d = New-Object System.Windows.Forms.OpenFileDialog;',
          '$d.Filter = "' + filter + '";',
          'if ($d.ShowDialog() -eq "OK") { Write-Output $d.FileName }'
        ].join(' ');
        childProcess.execFile('powershell', ['-NoProfile', '-STA', '-Command', ps], { windowsHide: true }, function (err, stdout) {
          if (err) return reject(err);
          resolve((stdout || '').trim());
        });
      } else if (process.platform === 'darwin') {
        var prompt = kind === 'song' ? 'Choose Reference Song' : 'Choose Video File';
        childProcess.execFile('osascript', ['-e', 'POSIX path of (choose file with prompt "' + prompt + '")'], function (err, stdout) {
          if (err) return reject(err);
          resolve((stdout || '').trim());
        });
      } else {
        reject(new Error('Native file dialog not supported on this OS; paste path directly.'));
      }
    });
  }

  function exportPremiereXml(resultObj) {
    return new Promise(function (resolve, reject) {
      if (!fs.existsSync(xmlExportPath)) {
        return reject(new Error('xml_export.py not found in extension backend.'));
      }
      var vidPath = (resultObj.video && resultObj.video.path) || '';
      var outDir = vidPath ? path.dirname(vidPath) : os.homedir();
      var baseName = vidPath ? path.basename(vidPath, path.extname(vidPath)) : 'SongSync';
      var outXml = path.join(outDir, baseName + '_SongSync.xml');
      var tmpJson = path.join(os.tmpdir(), 'songsync_export_' + Date.now() + '.json');
      fs.writeFileSync(tmpJson, JSON.stringify(resultObj), 'utf8');

      childProcess.execFile(runtime.python, [xmlExportPath, tmpJson, outXml, baseName + ' [SongSync]'], { env: buildSpawnEnv(), windowsHide: true }, function (err, stdout, stderr) {
        try { fs.unlinkSync(tmpJson); } catch (e) {}
        if (err) return reject(new Error(stderr || err.message));
        resolve(outXml);
      });
    });
  }

  function findAppBrowser() {
    var candidates = process.platform === 'win32'
      ? [
          'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
          'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
          'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe'
        ]
      : [
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
          '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
          '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser'
        ];
    for (var i = 0; i < candidates.length; i++) {
      if (fs.existsSync(candidates[i])) return candidates[i];
    }
    return null;
  }

  function openFloatingWindow() {
    var appUrl = 'http://' + HOST + ':' + boundPort + '/';
    var browser = findAppBrowser();
    var profileDir = path.join(os.tmpdir(), 'songsynccutter_app_profile');
    try { fs.mkdirSync(profileDir, { recursive: true }); } catch (e) {}

    if (browser) {
      writeDebug('Launching floating studio window: ' + browser + ' --app=' + appUrl);
      var child = childProcess.spawn(browser, [
        '--app=' + appUrl,
        '--window-size=540,820',
        '--user-data-dir=' + profileDir,
        '--no-first-run',
        '--no-default-browser-check'
      ], { detached: true, stdio: 'ignore', windowsHide: false });
      child.unref();
    } else if (process.platform === 'win32') {
      childProcess.spawn('cmd', ['/c', 'start', '', appUrl], { detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'darwin') {
      childProcess.spawn('open', [appUrl], { detached: true, stdio: 'ignore' }).unref();
    }
  }

  function shutdownOldBridge(port) {
    return new Promise(function (resolve) {
      var req = http.request({
        hostname: HOST,
        port: port,
        path: '/api/shutdown',
        method: 'POST',
        timeout: 350
      }, function () {
        setTimeout(resolve, 150);
      });
      req.on('error', function () { resolve(); });
      req.on('timeout', function () { req.destroy(); resolve(); });
      req.end();
    });
  }

  function serveAsset(res, relName) {
    var safeName = path.basename(relName);
    var full = path.join(assetsDir, safeName);
    if (!fs.existsSync(full)) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    var ext = path.extname(safeName).toLowerCase();
    var mime = ext === '.svg' ? 'image/svg+xml' : ext === '.png' ? 'image/png' : 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'public, max-age=3600' });
    fs.createReadStream(full).pipe(res);
  }

  function createBridgeServer() {
    return http.createServer(async function (req, res) {
      var u = new URL(req.url, 'http://' + HOST);
      var pathname = u.pathname;

      try {
        if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
          var html = fs.readFileSync(uiHtmlPath, 'utf8');
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(html);
          return;
        }

        if (req.method === 'GET' && pathname.indexOf('/assets/') === 0) {
          serveAsset(res, pathname.slice('/assets/'.length));
          return;
        }

        if (req.method === 'GET' && pathname === '/api/health') {
          sendJson(res, 200, { ok: true, version: '1.0.0', connectedToPremiere: hasCepHost(), port: boundPort });
          return;
        }

        if (req.method === 'GET' && pathname === '/api/sequence') {
          var seq = await callPremiere('SSC_inspectSequence');
          sendJson(res, 200, seq);
          return;
        }

        if (req.method === 'POST' && pathname === '/api/analyze') {
          var body = await readBody(req);
          if (!body.videoPath || !body.songPath) {
            sendJson(res, 400, { ok: false, error: 'videoPath and songPath are required.' });
            return;
          }
          var job = startAnalyzeJob(body.videoPath, body.songPath, body.minDuration);
          sendJson(res, 200, { ok: true, jobId: job.id });
          return;
        }

        if (req.method === 'GET' && pathname === '/api/job') {
          var jid = u.searchParams.get('id');
          var j = jobs[jid];
          if (!j) {
            sendJson(res, 404, { ok: false, error: 'Unknown job id.' });
            return;
          }
          sendJson(res, 200, {
            ok: true,
            id: j.id,
            state: j.state,
            pct: j.pct,
            message: j.message,
            logs: j.logs,
            result: j.result,
            error: j.error
          });
          return;
        }

        if (req.method === 'POST' && pathname === '/api/cancel') {
          if (activeChild) {
            try { activeChild.kill(); } catch (e) {}
            activeChild = null;
          }
          Object.keys(jobs).forEach(function (k) {
            if (jobs[k].state === 'running') jobs[k].state = 'cancelled';
          });
          sendJson(res, 200, { ok: true });
          return;
        }

        if (req.method === 'POST' && pathname === '/api/apply') {
          var applyBody = await readBody(req);
          var applyRes = await callPremiere('SSC_applySyncCuts', applyBody);
          sendJson(res, 200, applyRes);
          return;
        }

        if (req.method === 'POST' && pathname === '/api/flatten') {
          var flattenBody = await readBody(req);
          var flattenRes = await callPremiere('SSC_flattenStackedTakes', flattenBody);
          sendJson(res, 200, flattenRes);
          return;
        }

        if (req.method === 'POST' && pathname === '/api/jump') {
          var jumpBody = await readBody(req);
          await ensureHostLoaded();
          var rawJump = await evalHostRaw('SSC_jumpToTicks(' + JSON.stringify(String(jumpBody.ticks || '0')) + ')');
          sendJson(res, 200, JSON.parse(rawJump));
          return;
        }

        if (req.method === 'POST' && pathname === '/api/browse') {
          var bBody = await readBody(req);
          var chosen = await nativeBrowseFile(bBody.kind || 'video');
          sendJson(res, 200, { ok: true, path: chosen });
          return;
        }

        if (req.method === 'POST' && pathname === '/api/export-xml') {
          var xBody = await readBody(req);
          var xmlPath = await exportPremiereXml(xBody.result);
          sendJson(res, 200, { ok: true, xmlPath: xmlPath });
          return;
        }

        if (req.method === 'POST' && pathname === '/api/shutdown') {
          sendJson(res, 200, { ok: true });
          setTimeout(function () {
            try { if (server) server.close(); } catch (e) {}
          }, 20);
          return;
        }

        sendJson(res, 404, { ok: false, error: 'Not found: ' + pathname });
      } catch (err) {
        writeDebug('API error on ' + pathname + ': ' + err.message);
        sendJson(res, 500, { ok: false, error: err.message || String(err) });
      }
    });
  }

  function startListening(port) {
    return new Promise(function (resolve, reject) {
      server = createBridgeServer();
      server.once('error', function (err) {
        if (err.code === 'EADDRINUSE' && port !== 0) {
          // Graceful fallback to ephemeral port if another app owns 17425
          startListening(0).then(resolve, reject);
        } else {
          reject(err);
        }
      });
      server.listen(port, HOST, function () {
        boundPort = server.address().port;
        resolve(boundPort);
      });
    });
  }

  async function boot() {
    writeDebug('SongSync Cutter v1.0.0 bridge booting (hasCepHost=' + hasCepHost() + ')');
    await shutdownOldBridge(DEFAULT_PORT);

    try {
      await startListening(DEFAULT_PORT);
      writeDebug('Bridge live on http://' + HOST + ':' + boundPort);
      var st = document.getElementById('bridge-status');
      if (st) st.textContent = 'Live Premiere Pro bridge running at http://' + HOST + ':' + boundPort;
      if (hasCepHost()) openFloatingWindow();
    } catch (err) {
      writeDebug('Failed to bind bridge: ' + err.message);
      var stErr = document.getElementById('bridge-status');
      if (stErr) stErr.textContent = 'Bridge error: ' + err.message;
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', function () {
        try { if (activeChild) activeChild.kill(); } catch (e) {}
        try { if (server) server.close(); } catch (e2) {}
      });
      var btn = document.getElementById('btn-popout');
      if (btn) btn.addEventListener('click', openFloatingWindow);
    }
  }

  if (typeof module !== 'undefined' && module.exports && !hasCepHost()) {
    module.exports = { createBridgeServer: createBridgeServer, DEFAULT_PORT: DEFAULT_PORT, HOST: HOST };
  } else {
    boot();
  }
})();
