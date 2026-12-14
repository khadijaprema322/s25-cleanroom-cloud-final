'use strict';
// "Do not commit any keys or connection strings to GitHub. Each exposed secret costs 5 points."
// This test scans every file Git would publish (tracked files plus new files that are not ignored)
// for the secret formats used in this project, and checks that .gitignore protects the local files.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');

const PATTERNS = [
  ['Event Hub / IoT Hub connection string', /Endpoint=sb:\/\/[^\s"']+/i],
  ['SharedAccessKey value', /SharedAccessKey=[A-Za-z0-9+/=]{20,}/],
  ['Cosmos DB connection string', /AccountEndpoint=https:\/\/[^;\s]+;AccountKey=/i],
  ['Storage connection string', /DefaultEndpointsProtocol=https?;/i],
  ['SignalR connection string', /Endpoint=https:\/\/[^;\s]*signalr\.net;AccessKey=[A-Za-z0-9+/=]{20,}/i],
  ['SAS token', /SharedAccessSignature sr=[^&\s]+&sig=[A-Za-z0-9%+/=]{20,}/],
  ['Logic App / SAS signature in a URL', /[?&]sig=[A-Za-z0-9_%\-+/=]{20,}/],
  ['Function key in a URL', /[?&]code=[A-Za-z0-9_\-=]{20,}/],
  ['JWT or license token', /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  ['private key block', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ['device key typed into the sketch', /DEVICE_KEY\s*=\s*"(?!PASTE)[^"]{8,}"/],
  ['quoted 44-character base64 key (a 32-byte Azure key)', /["'][A-Za-z0-9+/]{43}=["']/],
  ['master key / primary key value', /(?:masterKey|primaryKey|PRIMARY KEY)\s*[:=]\s*["']?[A-Za-z0-9+/=]{30,}/i]
];

function listFiles() {
  try {
    const out = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: ROOT, encoding: 'utf8' });
    const files = out.split('\0').filter(Boolean);
    if (files.length > 0) return files;
  } catch (e) { /* not a git repository: walk the folder instead */ }
  const found = [];
  (function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (['node_modules', '.git'].includes(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else found.push(path.relative(ROOT, full));
    }
  })(ROOT);
  return found;
}

const BINARY = /\.(png|jpe?g|gif|ico|zip|pdf|woff2?)$/i;

test('no secret formats in any file that would be published', () => {
  const files = listFiles().filter((f) => !BINARY.test(f));
  assert.ok(files.length > 10, 'file list looks complete');
  const hits = [];
  for (const f of files) {
    const text = fs.readFileSync(path.join(ROOT, f), 'utf8');
    for (const [label, re] of PATTERNS) {
      const m = text.match(re);
      if (m) hits.push(`${f}: ${label}`);
    }
  }
  assert.deepEqual(hits, [], 'Possible secrets found:\n' + hits.join('\n'));
});

test('local secret files are never part of what Git publishes', () => {
  const published = listFiles();
  const forbidden = [/(^|\/)config\.js$/, /(^|\/)env\.sh$/, /local\.settings\.json$/, /\.license(\.txt)?$/i, /(^|\/)\.env/, /\.pem$/i, /\.zip$/i];
  const bad = published.filter((f) => forbidden.some((re) => re.test(f)));
  assert.deepEqual(bad, [], 'These files must be listed in .gitignore: ' + bad.join(', '));
});

test('.gitignore lists the local secret files', () => {
  const gi = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
  for (const entry of ['dashboard/config.js', 'infra/env.sh', 'functions/local.settings.json', '*.license', 'node_modules/']) {
    assert.ok(gi.split('\n').map((l) => l.trim()).includes(entry), `.gitignore must contain ${entry}`);
  }
});

test('the sample files only contain placeholders', () => {
  const sample = fs.readFileSync(path.join(ROOT, 'dashboard', 'config.sample.js'), 'utf8');
  assert.match(sample, /YOUR-APP/);
  assert.match(sample, /PASTE-THE-DEFAULT-HOST-KEY-HERE/);
  const ino = fs.readFileSync(path.join(ROOT, 'device', 'S25_Cleanroom_IoTHub.ino'), 'utf8');
  assert.match(ino, /DEVICE_KEY\s*=\s*"PASTE-/);
  assert.match(ino, /IOT_HUB_HOST\s*=\s*"PASTE-/);
});
