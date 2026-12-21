import { readFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CARDS_DIR = path.join(__dirname, 'cards');
const README_PATH = path.join(ROOT, 'README.md');
const CONFIG_PATH = path.join(__dirname, 'config.json');

const MAX_BYTES = 500 * 1024; // well under GitHub Camo's 5 MB limit

function checkXmlWellFormed(svg, name) {
  const issues = [];
  if (!svg.trim().startsWith('<svg ')) {
    issues.push(`${name}: missing <svg ...> root element`);
  }
  if (!svg.trim().endsWith('</svg>')) {
    issues.push(`${name}: missing closing </svg>`);
  }
  if (!/viewBox="\d+\s+\d+\s+\d+\s+\d+"/.test(svg)) {
    issues.push(`${name}: missing valid viewBox`);
  }

  // Strip comments and CSS style body for raw "&" and tag-balance checks
  const noComments = svg.replace(/<!--[\s\S]*?-->/g, '');
  const badAmp = noComments.match(/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-fA-F]+;)/g);
  if (badAmp) {
    issues.push(`${name}: contains ${badAmp.length} unescaped "&"`);
  }

  const stripped = noComments.replace(/<style>[\s\S]*?<\/style>/g, '<style></style>');

  const stack = [];
  const tagRe = /<\/?([a-zA-Z][a-zA-Z0-9:-]*)(?:\s[^>]*?)?(\/?)>/g;
  let m;
  while ((m = tagRe.exec(stripped)) !== null) {
    const full = m[0];
    const tag = m[1];
    const selfClose = m[2] === '/';
    if (full.startsWith('</')) {
      const top = stack.pop();
      if (top !== tag) {
        issues.push(`${name}: mismatched tag </${tag}> (expected </${top || 'none'}>)`);
        break;
      }
    } else if (!selfClose) {
      stack.push(tag);
    }
  }
  if (stack.length > 0) {
    issues.push(`${name}: unclosed tags: ${stack.join(', ')}`);
  }
  return issues;
}

async function main() {
  const config = JSON.parse(await readFile(CONFIG_PATH, 'utf8'));
  const bases = [
    'header',
    'about',
    'stack',
    'stats',
    'languages',
    'streak',
    'projects-heading',
    ...config.projects.map((_, i) => `project-${i + 1}`),
    ...config.links.map((_, i) => `link-${i + 1}`),
    'footer'
  ];

  const readme = await readFile(README_PATH, 'utf8');
  const errors = [];
  const sizes = [];

  for (const base of bases) {
    // Check README references both GitHub theme fragments (#gh-dark-mode-only / #gh-light-mode-only) + non-empty alt
    const darkRef = `profile/cards/${base}-dark.svg#gh-dark-mode-only`;
    const lightRef = `profile/cards/${base}-light.svg#gh-light-mode-only`;
    const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (!new RegExp(`<img\\s+alt="[^"]+"\\s+src="${esc(darkRef)}"`).test(readme)) {
      errors.push(`README.md: missing dark themed <img> with non-empty alt for ${base}`);
    }
    if (!new RegExp(`<img\\s+alt="[^"]+"\\s+src="${esc(lightRef)}"`).test(readme)) {
      errors.push(`README.md: missing light themed <img> with non-empty alt for ${base}`);
    }
    const isLinked = base.startsWith('project-') || base.startsWith('link-');
    if (isLinked) {
      if (!new RegExp(`<a\\s+href="[^"]*#gh-dark-mode-only"><img\\s+alt="[^"]+"\\s+src="${esc(darkRef)}"`).test(readme)) {
        errors.push(`README.md: missing #gh-dark-mode-only on <a href> for ${base}`);
      }
      if (!new RegExp(`<a\\s+href="[^"]*#gh-light-mode-only"><img\\s+alt="[^"]+"\\s+src="${esc(lightRef)}"`).test(readme)) {
        errors.push(`README.md: missing #gh-light-mode-only on <a href> for ${base}`);
      }
    }

    for (const mode of ['light', 'dark']) {
      const fileName = `${base}-${mode}.svg`;
      const fullPath = path.join(CARDS_DIR, fileName);
      if (!existsSync(fullPath)) {
        errors.push(`${fileName}: file missing`);
        continue;
      }
      const info = await stat(fullPath);
      sizes.push({ fileName, bytes: info.size });
      if (info.size > MAX_BYTES) {
        errors.push(`${fileName}: exceeds ${MAX_BYTES} bytes (${info.size})`);
      }

      const svg = await readFile(fullPath, 'utf8');
      errors.push(...checkXmlWellFormed(svg, fileName));

      if (/<script\b/i.test(svg)) errors.push(`${fileName}: contains forbidden <script>`);
      if (/\son[a-z]+\s*=/i.test(svg)) errors.push(`${fileName}: contains forbidden inline event handler`);
      // Strip standard xmlns declaration before checking external URLs
      const withoutXmlns = svg.replace(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, '');
      if (/https?:\/\//i.test(withoutXmlns)) {
        errors.push(`${fileName}: contains forbidden external http(s) URL inside SVG`);
      }
      if (!svg.includes('data:font/woff2;base64,')) {
        errors.push(`${fileName}: missing embedded JetBrains Mono woff2 base64 font`);
      }
      if (!svg.includes('@media (prefers-reduced-motion: reduce)')) {
        errors.push(`${fileName}: missing prefers-reduced-motion rule`);
      }
      if (/@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?\*[\s\S]*?transform\s*:\s*none/i.test(svg)) {
        errors.push(`${fileName}: prefers-reduced-motion uses wildcard transform:none (breaks icon transforms)`);
      }
      // Ensure no SVG element has BOTH transform="..." and an animated CSS class on the same tag
      const tagMatches = svg.matchAll(/<[a-zA-Z][a-zA-Z0-9:-]*\s+[^>]*>/g);
      for (const m of tagMatches) {
        const tagStr = m[0];
        if (/\btransform\s*=/.test(tagStr) && /\bclass\s*=\s*"[^"]*\b(sq-pop|fade-hold|block-drop|name-lit)\b/.test(tagStr)) {
          errors.push(`${fileName}: element has both SVG transform= and animated class (CSS transform overrides translate): ${tagStr.slice(0, 120)}`);
        }
      }
    }
  }

  console.log(`Checked ${sizes.length} SVG cards (expected ${bases.length * 2}):`);
  const totalBytes = sizes.reduce((sum, s) => sum + s.bytes, 0);
  const largest = [...sizes].sort((a, b) => b.bytes - a.bytes).slice(0, 3);
  console.log(`  Total size: ${(totalBytes / 1024).toFixed(1)} KB`);
  console.log(`  Largest: ${largest.map((l) => `${l.fileName} (${(l.bytes / 1024).toFixed(1)} KB)`).join(', ')}`);

  if (errors.length > 0) {
    console.error('\nValidation FAILED:');
    for (const e of errors) console.error('  - ' + e);
    process.exit(1);
  }
  console.log('\nValidation PASSED: all SVGs and README.md meet GitHub Camo & accessibility rules.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
