const express = require('express');
const cors    = require('cors');
const { exec, execFile } = require('child_process');
const path    = require('path');
const fs      = require('fs');
const os      = require('os');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ─── find yt-dlp binary ───────────────────────────────────────────────────────
function getYtDlpBin() {
  // Common install locations
  const candidates = [
    'yt-dlp',
    '/usr/local/bin/yt-dlp',
    '/usr/bin/yt-dlp',
    path.join(os.homedir(), '.local/bin/yt-dlp'),
    // Windows
    'yt-dlp.exe',
    path.join(process.env.APPDATA || '', 'yt-dlp', 'yt-dlp.exe'),
  ];
  return candidates[0]; // exec will search PATH automatically
}

// ─── safe yt-dlp runner ───────────────────────────────────────────────────────
function runYtDlp(args, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const bin = getYtDlpBin();
    const cmd = `"${bin}" ${args}`;
    console.log('[yt-dlp]', cmd);

    exec(cmd, { maxBuffer: 20 * 1024 * 1024, timeout: timeoutMs }, (err, stdout, stderr) => {
      if (err) {
        console.error('[yt-dlp error]', stderr || err.message);
        // Give a clean error message
        const msg = stderr || err.message || 'yt-dlp failed';
        if (msg.includes('not found') || msg.includes('No such file') || err.code === 127) {
          return reject(new Error('yt-dlp is not installed. See README for install instructions.'));
        }
        if (msg.includes('login') || msg.includes('private')) {
          return reject(new Error('This post is private or requires Instagram login.'));
        }
        if (msg.includes('Unsupported URL')) {
          return reject(new Error('Invalid or unsupported Instagram URL.'));
        }
        return reject(new Error(msg.split('\n').filter(Boolean).slice(-2).join(' ')));
      }
      resolve(stdout.trim());
    });
  });
}

// ─── safe JSON parse (yt-dlp can emit multiple JSON lines) ───────────────────
function parseFirstJson(raw) {
  if (!raw) throw new Error('yt-dlp returned empty output');
  // Try first non-empty line
  const lines = raw.split('\n').map(l => l.trim()).filter(Boolean);
  for (const line of lines) {
    if (line.startsWith('{')) {
      try { return JSON.parse(line); } catch {}
    }
  }
  // Try whole output
  try { return JSON.parse(raw); } catch {}
  console.error('[parse fail] raw output:', raw.slice(0, 500));
  throw new Error('Could not parse yt-dlp output. Make sure yt-dlp is up to date: yt-dlp -U');
}

function parseAllJson(raw) {
  if (!raw) return [];
  return raw.split('\n')
    .map(l => l.trim())
    .filter(l => l.startsWith('{'))
    .map(l => { try { return JSON.parse(l); } catch { return null; } })
    .filter(Boolean);
}

// ─── /api/health ─────────────────────────────────────────────────────────────
app.get('/api/health', async (req, res) => {
  try {
    const version = await runYtDlp('--version', 5000);
    res.json({ ok: true, ytdlp: version });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ─── /api/info  (single post or reel) ────────────────────────────────────────
app.post('/api/info', async (req, res) => {
  const { url } = req.body;
  if (!url) return res.status(400).json({ error: 'url is required' });

  // basic validation
  if (!url.includes('instagram.com')) {
    return res.status(400).json({ error: 'Please enter a valid Instagram URL' });
  }

  try {
    const raw = await runYtDlp(
      `--dump-json --no-playlist --no-warnings "${url}"`
    );
    const data = parseFirstJson(raw);

    // Build format list (video-only formats, best first)
    const formats = (data.formats || [])
      .filter(f => f.vcodec && f.vcodec !== 'none' && f.ext)
      .map(f => ({
        format_id : f.format_id,
        ext       : f.ext,
        resolution: f.resolution || (f.width ? `${f.width}x${f.height}` : 'unknown'),
        filesize  : f.filesize || f.filesize_approx || null,
        quality   : f.quality ?? 0,
      }))
      .sort((a, b) => b.quality - a.quality)
      .slice(0, 5);

    res.json({
      title    : data.title || data.description || 'Instagram Video',
      thumbnail: data.thumbnail || null,
      duration : data.duration || null,
      uploader : data.uploader || data.channel || data.uploader_id || 'Instagram',
      formats,
    });
  } catch (e) {
    console.error('/api/info error:', e.message);
    res.status(500).json({ error: e.message });
  }
});

// ─── /api/profile  (bulk - all reels from a profile) ─────────────────────────
app.post('/api/profile', async (req, res) => {
  let { username, limit = 18 } = req.body;
  if (!username) return res.status(400).json({ error: 'username is required' });

  username = username.replace('@', '').replace(/.*instagram\.com\//, '').replace(/\/$/, '').split('?')[0].trim();
  if (!username) return res.status(400).json({ error: 'Invalid username' });

  const profileUrl = `https://www.instagram.com/${username}/`;

  try {
    const raw = await runYtDlp(
      `--dump-json --flat-playlist --playlist-end ${limit} --no-warnings "${profileUrl}"`,
      60000
    );

    const entries = parseAllJson(raw).map(e => ({
      id       : e.id,
      title    : e.title || e.description || 'Reel',
      thumbnail: e.thumbnail || (e.thumbnails && e.thumbnails[0]?.url) || null,
      url      : e.url || e.webpage_url || `https://www.instagram.com/p/${e.id}/`,
      duration : e.duration || null,
      uploader : e.uploader || username,
    }));

    res.json({ username, entries });
  } catch (e) {
    console.error('/api/profile error:', e.message);
    res.status(500).json({ error: e.message });
  }
});

// ─── /api/download  (stream video file to browser) ───────────────────────────
app.get('/api/download', (req, res) => {
  const { url, filename = 'instagram_video.mp4', format = 'best' } = req.query;
  if (!url) return res.status(400).json({ error: 'url is required' });

  const safeFilename = filename.replace(/[^a-z0-9_.\-]/gi, '_').replace(/__+/g, '_');
  const tmpFile = path.join(os.tmpdir(), `ig_${Date.now()}_${Math.random().toString(36).slice(2)}.mp4`);

  const formatArg = format === 'best'
    ? `"bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best"`
    : `"${format}"`;

  const cmd = `"${getYtDlpBin()}" -f ${formatArg} --merge-output-format mp4 -o "${tmpFile}" --no-warnings "${url}"`;
  console.log('[download]', cmd);

  exec(cmd, { timeout: 120000 }, (err) => {
    if (err || !fs.existsSync(tmpFile)) {
      console.error('[download error]', err?.message);
      if (!res.headersSent) res.status(500).json({ error: 'Download failed. Try a different quality.' });
      return;
    }

    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
    res.setHeader('Content-Type', 'video/mp4');

    const stat = fs.statSync(tmpFile);
    res.setHeader('Content-Length', stat.size);

    const stream = fs.createReadStream(tmpFile);
    stream.pipe(res);
    stream.on('close', () => fs.unlink(tmpFile, () => {}));
    stream.on('error', (e) => {
      console.error('[stream error]', e.message);
      fs.unlink(tmpFile, () => {});
    });
  });
});

// ─── fallback → serve frontend ────────────────────────────────────────────────
app.get('*', (_, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

// ─── start ────────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`\n✅  InstaDown running  →  http://localhost:${PORT}`);
  console.log(`   Checking yt-dlp...`);
  runYtDlp('--version', 5000)
    .then(v => console.log(`   yt-dlp version: ${v} ✓`))
    .catch(() => console.warn(`   ⚠️  yt-dlp NOT found! Run: pip install yt-dlp  or  brew install yt-dlp`));
});
