import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import subsetFont from 'subset-font';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FONT_DIR = path.resolve(
  __dirname,
  '../../node_modules/@fontsource/jetbrains-mono/files'
);

let regularBufferPromise = null;
let boldBufferPromise = null;

function loadFonts() {
  if (!regularBufferPromise) {
    regularBufferPromise = readFile(
      path.join(FONT_DIR, 'jetbrains-mono-latin-400-normal.woff2')
    );
  }
  if (!boldBufferPromise) {
    boldBufferPromise = readFile(
      path.join(FONT_DIR, 'jetbrains-mono-latin-700-normal.woff2')
    );
  }
  return Promise.all([regularBufferPromise, boldBufferPromise]);
}

function uniqueChars(text) {
  const base = ' 0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz.-:/@_>+&()[]$%,';
  const set = new Set([...base, ...String(text || '')]);
  return [...set].join('');
}

export async function buildEmbeddedFontCss(textForCard) {
  const [regBuf, boldBuf] = await loadFonts();
  const subset = uniqueChars(textForCard);
  const [regSub, boldSub] = await Promise.all([
    subsetFont(regBuf, subset, { targetFormat: 'woff2' }),
    subsetFont(boldBuf, subset, { targetFormat: 'woff2' })
  ]);
  const regB64 = Buffer.from(regSub).toString('base64');
  const boldB64 = Buffer.from(boldSub).toString('base64');
  return [
    `@font-face { font-family: 'JetBrains Mono'; font-style: normal; font-weight: 400; font-display: block; src: url('data:font/woff2;base64,${regB64}') format('woff2'); }`,
    `@font-face { font-family: 'JetBrains Mono'; font-style: normal; font-weight: 700; font-display: block; src: url('data:font/woff2;base64,${boldB64}') format('woff2'); }`
  ].join('\n');
}
