import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT || 4173);

function buildReadmeHtml(readme, forcedMode) {
  const dropFrag = forcedMode === 'dark' ? '#gh-light-mode-only' : '#gh-dark-mode-only';
  const keepFrag = forcedMode === 'dark' ? '#gh-dark-mode-only' : '#gh-light-mode-only';
  // Remove linked cards for the opposite theme, then standalone images for the opposite theme
  let out = readme
    .replace(new RegExp(`<a\\s+href="[^"]*${dropFrag}">[\\s\\S]*?<\\/a>`, 'g'), '')
    .replace(new RegExp(`<img\\s+[^>]*src="[^"]*${dropFrag}"[^>]*>`, 'g'), '');
  // Strip remaining GitHub theme fragments and rewrite image src to absolute local path
  out = out
    .replace(new RegExp(keepFrag, 'g'), '')
    .replace(
      /<img\s+alt="([^"]*)"\s+src="(profile\/cards\/[^"]+\.svg)"\s+width="([^"]*)">/g,
      (_, alt, src, width) =>
        `<img alt="${alt}" src="/${src}" style="width:${width};max-width:100%;height:auto;vertical-align:top;display:inline-block;" />`
    );
  return out;
}

async function renderPage() {
  const readme = await readFile(path.join(ROOT, 'README.md'), 'utf8');
  const darkHtml = buildReadmeHtml(readme, 'dark');
  const lightHtml = buildReadmeHtml(readme, 'light');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Ho-Duy-Vu — GitHub Profile SVG Preview</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
      background: #0d1117;
      color: #e6edf3;
    }
    header {
      position: sticky;
      top: 0;
      z-index: 10;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 12px 24px;
      background: rgba(13, 17, 23, 0.92);
      border-bottom: 1px solid #30363d;
      backdrop-filter: blur(8px);
    }
    header h1 { font-size: 15px; margin: 0; font-weight: 600; }
    .controls { display: flex; gap: 8px; }
    button {
      border: 1px solid #30363d;
      background: #21262d;
      color: #e6edf3;
      padding: 6px 14px;
      border-radius: 6px;
      cursor: pointer;
      font-size: 13px;
      font-weight: 500;
    }
    button.active {
      background: #2b7a4e;
      border-color: #5cb886;
      color: #fff;
    }
    main {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 28px;
      padding: 28px 20px 60px;
    }
    .panel {
      width: 100%;
      max-width: 896px;
      border-radius: 12px;
      padding: 24px;
      border: 1px solid transparent;
    }
    .panel.dark { background: #0d1117; border-color: #30363d; color: #e6edf3; }
    .panel.light { background: #ffffff; border-color: #d0d7de; color: #1f2328; }
    .badge {
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      margin-bottom: 16px;
      opacity: 0.72;
    }
    .panel p {
      margin: 0 0 14px;
      line-height: 0;
      text-align: center;
      white-space: nowrap;
    }
    .panel a { text-decoration: none; }
    body[data-view="dark"] .panel.light { display: none; }
    body[data-view="light"] .panel.dark { display: none; }
    body[data-view="both"] .panel { max-width: 680px; }
  </style>
</head>
<body data-view="both">
  <header>
    <h1>Ho-Duy-Vu · GitHub Profile Preview (GitHub README width: 896px)</h1>
    <div class="controls">
      <button data-set="dark">Dark</button>
      <button data-set="light">Light</button>
      <button data-set="both" class="active">Side by Side</button>
    </div>
  </header>
  <main>
    <section class="panel dark">
      <div class="badge">GitHub Dark Mode (#0d1117)</div>
      ${darkHtml}
    </section>
    <section class="panel light">
      <div class="badge">GitHub Light Mode (#ffffff)</div>
      ${lightHtml}
    </section>
  </main>
  <script>
    const buttons = document.querySelectorAll('button[data-set]');
    buttons.forEach((btn) => {
      btn.addEventListener('click', () => {
        document.body.setAttribute('data-view', btn.dataset.set);
        buttons.forEach((b) => b.classList.toggle('active', b === btn));
      });
    });
  </script>
</body>
</html>`;
}

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url || '/', `http://localhost:${PORT}`);
    if (reqUrl.pathname === '/' || reqUrl.pathname === '/index.html') {
      const html = await renderPage();
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }

    if (reqUrl.pathname.startsWith('/profile/cards/') && reqUrl.pathname.endsWith('.svg')) {
      const safeRel = path.normalize(reqUrl.pathname.slice(1));
      const fullPath = path.resolve(ROOT, safeRel);
      if (fullPath.startsWith(path.join(ROOT, 'profile', 'cards')) && existsSync(fullPath)) {
        const svg = await readFile(fullPath);
        res.writeHead(200, {
          'Content-Type': 'image/svg+xml; charset=utf-8',
          'Cache-Control': 'no-cache'
        });
        res.end(svg);
        return;
      }
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(String(err));
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Profile SVG preview running at http://localhost:${PORT}`);
});
