import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { textToBitmap } from './lib/pixel-font.mjs';
import { buildEmbeddedFontCss } from './lib/fonts.mjs';
import { renderIconSvg } from './lib/icons.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CONFIG_PATH = path.join(__dirname, 'config.json');
const DATA_PATH = path.join(__dirname, 'data', 'github.json');
const CARDS_DIR = path.join(__dirname, 'cards');
const README_PATH = path.join(ROOT, 'README.md');

function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function shortHash(text) {
  return crypto.createHash('sha1').update(String(text)).digest('hex').slice(0, 7);
}

function seededRand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function formatNumber(n) {
  return Number(n || 0).toLocaleString('en-US');
}

function formatDateShort(iso) {
  if (!iso) return 'N/A';
  const [y, m, d] = String(iso).split('-');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const mo = months[Number(m) - 1] || m;
  return `${mo} ${Number(d)}, ${y}`;
}

function wrapText(text, maxChars, maxLines = 2) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let current = '';
  for (const w of words) {
    const candidate = current ? `${current} ${w}` : w;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = w;
      if (lines.length === maxLines - 1) break;
    }
  }
  const usedWords = lines.join(' ').split(/\s+/).filter(Boolean).length;
  const rest = words.slice(usedWords).join(' ');
  if (rest) {
    lines.push(rest.length > maxChars ? rest.slice(0, maxChars - 1).trimEnd() + '…' : rest);
  }
  return lines.slice(0, maxLines);
}

function buildSampleData(username) {
  const rng = seededRand(20261220);
  const weeks = [];
  const today = new Date('2026-12-20T00:00:00Z');
  const start = new Date(today);
  start.setUTCDate(start.getUTCDate() - 52 * 7 - start.getUTCDay());

  let total = 0;
  let longestDates = [];
  let bestStart = null;
  let bestEnd = null;
  let runDates = [];
  let runStart = null;

  for (let w = 0; w < 53; w++) {
    const days = [];
    for (let d = 0; d < 7; d++) {
      const dt = new Date(start);
      dt.setUTCDate(start.getUTCDate() + w * 7 + d);
      if (dt > today) continue;
      const iso = dt.toISOString().slice(0, 10);
      const r = rng();
      // Create a realistic sample streak window in weeks 30..32
      let count = 0;
      if (w >= 28 && w <= 30 && d < 6) {
        count = 2 + Math.floor(rng() * 8);
      } else if (w >= 50) {
        count = d === 0 ? 0 : 1 + Math.floor(rng() * 6);
      } else if (r > 0.42) {
        count = r > 0.88 ? 8 + Math.floor(rng() * 9) : 1 + Math.floor(rng() * 6);
      }
      total += count;
      days.push({ date: iso, contributionCount: count });
      if (count > 0) {
        if (!runStart) runStart = iso;
        runDates.push(iso);
        if (runDates.length > longestDates.length) {
          longestDates = [...runDates];
          bestStart = runStart;
          bestEnd = iso;
        }
      } else {
        runDates = [];
        runStart = null;
      }
    }
    if (days.length > 0) weeks.push({ contributionDays: days });
  }

  return {
    isSample: true,
    username,
    stats: {
      commits: 642,
      prs: 38,
      issues: 19,
      stars: 24,
      repos: 18,
      followers: 15
    },
    languages: [
      { name: 'Python', percent: 44 },
      { name: 'TypeScript', percent: 31 },
      { name: 'JavaScript', percent: 11 },
      { name: 'HTML', percent: 6 },
      { name: 'CSS', percent: 5 },
      { name: 'Other', percent: 3 }
    ],
    calendar: {
      totalContributions: total,
      weeks
    },
    currentStreak: {
      days: 6,
      startDate: '2026-12-15',
      endDate: '2026-12-20'
    },
    longestStreak: {
      days: longestDates.length,
      startDate: bestStart,
      endDate: bestEnd,
      dates: longestDates
    }
  };
}

async function loadPortraitGrid(avatarPath) {
  const { data, info } = await sharp(avatarPath)
    .resize(40, 40, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const lums = [];
  for (let i = 0; i < 40 * 40; i++) {
    const idx = i * info.channels;
    if (data[idx + 3] > 110) {
      lums.push(0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2]);
    }
  }
  const sortedLums = [...lums].sort((a, b) => a - b);
  const pMin = sortedLums[Math.floor(sortedLums.length * 0.03)] ?? 0;
  const pMax = sortedLums[Math.floor(sortedLums.length * 0.98)] ?? 255;

  function rankOf(val) {
    let lo = 0;
    let hi = sortedLums.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sortedLums[mid] < val) lo = mid + 1;
      else hi = mid;
    }
    return sortedLums.length > 1 ? lo / (sortedLums.length - 1) : 0.5;
  }

  const cells = [];
  for (let y = 0; y < 40; y++) {
    for (let x = 0; x < 40; x++) {
      const idx = (y * 40 + x) * info.channels;
      if (data[idx + 3] <= 110) continue;
      const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
      const norm = Math.max(0, Math.min(1, (lum - pMin) / Math.max(1, pMax - pMin)));
      const gammaNorm = Math.pow(norm, 1.35);
      const pctRank = rankOf(lum);
      const blended = Math.max(0, Math.min(1, 0.5 * pctRank + 0.5 * gammaNorm));
      // lightIdx: 0 (brightest skin) -> 6 (darkest hair/shirt)
      // darkIdx:  6 (brightest skin) -> 0 (darkest hair/shirt)
      const lightIdx = Math.min(6, Math.floor((1 - blended) * 7));
      const darkIdx = Math.min(6, Math.floor(blended * 7));
      cells.push({ x, y, lightIdx, darkIdx });
    }
  }
  return cells;
}

function sampleBadge(theme, x, y, label = 'Sample data') {
  const w = 104;
  return `
  <g transform="translate(${x} ${y})">
    <rect width="${w}" height="24" rx="12" fill="${theme.pillBg}" stroke="${theme.pillBorder}" stroke-width="1"/>
    <circle cx="14" cy="12" r="3.5" fill="${theme.accent}"/>
    <text x="25" y="16" font-size="10.5" font-weight="700" fill="${theme.secondary}">${escapeXml(label)}</text>
  </g>`;
}

function cardShell({ width, height, theme, title, fontCss, extraCss, body }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(title)}">
  <title>${escapeXml(title)}</title>
  <style>
    ${fontCss}
    text { font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace; }
    .sq-pop {
      transform-box: fill-box;
      transform-origin: center;
      animation: sqPop 12s cubic-bezier(0.22, 1, 0.36, 1) infinite both;
    }
    @keyframes sqPop {
      0%   { opacity: 0.12; transform: scale(0.35); }
      6%   { opacity: 1;    transform: scale(1.06); }
      10%  { opacity: 1;    transform: scale(1); }
      84%  { opacity: 1;    transform: scale(1); }
      92%  { opacity: 0.12; transform: scale(0.45); }
      100% { opacity: 0.12; transform: scale(0.35); }
    }
    .fade-hold {
      animation: fadeHold 12s ease-in-out infinite both;
    }
    @keyframes fadeHold {
      0%   { opacity: 0; transform: translateY(5px); }
      8%   { opacity: 1; transform: translateY(0); }
      84%  { opacity: 1; transform: translateY(0); }
      92%  { opacity: 0; transform: translateY(-3px); }
      100% { opacity: 0; transform: translateY(5px); }
    }
    ${extraCss || ''}
    @media (prefers-reduced-motion: reduce) {
      .sq-pop, .fade-hold, .name-lit, .name-bg, .block-drop, .branch-line, .streak-hi {
        animation: none !important;
        transition: none !important;
        opacity: 1 !important;
        transform: none !important;
        stroke-dashoffset: 0 !important;
      }
      .shimmer-overlay { animation: none !important; opacity: 0 !important; }
    }
  </style>
  <rect x="0.75" y="0.75" width="${width - 1.5}" height="${height - 1.5}" rx="18" fill="${theme.card}" stroke="${theme.border}" stroke-width="1.5"/>
  ${body}
</svg>\n`;
}

async function renderHeader(config, theme, mode, portraitCells) {
  const width = 1280;
  const height = 420;
  const gridOriginX = 48;
  const gridOriginY = 42;
  const cell = 8.4;
  const sq = 6.9;

  // Name 5x7 bitmap on a tighter, bolder contribution-style background matrix
  const bm = textToBitmap(config.shortName);
  const cols = bm.width + 6;
  const rows = 9;
  const offsetX = Math.floor((cols - bm.width) / 2);
  const offsetY = 1;
  const nameX = 456;
  const nameY = 106;
  const nCell = 23.4;
  const nSq = 19.2;

  const rng = seededRand(mode === 'dark' ? 42 : 43);
  let nameLitRects = '';
  let nameSeedRects = '';
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const rx = (nameX + c * nCell).toFixed(1);
      const ry = (nameY + r * nCell).toFixed(1);
      const br = r - offsetY;
      const bc = c - offsetX;
      const isLit = br >= 0 && br < bm.height && bc >= 0 && bc < bm.width && bm.rows[br][bc];
      const d = (0.15 + (c / cols) * 1.15 + r * 0.04).toFixed(2);
      if (isLit) {
        const fill = mode === 'dark' ? theme.squares[4] : theme.squares[4];
        nameLitRects += `<rect class="name-lit" x="${rx}" y="${ry}" width="${nSq}" height="${nSq}" rx="3.5" fill="${fill}" style="animation-delay:${d}s"/>`;
      } else {
        const lvl = rng() > 0.72 ? (rng() > 0.55 ? 2 : 1) : 0;
        if (lvl > 0) {
          nameSeedRects += `<rect class="name-bg" x="${rx}" y="${ry}" width="${nSq}" height="${nSq}" rx="3.5" fill="${theme.squares[lvl]}" style="animation-delay:${(rng() * 0.4).toFixed(2)}s"/>`;
        }
      }
    }
  }

  let portraitRects = '';
  for (const p of portraitCells) {
    const shade = mode === 'dark' ? theme.portrait[p.darkIdx] : theme.portrait[p.lightIdx];
    const px = (gridOriginX + p.x * cell).toFixed(1);
    const py = (gridOriginY + p.y * cell).toFixed(1);
    const delay = ((p.x * 0.025) + (p.y * 0.015)).toFixed(2);
    portraitRects += `<rect class="sq-pop" x="${px}" y="${py}" width="${sq}" height="${sq}" rx="1.6" fill="${shade}" style="animation-delay:${delay}s"/>`;
  }

  const labelText = `HEADER // @${config.username.toUpperCase()}`;
  const textSample = `${labelText}${config.role}${config.location}${config.shortName}PORTFOLIO`;
  const fontCss = await buildEmbeddedFontCss(textSample);

  const extraCss = `
    .name-lit {
      transform-box: fill-box;
      transform-origin: center;
      animation: nameLit 12s cubic-bezier(0.22, 1, 0.36, 1) infinite both;
    }
    @keyframes nameLit {
      0%   { opacity: 0.14; transform: scale(0.72); }
      7%   { opacity: 0.25; transform: scale(0.85); }
      14%  { opacity: 1;    transform: scale(1.06); }
      18%  { opacity: 1;    transform: scale(1); }
      84%  { opacity: 1;    transform: scale(1); }
      92%  { opacity: 0.16; transform: scale(0.75); }
      100% { opacity: 0.14; transform: scale(0.72); }
    }
    .name-bg {
      animation: bgDim 12s ease-in-out infinite both;
    }
    @keyframes bgDim {
      0%   { opacity: 0.78; }
      12%  { opacity: 0.34; }
      84%  { opacity: 0.34; }
      93%  { opacity: 0.78; }
      100% { opacity: 0.78; }
    }
    .shimmer-overlay {
      animation: sweep 12s linear infinite;
    }
    @keyframes sweep {
      0%   { transform: translateX(-260px); opacity: 0; }
      18%  { transform: translateX(-260px); opacity: 0; }
      22%  { opacity: 0.42; }
      38%  { transform: translateX(${(cols * nCell + 180).toFixed(0)}px); opacity: 0.42; }
      42%  { opacity: 0; }
      100% { transform: translateX(${(cols * nCell + 180).toFixed(0)}px); opacity: 0; }
    }
  `;

  const gridW = (cols * nCell).toFixed(1);
  const gridH = (rows * nCell).toFixed(1);
  const patId = `hdrEmpty-${mode}`;
  const namePatId = `nameEmpty-${mode}`;
  const clipId = `nameClip-${mode}`;
  const shimmerId = `shimmerGrad-${mode}`;

  const body = `
    <defs>
      <pattern id="${patId}" width="${cell}" height="${cell}" patternUnits="userSpaceOnUse" x="${gridOriginX}" y="${gridOriginY}">
        <rect width="${sq}" height="${sq}" rx="1.6" fill="${theme.portraitEmpty}" opacity="0.65"/>
      </pattern>
      <pattern id="${namePatId}" width="${nCell}" height="${nCell}" patternUnits="userSpaceOnUse" x="${nameX}" y="${nameY}">
        <rect width="${nSq}" height="${nSq}" rx="3.5" fill="${theme.squares[0]}" opacity="0.88"/>
      </pattern>
      <clipPath id="${clipId}">
        <rect x="${nameX}" y="${nameY}" width="${gridW}" height="${gridH}" rx="6"/>
      </clipPath>
      <linearGradient id="${shimmerId}" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stop-color="${theme.shimmer}" stop-opacity="0"/>
        <stop offset="50%" stop-color="${theme.shimmer}" stop-opacity="0.55"/>
        <stop offset="100%" stop-color="${theme.shimmer}" stop-opacity="0"/>
      </linearGradient>
    </defs>

    <!-- Portrait 40x40 background frame -->
    <rect x="${gridOriginX - 10}" y="${gridOriginY - 10}" width="${(40 * cell + 18).toFixed(1)}" height="${(40 * cell + 18).toFixed(1)}" rx="14" fill="${theme.surface}" stroke="${theme.border}" stroke-width="1"/>
    <rect x="${gridOriginX}" y="${gridOriginY}" width="${(40 * cell).toFixed(1)}" height="${(40 * cell).toFixed(1)}" fill="url(#${patId})"/>
    ${portraitRects}

    <!-- Eyebrow label -->
    <g transform="translate(456 54)">
      <rect x="0" y="3" width="10" height="10" rx="2.5" fill="${theme.accent}"/>
      <text x="19" y="12.5" font-size="13" font-weight="700" letter-spacing="1.4" fill="${theme.secondary}">${escapeXml(labelText)}</text>
    </g>

    <!-- Subtle divider -->
    <line x1="456" y1="88" x2="1230" y2="88" stroke="${theme.border}" stroke-width="1"/>

    <!-- 5x7 Pixel Name Matrix -->
    <rect x="${nameX}" y="${nameY}" width="${gridW}" height="${gridH}" fill="url(#${namePatId})"/>
    ${nameSeedRects}
    ${nameLitRects}
    <g clip-path="url(#${clipId})">
      <rect class="shimmer-overlay" x="${nameX - 180}" y="${nameY}" width="160" height="${gridH}" fill="url(#${shimmerId})"/>
    </g>

    <!-- Role & Location -->
    <text class="fade-hold" x="456" y="342" font-size="17" font-weight="700" fill="${theme.text}" style="animation-delay:0.5s">${escapeXml(config.role)}</text>
    <g transform="translate(456 366)">
      <g class="fade-hold" style="animation-delay:0.65s">
        <circle cx="7" cy="11" r="5.5" fill="none" stroke="${theme.accent}" stroke-width="1.8"/>
        <circle cx="7" cy="11" r="1.9" fill="${theme.accent}"/>
        <text x="22" y="15.5" font-size="14" fill="${theme.secondary}">${escapeXml(config.location)}</text>
      </g>
    </g>
  `;

  return cardShell({
    width,
    height,
    theme,
    title: `${config.shortName} - ${config.role}`,
    fontCss,
    extraCss,
    body
  });
}

async function renderAbout(config, theme) {
  const width = 1280;
  const height = 290;
  const commits = config.about || [];
  const startY = 104;
  const rowGap = 44;
  const branchX = 62;
  const lineEndY = startY + (commits.length - 1) * rowGap;
  const lineLen = lineEndY - startY;

  let rows = '';
  let textSample = 'ABOUT git log --graph --oneline HEAD -> main';
  commits.forEach((c, idx) => {
    const hash = shortHash(`${c.date}:${c.message}`);
    const y = startY + idx * rowGap;
    const delay = (0.12 + idx * 0.22).toFixed(2);
    const refBadge = c.ref
      ? `<g transform="translate(158 ${y - 16})"><rect width="122" height="22" rx="6" fill="${theme.pillBg}" stroke="${theme.accent}" stroke-width="1"/><text x="10" y="15" font-size="11.5" font-weight="700" fill="${theme.accent}">(${escapeXml(c.ref)})</text></g>`
      : '';
    const msgX = c.ref ? 292 : 158;
    rows += `
      <g class="fade-hold" style="animation-delay:${delay}s">
        <circle cx="${branchX}" cy="${y - 4}" r="6.5" fill="${idx === 0 ? theme.squares[4] : theme.squares[3]}" stroke="${theme.card}" stroke-width="2.5"/>
        <text x="86" y="${y}" font-size="14" font-weight="700" fill="${theme.accent}">${hash}</text>
        ${refBadge}
        <text x="${msgX}" y="${y}" font-size="14.5" fill="${theme.text}">${escapeXml(c.message)}</text>
        <text x="1232" y="${y}" text-anchor="end" font-size="13" fill="${theme.secondary}">${escapeXml(c.date)}</text>
      </g>`;
    textSample += `${hash}${c.ref || ''}${c.message}${c.date}`;
  });

  const fontCss = await buildEmbeddedFontCss(textSample);
  const extraCss = `
    .branch-line {
      stroke-dasharray: ${lineLen};
      stroke-dashoffset: 0;
      animation: drawLine 12s ease-out infinite both;
    }
    @keyframes drawLine {
      0%   { stroke-dashoffset: ${lineLen}; }
      14%  { stroke-dashoffset: 0; }
      84%  { stroke-dashoffset: 0; }
      92%  { stroke-dashoffset: ${lineLen}; }
      100% { stroke-dashoffset: ${lineLen}; }
    }
  `;

  const body = `
    <text x="48" y="48" font-size="13" font-weight="700" letter-spacing="1.4" fill="${theme.secondary}">$ git log --graph --oneline</text>
    <text x="1232" y="48" text-anchor="end" font-size="12.5" fill="${theme.secondary}">branch: main</text>
    <line x1="48" y1="66" x2="1232" y2="66" stroke="${theme.border}" stroke-width="1"/>
    <path class="branch-line" d="M ${branchX} ${startY - 4} L ${branchX} ${lineEndY - 4}" stroke="${theme.squares[2]}" stroke-width="3" stroke-linecap="round"/>
    ${rows}
  `;

  return cardShell({
    width,
    height,
    theme,
    title: 'About — git log graph',
    fontCss,
    extraCss,
    body
  });
}

async function renderStack(config, theme) {
  const width = 1280;
  const height = 330;
  const items = (config.stack || []).slice(0, 16);
  const cols = 8;
  const tileW = 136;
  const tileH = 104;
  const gapX = 14;
  const gapY = 16;
  const startX = 48;
  const startY = 88;

  let tiles = '';
  let textSample = 'STACK // TOOLS & FRAMEWORKS 16 ITEMS';
  items.forEach((item, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = startX + col * (tileW + gapX);
    const y = startY + row * (tileH + gapY);
    const delay = (0.08 + (col * 0.08) + (row * 0.14)).toFixed(2);
    const iconSvg = renderIconSvg(item.icon, {
      x: 52,
      y: 22,
      size: 32,
      color: theme.text
    });
    textSample += item.name;
    tiles += `
      <g transform="translate(${x} ${y})">
        <g class="sq-pop" style="animation-delay:${delay}s">
          <rect width="${tileW}" height="${tileH}" rx="12" fill="${theme.surface}" stroke="${theme.border}" stroke-width="1.2"/>
          <rect x="8" y="8" width="8" height="8" rx="2" fill="${theme.squares[(idx % 4) + 1]}" opacity="0.8"/>
          ${iconSvg}
          <text x="${tileW / 2}" y="82" text-anchor="middle" font-size="12.5" font-weight="700" fill="${theme.text}">${escapeXml(item.name)}</text>
        </g>
      </g>`;
  });

  const fontCss = await buildEmbeddedFontCss(textSample);
  const body = `
    <text x="48" y="48" font-size="13" font-weight="700" letter-spacing="1.4" fill="${theme.secondary}">STACK // TOOLS &amp; FRAMEWORKS</text>
    <text x="1232" y="48" text-anchor="end" font-size="12.5" fill="${theme.secondary}">${items.length} tools</text>
    <line x1="48" y1="66" x2="1232" y2="66" stroke="${theme.border}" stroke-width="1"/>
    ${tiles}
  `;

  return cardShell({
    width,
    height,
    theme,
    title: 'Tech Stack',
    fontCss,
    body
  });
}

async function renderStats(data, theme) {
  const width = 630;
  const height = 340;
  const metrics = [
    { label: 'Commits', value: data.stats.commits },
    { label: 'PRs', value: data.stats.prs },
    { label: 'Issues', value: data.stats.issues },
    { label: 'Stars', value: data.stats.stars },
    { label: 'Repos', value: data.stats.repos }
  ];

  const maxLog = Math.max(...metrics.map((m) => Math.log10(Math.max(0, m.value) + 1)), 1);
  const maxBlocks = 10;
  const blockW = 68;
  const blockH = 14;
  const gapY = 4;
  const baseY = 276;
  const startX = 62;
  const colStep = 108;

  let towers = '';
  let textSample = 'STATS PUBLIC GITHUB ACTIVITY Sample data';
  metrics.forEach((m, col) => {
    const blocks = m.value <= 0 ? 1 : Math.max(2, Math.round((Math.log10(m.value + 1) / maxLog) * maxBlocks));
    const cx = startX + col * colStep;
    textSample += `${m.label}${formatNumber(m.value)}`;

    for (let b = 0; b < blocks; b++) {
      const by = baseY - (b + 1) * (blockH + gapY);
      const lvl = Math.min(4, 1 + Math.floor((b / maxBlocks) * 4));
      const delay = (0.1 + col * 0.14 + b * 0.045).toFixed(2);
      towers += `<rect class="block-drop" x="${cx}" y="${by}" width="${blockW}" height="${blockH}" rx="3.5" fill="${theme.squares[lvl]}" style="animation-delay:${delay}s"/>`;
    }
    const topY = baseY - blocks * (blockH + gapY) - 10;
    towers += `
      <text class="fade-hold" x="${cx + blockW / 2}" y="${topY}" text-anchor="middle" font-size="16" font-weight="700" fill="${theme.text}" style="animation-delay:${(0.35 + col * 0.14).toFixed(2)}s">${formatNumber(m.value)}</text>
      <text x="${cx + blockW / 2}" y="304" text-anchor="middle" font-size="12.5" fill="${theme.secondary}">${escapeXml(m.label)}</text>`;
  });

  const fontCss = await buildEmbeddedFontCss(textSample);
  const extraCss = `
    .block-drop {
      animation: blockDrop 12s cubic-bezier(0.22, 1, 0.36, 1) infinite both;
    }
    @keyframes blockDrop {
      0%   { opacity: 0; transform: translateY(-28px); }
      7%   { opacity: 1; transform: translateY(2px); }
      10%  { opacity: 1; transform: translateY(0); }
      84%  { opacity: 1; transform: translateY(0); }
      92%  { opacity: 0; transform: translateY(12px); }
      100% { opacity: 0; transform: translateY(-28px); }
    }
  `;

  const body = `
    <text x="34" y="44" font-size="13" font-weight="700" letter-spacing="1.4" fill="${theme.secondary}">STATS // PUBLIC GITHUB</text>
    ${data.isSample ? sampleBadge(theme, 492, 26) : ''}
    <line x1="34" y1="64" x2="596" y2="64" stroke="${theme.border}" stroke-width="1"/>
    <line x1="42" y1="${baseY}" x2="588" y2="${baseY}" stroke="${theme.border}" stroke-width="1.2"/>
    ${towers}
  `;

  return cardShell({
    width,
    height,
    theme,
    title: 'GitHub Stats',
    fontCss,
    extraCss,
    body
  });
}

async function renderLanguages(data, theme) {
  const width = 630;
  const height = 340;
  const langs = data.languages?.length
    ? data.languages
    : [{ name: 'No data', percent: 100 }];

  // Expand languages into 100 cells
  const cells = [];
  langs.forEach((lang, idx) => {
    const color = theme.langPalette[idx % theme.langPalette.length];
    for (let k = 0; k < lang.percent && cells.length < 100; k++) {
      cells.push({ name: lang.name, color });
    }
  });
  while (cells.length < 100) {
    cells.push({ name: 'Other', color: theme.squares[0] });
  }

  const originX = 44;
  const originY = 86;
  const step = 21.5;
  const sq = 17.5;
  let grid = '';
  for (let i = 0; i < 100; i++) {
    const r = Math.floor(i / 10);
    const c = i % 10;
    const x = (originX + c * step).toFixed(1);
    const y = (originY + r * step).toFixed(1);
    const delay = (0.06 + i * 0.012).toFixed(3);
    grid += `<rect class="sq-pop" x="${x}" y="${y}" width="${sq}" height="${sq}" rx="3.5" fill="${cells[i].color}" style="animation-delay:${delay}s"/>`;
  }

  let legend = '';
  let textSample = 'LANGUAGES 10x10 = 100% Sample data';
  langs.forEach((lang, idx) => {
    const color = theme.langPalette[idx % theme.langPalette.length];
    const ly = 114 + idx * 34;
    textSample += `${lang.name}${lang.percent}%`;
    legend += `
      <g transform="translate(298 ${ly})">
        <g class="fade-hold" style="animation-delay:${(0.18 + idx * 0.1).toFixed(2)}s">
          <rect x="0" y="-12" width="14" height="14" rx="3.5" fill="${color}"/>
          <text x="24" y="0" font-size="14.5" font-weight="700" fill="${theme.text}">${escapeXml(lang.name)}</text>
          <text x="286" y="0" text-anchor="end" font-size="14" fill="${theme.secondary}">${lang.percent}%</text>
        </g>
      </g>`;
  });

  const fontCss = await buildEmbeddedFontCss(textSample);
  const body = `
    <text x="34" y="44" font-size="13" font-weight="700" letter-spacing="1.4" fill="${theme.secondary}">LANGUAGES // 10×10 GRID</text>
    ${data.isSample ? sampleBadge(theme, 492, 26) : ''}
    <line x1="34" y1="64" x2="596" y2="64" stroke="${theme.border}" stroke-width="1"/>
    ${grid}
    ${legend}
    <text x="44" y="322" font-size="11.5" fill="${theme.secondary}">Each square = 1% of public repos</text>
  `;

  return cardShell({
    width,
    height,
    theme,
    title: 'Languages breakdown',
    fontCss,
    body
  });
}

async function renderStreak(data, theme, mode) {
  const width = 1280;
  const height = 280;
  const weeks = data.calendar?.weeks || [];
  const longestSet = new Set(data.longestStreak?.dates || []);
  const longestList = data.longestStreak?.dates || [];
  const maxCount = Math.max(
    1,
    ...weeks.flatMap((w) => (w.contributionDays || []).map((d) => d.contributionCount || 0))
  );

  const originX = 48;
  const originY = 104;
  const cell = 15.2;
  const sq = 12.2;
  const visibleWeeks = weeks.slice(-53);

  let activeRects = '';
  let highlightRects = '';
  for (let w = 0; w < visibleWeeks.length; w++) {
    const days = visibleWeeks[w].contributionDays || [];
    for (let d = 0; d < days.length; d++) {
      const day = days[d];
      const count = day.contributionCount || 0;
      if (count <= 0) continue;
      const lvl = Math.min(4, Math.max(1, Math.ceil((count / maxCount) * 4)));
      const x = (originX + w * cell).toFixed(1);
      const y = (originY + d * cell).toFixed(1);
      const delay = (0.04 + w * 0.018 + d * 0.01).toFixed(3);
      activeRects += `<rect class="sq-pop" x="${x}" y="${y}" width="${sq}" height="${sq}" rx="2.6" fill="${theme.squares[lvl]}" style="animation-delay:${delay}s"/>`;

      if (longestSet.has(day.date)) {
        const sIdx = longestList.indexOf(day.date);
        const sDelay = (1.3 + sIdx * 0.06).toFixed(2);
        highlightRects += `<rect class="streak-hi" x="${x}" y="${y}" width="${sq}" height="${sq}" rx="2.6" fill="none" stroke="${theme.accent}" stroke-width="2" style="animation-delay:${sDelay}s"/>`;
      }
    }
  }

  const totalText = formatNumber(data.calendar?.totalContributions || 0);
  const curDays = `${data.currentStreak?.days || 0} days`;
  const curRange = data.currentStreak?.days
    ? `${formatDateShort(data.currentStreak.startDate)} – ${formatDateShort(data.currentStreak.endDate)}`
    : 'No active streak';
  const longDays = `${data.longestStreak?.days || 0} days`;
  const longRange = data.longestStreak?.days
    ? `${formatDateShort(data.longestStreak.startDate)} – ${formatDateShort(data.longestStreak.endDate)}`
    : 'No streak recorded';

  const textSample = `CONTRIBUTIONS & STREAK Total ${totalText} Current ${curDays} ${curRange} Longest ${longDays} ${longRange} Less More Sample data`;
  const fontCss = await buildEmbeddedFontCss(textSample);

  const extraCss = `
    .streak-hi {
      animation: streakHi 12s ease-in-out infinite both;
    }
    @keyframes streakHi {
      0%, 10% { opacity: 0; }
      16%, 78% { opacity: 1; }
      90%, 100% { opacity: 0; }
    }
  `;

  const patId = `streakEmpty-${mode}`;
  const gridW = (Math.max(visibleWeeks.length, 53) * cell).toFixed(1);
  const gridH = (7 * cell).toFixed(1);

  const body = `
    <defs>
      <pattern id="${patId}" width="${cell}" height="${cell}" patternUnits="userSpaceOnUse" x="${originX}" y="${originY}">
        <rect width="${sq}" height="${sq}" rx="2.6" fill="${theme.squares[0]}" opacity="0.9"/>
      </pattern>
    </defs>

    <text x="48" y="46" font-size="13" font-weight="700" letter-spacing="1.4" fill="${theme.secondary}">CONTRIBUTION GRAPH &amp; STREAK</text>
    ${data.isSample ? sampleBadge(theme, 1128, 28) : ''}
    <line x1="48" y1="66" x2="1232" y2="66" stroke="${theme.border}" stroke-width="1"/>

    <rect x="${originX}" y="${originY}" width="${gridW}" height="${gridH}" fill="url(#${patId})"/>
    ${activeRects}
    ${highlightRects}

    <!-- Legend -->
    <g transform="translate(48 236)">
      <text x="0" y="10" font-size="11.5" fill="${theme.secondary}">Less</text>
      ${theme.squares.map((c, i) => `<rect x="${38 + i * 16}" y="0" width="12" height="12" rx="2.4" fill="${c}"/>`).join('')}
      <text x="124" y="10" font-size="11.5" fill="${theme.secondary}">More</text>
      <rect x="180" y="0" width="12" height="12" rx="2.4" fill="none" stroke="${theme.accent}" stroke-width="2"/>
      <text x="199" y="10" font-size="11.5" fill="${theme.secondary}">Longest streak</text>
    </g>

    <!-- Divider -->
    <line x1="884" y1="90" x2="884" y2="250" stroke="${theme.border}" stroke-width="1"/>

    <!-- Metrics column (stacked vertically so date ranges never collide) -->
    <g transform="translate(916 98)">
      <text x="0" y="0" font-size="11.5" font-weight="700" fill="${theme.secondary}">TOTAL (PAST YEAR)</text>
      <text x="0" y="26" font-size="23" font-weight="700" fill="${theme.text}">${escapeXml(totalText)}</text>

      <text x="0" y="60" font-size="11.5" font-weight="700" fill="${theme.secondary}">CURRENT STREAK</text>
      <text x="0" y="83" font-size="18" font-weight="700" fill="${theme.accent}">${escapeXml(curDays)}</text>
      <text x="0" y="100" font-size="11.5" fill="${theme.secondary}">${escapeXml(curRange)}</text>

      <text x="0" y="124" font-size="11.5" font-weight="700" fill="${theme.secondary}">LONGEST STREAK</text>
      <text x="0" y="147" font-size="18" font-weight="700" fill="${theme.accent}">${escapeXml(longDays)}</text>
      <text x="0" y="164" font-size="11.5" fill="${theme.secondary}">${escapeXml(longRange)}</text>
    </g>
  `;

  return cardShell({
    width,
    height,
    theme,
    title: 'Contribution Streak',
    fontCss,
    extraCss,
    body
  });
}

async function renderProjectsHeading(config, theme) {
  const width = 1280;
  const height = 72;
  const count = (config.projects || []).length;
  const textSample = `SELECTED PROJECTS ${count} repositories`;
  const fontCss = await buildEmbeddedFontCss(textSample);

  const squares = [0, 1, 2, 3]
    .map((i) => `<rect class="sq-pop" x="${48 + i * 16}" y="30" width="12" height="12" rx="2.5" fill="${theme.squares[i + 1]}" style="animation-delay:${(i * 0.08).toFixed(2)}s"/>`)
    .join('');

  const body = `
    ${squares}
    <text x="124" y="41" font-size="15" font-weight="700" letter-spacing="1.6" fill="${theme.text}">SELECTED PROJECTS</text>
    <text x="1232" y="41" text-anchor="end" font-size="13" fill="${theme.secondary}">${count} repositories · click any card to open</text>
  `;

  return cardShell({
    width,
    height,
    theme,
    title: 'Selected Projects Heading',
    fontCss,
    body
  });
}

async function renderProjectCard(proj, idx, theme) {
  const width = 630;
  const height = 220;
  const descLines = wrapText(proj.description, 52, 2);
  const tags = proj.tags || [];
  let textSample = `${proj.name}${proj.description}${proj.language}${tags.join('')}->`;
  const fontCss = await buildEmbeddedFontCss(textSample);

  let tagSvg = '';
  let tx = 34;
  tags.forEach((tag, tIdx) => {
    const tw = Math.max(54, tag.length * 8.4 + 22);
    tagSvg += `
      <g transform="translate(${tx} 166)">
        <rect width="${tw.toFixed(0)}" height="26" rx="8" fill="${theme.pillBg}" stroke="${theme.pillBorder}" stroke-width="1"/>
        <text x="${(tw / 2).toFixed(1)}" y="17.5" text-anchor="middle" font-size="11.5" font-weight="700" fill="${theme.secondary}">${escapeXml(tag)}</text>
      </g>`;
    tx += tw + 10;
  });

  const accentSquares = [0, 1, 2]
    .map((k) => `<rect class="sq-pop" x="${548 + k * 16}" y="30" width="11" height="11" rx="2.5" fill="${theme.squares[Math.min(4, k + 2)]}" style="animation-delay:${(0.1 + idx * 0.1 + k * 0.08).toFixed(2)}s"/>`)
    .join('');

  const langDotColor = proj.language === 'Python' ? theme.squares[4] : theme.squares[3];

  const body = `
    <g class="fade-hold" style="animation-delay:${(0.08 + idx * 0.12).toFixed(2)}s">
      <text x="34" y="48" font-size="22" font-weight="700" fill="${theme.text}">${escapeXml(proj.name)}</text>
      ${accentSquares}
      <line x1="34" y1="68" x2="596" y2="68" stroke="${theme.border}" stroke-width="1"/>
      <text x="34" y="102" font-size="14.5" fill="${theme.secondary}">${escapeXml(descLines[0] || '')}</text>
      ${descLines[1] ? `<text x="34" y="126" font-size="14.5" fill="${theme.secondary}">${escapeXml(descLines[1])}</text>` : ''}
      ${tagSvg}
      <g transform="translate(596 184)">
        <text x="0" y="0" text-anchor="end" font-size="13" font-weight="700" fill="${theme.accent}">${escapeXml(proj.language)}</text>
        <circle cx="${-(proj.language.length * 8.2 + 12).toFixed(1)}" cy="-4.5" r="5" fill="${langDotColor}"/>
      </g>
    </g>
  `;

  return cardShell({
    width,
    height,
    theme,
    title: `${proj.name} — ${proj.description}`,
    fontCss,
    body
  });
}

async function renderLinkCard(link, idx, theme) {
  const width = 305;
  const height = 88;
  const textSample = `${link.label}${link.value}`;
  const fontCss = await buildEmbeddedFontCss(textSample);
  const iconSvg = renderIconSvg(link.icon, {
    x: 34,
    y: 30,
    size: 28,
    color: theme.accent
  });

  const body = `
    <g class="fade-hold" style="animation-delay:${(0.08 + idx * 0.1).toFixed(2)}s">
      <rect x="20" y="16" width="56" height="56" rx="12" fill="${theme.surface}" stroke="${theme.border}" stroke-width="1"/>
      ${iconSvg}
      <text x="92" y="40" font-size="17" font-weight="700" fill="${theme.text}">${escapeXml(link.label)}</text>
      <text x="92" y="61" font-size="12" fill="${theme.secondary}">${escapeXml(link.value)}</text>
      <rect class="sq-pop" x="275" y="16" width="10" height="10" rx="2.2" fill="${theme.squares[3]}" style="animation-delay:${(0.2 + idx * 0.08).toFixed(2)}s"/>
    </g>
  `;

  return cardShell({
    width,
    height,
    theme,
    title: `${link.label} (${link.value})`,
    fontCss,
    body
  });
}

async function renderFooter(config, theme) {
  const width = 1280;
  const height = 96;
  const cmd = '$ git push origin main';
  const done = 'Everything up-to-date';
  const fontCss = await buildEmbeddedFontCss(`${cmd}${done}`);

  const numSq = 38;
  const startX = 330;
  const step = 18;
  let bar = '';
  for (let i = 0; i < numSq; i++) {
    const lvl = i < 10 ? 2 : i < 24 ? 3 : 4;
    const delay = (0.1 + i * 0.032).toFixed(3);
    bar += `<rect class="sq-pop" x="${startX + i * step}" y="41" width="13" height="13" rx="2.8" fill="${theme.squares[lvl]}" style="animation-delay:${delay}s"/>`;
  }

  const body = `
    <text x="48" y="53" font-size="15.5" font-weight="700" fill="${theme.text}">${escapeXml(cmd)}</text>
    ${bar}
    <text class="fade-hold" x="1232" y="53" text-anchor="end" font-size="14.5" font-weight="700" fill="${theme.accent}" style="animation-delay:1.25s">${escapeXml(done)}</text>
  `;

  return cardShell({
    width,
    height,
    theme,
    title: 'Footer — git push origin main',
    fontCss,
    body
  });
}

function withGhHash(url, mode) {
  const frag = mode === 'dark' ? '#gh-dark-mode-only' : '#gh-light-mode-only';
  const raw = String(url || '');
  if (raw.startsWith('mailto:')) {
    return `${raw}${raw.includes('?') ? '&' : '?'}x=${frag}`;
  }
  const base = raw.split('#')[0];
  return `${base}${frag}`;
}

function themedImg(cardBase, alt, widthAttr) {
  const escapedAlt = escapeXml(alt);
  return `<img alt="${escapedAlt}" src="profile/cards/${cardBase}-dark.svg#gh-dark-mode-only" width="${widthAttr}"><img alt="${escapedAlt}" src="profile/cards/${cardBase}-light.svg#gh-light-mode-only" width="${widthAttr}">`;
}

function themedLink(url, cardBase, alt, widthAttr) {
  const escapedAlt = escapeXml(alt);
  const darkHref = escapeXml(withGhHash(url, 'dark'));
  const lightHref = escapeXml(withGhHash(url, 'light'));
  return `<a href="${darkHref}"><img alt="${escapedAlt}" src="profile/cards/${cardBase}-dark.svg#gh-dark-mode-only" width="${widthAttr}"></a><a href="${lightHref}"><img alt="${escapedAlt}" src="profile/cards/${cardBase}-light.svg#gh-light-mode-only" width="${widthAttr}"></a>`;
}

function generateReadme(config, data) {
  const p = config.projects || [];
  const l = config.links || [];
  const sampleNote = data.isSample
    ? `\n<!-- Note: GitHub metrics cards currently display labeled sample data until GITHUB_TOKEN runs in GitHub Actions. -->\n`
    : '';

  return `<p align="center">${themedImg('header', `${config.shortName} — ${config.role}`, '100%')}</p>

<p align="center">${themedImg('about', `About ${config.username} as a git log graph`, '100%')}</p>

<p align="center">${themedImg('stack', `Tech stack of ${config.username}`, '100%')}</p>

<p align="center">${themedImg('stats', `Public GitHub statistics for ${config.username}`, '48.5%')}&nbsp;${themedImg('languages', `Language breakdown of public repositories for ${config.username}`, '48.5%')}</p>

<p align="center">${themedImg('streak', `Contribution graph and streak for ${config.username}`, '100%')}</p>

<p align="center">${themedImg('projects-heading', 'Selected projects heading', '100%')}</p>

<p align="center">${themedLink(p[0].url, 'project-1', `${p[0].name}: ${p[0].description}`, '48.5%')}&nbsp;${themedLink(p[1].url, 'project-2', `${p[1].name}: ${p[1].description}`, '48.5%')}</p>

<p align="center">${themedLink(p[2].url, 'project-3', `${p[2].name}: ${p[2].description}`, '48.5%')}&nbsp;${themedLink(p[3].url, 'project-4', `${p[3].name}: ${p[3].description}`, '48.5%')}</p>

<p align="center">${themedLink(l[0].url, 'link-1', `${l[0].label}: ${l[0].value}`, '23.5%')}&nbsp;${themedLink(l[1].url, 'link-2', `${l[1].label}: ${l[1].value}`, '23.5%')}&nbsp;${themedLink(l[2].url, 'link-3', `${l[2].label}: ${l[2].value}`, '23.5%')}&nbsp;${themedLink(l[3].url, 'link-4', `${l[3].label}: ${l[3].value}`, '23.5%')}</p>

<p align="center">${themedImg('footer', 'git push origin main — Everything up-to-date', '100%')}</p>${sampleNote}
`;
}

async function main() {
  const config = JSON.parse(await readFile(CONFIG_PATH, 'utf8'));
  let data;
  if (existsSync(DATA_PATH)) {
    data = JSON.parse(await readFile(DATA_PATH, 'utf8'));
    console.log(`Using fetched GitHub data from ${DATA_PATH}`);
  } else {
    data = buildSampleData(config.username);
    console.log('No profile/data/github.json found; rendering with explicitly labeled "Sample data".');
  }

  const avatarPath = path.resolve(ROOT, config.avatar);
  const portraitCells = await loadPortraitGrid(avatarPath);
  await mkdir(CARDS_DIR, { recursive: true });

  const written = [];
  for (const mode of ['light', 'dark']) {
    const theme = config.colors[mode];
    const outputs = [
      ['header', await renderHeader(config, theme, mode, portraitCells)],
      ['about', await renderAbout(config, theme)],
      ['stack', await renderStack(config, theme)],
      ['stats', await renderStats(data, theme)],
      ['languages', await renderLanguages(data, theme)],
      ['streak', await renderStreak(data, theme, mode)],
      ['projects-heading', await renderProjectsHeading(config, theme)],
      ['footer', await renderFooter(config, theme)]
    ];

    for (let i = 0; i < (config.projects || []).length; i++) {
      outputs.push([`project-${i + 1}`, await renderProjectCard(config.projects[i], i, theme)]);
    }
    for (let i = 0; i < (config.links || []).length; i++) {
      outputs.push([`link-${i + 1}`, await renderLinkCard(config.links[i], i, theme)]);
    }

    for (const [name, svg] of outputs) {
      const filePath = path.join(CARDS_DIR, `${name}-${mode}.svg`);
      await writeFile(filePath, svg, 'utf8');
      written.push(filePath);
    }
  }

  const readme = generateReadme(config, data);
  await writeFile(README_PATH, readme, 'utf8');
  console.log(`Rendered ${written.length} SVG cards into ${CARDS_DIR} and updated ${README_PATH}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
