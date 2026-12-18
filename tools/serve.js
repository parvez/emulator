// Local web server for development: `npm start`, then open http://localhost:8080
// Serves files as they are, and sends every other address to index.html,
// the same way vercel.json does on the live site. It also sends the headers
// vercel.json sets for every address ("/(.*)"), such as the Content Security
// Policy, so anything the policy would block shows up here first. No dependencies.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PORT = +process.env.PORT || 8080;

// the headers vercel.json gives every address, read on each request so edits apply at once
function siteHeaders() {
  try {
    const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
    const out = {};
    for (const rule of config.headers || []) {
      if (rule.source !== '/(.*)') continue;
      for (const h of rule.headers) out[h.key] = h.value;
    }
    return out;
  } catch (e) { return {}; }
}
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ico': 'image/x-icon'
};

http.createServer((req, res) => {
  let rel;
  try { rel = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
  catch (e) { res.writeHead(400); res.end('Bad address'); return; }
  let file = path.join(ROOT, path.normalize(rel));
  if (!file.startsWith(ROOT + path.sep) && file !== ROOT) { res.writeHead(403); res.end('Forbidden'); return; }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) file = path.join(ROOT, 'index.html');
    fs.readFile(file, (err2, data) => {
      if (err2) { res.writeHead(500); res.end('Could not read ' + path.relative(ROOT, file)); return; }
      res.writeHead(200, Object.assign(siteHeaders(), { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' }));
      res.end(data);
    });
  });
}).listen(PORT, '127.0.0.1', () => {
  console.log('emulator.sh running at http://localhost:' + PORT);
});
