// Minimal static file server for release-gate fixture previews.
// Usage: node serve.mjs <root-dir> [port]
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(process.argv[2]);
const port = Number(process.argv[3] || 0);

const TYPES = { '.html': 'text/html', '.json': 'application/json', '.xml': 'application/xml', '.txt': 'text/plain' };

createServer(async (req, res) => {
  try {
    let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    let file = path.join(root, rel);
    const candidates = [file];
    if (!path.extname(file)) candidates.push(`${file}.html`, path.join(file, 'index.html'));
    for (const c of candidates) {
      try {
        const s = await stat(c);
        if (s.isFile()) {
          res.writeHead(200, { 'content-type': TYPES[path.extname(c)] || 'application/octet-stream' });
          res.end(await readFile(c));
          return;
        }
      } catch { /* next */ }
    }
    res.writeHead(404, { 'content-type': 'text/html' });
    res.end('<h1>404</h1>');
  } catch (err) {
    res.writeHead(500); res.end(String(err));
  }
}).listen(port, '127.0.0.1', function () {
  console.log(`serving ${root} on http://127.0.0.1:${this.address().port}`);
});
