// Renders every Elyusion brand asset (logos, profile pictures, banners, community images, stickers)
// from the SVG/HTML templates below with headless Chrome, so the site's web fonts are used exactly.
//
//   node brand/scripts/render.mjs            # everything
//   node brand/scripts/render.mjs sticker    # only assets whose path contains "sticker"
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, '..');
const PUBLIC = path.resolve(here, '..', '..', 'public');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const C = {
  ink: '#03060d',
  bg: '#050a16',
  deep: '#0a1326',
  primary: '#5b8cff',
  moon: '#9cc4ff',
  gilt: '#c9a96e',
  giltLight: '#e8d3a2',
  text: '#dbe3f4',
  soft: '#c3cde3',
  muted: '#8a98b8',
  faint: '#56637f',
  paper: '#eef2fb',
};

const FONTS =
  '<link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,400;0,500;0,600;0,700;1,400;1,500&family=Manrope:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=block" rel="stylesheet">';
const SERIF = "'Cormorant Garamond', Georgia, serif";
const SANS = "'Manrope', Helvetica, Arial, sans-serif";
const MONO = "'JetBrains Mono', ui-monospace, monospace";

const SHIELD = 'M32 6 52 14v16c0 13-8.5 22.5-20 28C20.5 52.5 12 43 12 30V14L32 6Z';
const E_MARK = 'M24 22h16M24 32h12M24 42h16M24 22v20';
const NUMERALS = ['Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ', 'Ⅵ', 'Ⅶ', 'Ⅷ', 'Ⅸ', 'Ⅹ', 'Ⅺ', 'Ⅻ'];

// ---- building blocks ---------------------------------------------------------------------------------

function rng(seed) {
  let s = seed % 2147483647 || 1;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

function stars(w, h, n, seed = 7, maxR = 1.3) {
  const r = rng(seed);
  let out = '';
  for (let i = 0; i < n; i++) {
    const x = (r() * w).toFixed(1);
    const y = (r() * h).toFixed(1);
    const rad = (0.3 + r() * maxR).toFixed(2);
    const o = (0.15 + r() * 0.65).toFixed(2);
    const col = r() > 0.88 ? C.giltLight : r() > 0.5 ? C.moon : '#ffffff';
    out += `<circle cx="${x}" cy="${y}" r="${rad}" fill="${col}" opacity="${o}"/>`;
  }
  return out;
}

const defs = (id = 'x') => `
  <linearGradient id="${id}-line" x1="0" y1="0" x2="400" y2="400" gradientUnits="userSpaceOnUse">
    <stop stop-color="${C.moon}" stop-opacity="0.95"/><stop offset="0.55" stop-color="${C.primary}" stop-opacity="0.7"/><stop offset="1" stop-color="${C.gilt}" stop-opacity="0.95"/>
  </linearGradient>
  <linearGradient id="${id}-gilt" x1="0" y1="0" x2="1" y2="1">
    <stop stop-color="${C.giltLight}"/><stop offset="0.5" stop-color="${C.gilt}"/><stop offset="1" stop-color="#8f7442"/>
  </linearGradient>
  <linearGradient id="${id}-moon" x1="0" y1="0" x2="0" y2="1">
    <stop stop-color="#ffffff"/><stop offset="1" stop-color="${C.moon}"/>
  </linearGradient>
  <radialGradient id="${id}-core" cx="0.5" cy="0.5" r="0.5">
    <stop stop-color="${C.primary}" stop-opacity="0.55"/><stop offset="1" stop-color="${C.primary}" stop-opacity="0"/>
  </radialGradient>
  <radialGradient id="${id}-disc" cx="0.5" cy="0.42" r="0.62">
    <stop stop-color="#14295a"/><stop offset="0.55" stop-color="#081430"/><stop offset="1" stop-color="${C.ink}"/>
  </radialGradient>
  <filter id="${id}-glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="6" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>`;

/** Shield + E mark centred at (cx, cy), `h` = shield height in px. */
function shield(cx, cy, h, id = 'x', { stroke = `url(#${id}-gilt)`, fill = 'rgba(5,10,22,0.9)', mark = `url(#${id}-moon)`, sw = 1.8, glow = true } = {}) {
  const s = h / 52;
  return `<g transform="translate(${cx - 32 * s} ${cy - 32 * s}) scale(${s})" ${glow ? `filter="url(#${id}-glow)"` : ''}>
    <path d="${SHIELD}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>
    <path d="${E_MARK}" stroke="${mark}" stroke-width="${sw * 1.45}" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
  </g>`;
}

/** The Elyusion seal in a 400x400 box. */
function seal(id = 'x', { disc = true, rim = true, ticks = true, numerals = true, hexagram = true, mark = true, simple = false, opacity = 1 } = {}) {
  let g = '';
  if (disc) g += `<circle cx="200" cy="200" r="200" fill="url(#${id}-disc)"/>`;
  if (rim) {
    g += `<circle cx="200" cy="200" r="194" fill="none" stroke="url(#${id}-gilt)" stroke-width="${simple ? 7 : 4}"/>`;
    g += `<circle cx="200" cy="200" r="184" fill="none" stroke="url(#${id}-gilt)" stroke-opacity="0.45" stroke-width="1"/>`;
  }
  if (ticks && !simple) {
    for (let i = 0; i < 72; i++) {
      const major = i % 6 === 0;
      g += `<line x1="200" y1="${major ? 20 : 24}" x2="200" y2="32" stroke="${major ? C.gilt : C.moon}" stroke-opacity="${major ? 0.9 : 0.45}" stroke-width="${major ? 1.8 : 0.9}" transform="rotate(${i * 5} 200 200)"/>`;
    }
  }
  if (numerals && !simple) {
    g += `<circle cx="200" cy="200" r="160" fill="none" stroke="url(#${id}-line)" stroke-opacity="0.55" stroke-width="0.9" stroke-dasharray="2 6"/>`;
    NUMERALS.forEach((n, i) => {
      g += `<text x="200" y="58" text-anchor="middle" font-family="${SERIF}" font-size="16" font-weight="600" fill="${C.moon}" fill-opacity="0.75" transform="rotate(${i * 30} 200 200)">${n}</text>`;
    });
    g += `<circle cx="200" cy="200" r="138" fill="none" stroke="url(#${id}-line)" stroke-opacity="0.5" stroke-width="0.8"/>`;
  }
  if (hexagram) {
    const w = simple ? 2.2 : 1.2;
    g += `<polygon points="200,82 302,259 98,259" fill="none" stroke="url(#${id}-line)" stroke-opacity="0.7" stroke-width="${w}"/>`;
    g += `<polygon points="200,318 98,141 302,141" fill="none" stroke="url(#${id}-line)" stroke-opacity="0.7" stroke-width="${w}"/>`;
    g += `<circle cx="200" cy="82" r="${simple ? 5 : 3.5}" fill="${C.gilt}"/><circle cx="200" cy="318" r="${simple ? 5 : 3.5}" fill="${C.moon}"/>`;
  }
  g += `<circle cx="200" cy="200" r="110" fill="url(#${id}-core)"/>`;
  g += `<circle cx="200" cy="200" r="102" fill="none" stroke="url(#${id}-line)" stroke-opacity="0.8" stroke-width="${simple ? 2 : 1.2}"/>`;
  if (mark) g += shield(200, 204, simple ? 150 : 132, id, { sw: simple ? 2.6 : 1.9 });
  return `<g opacity="${opacity}">${g}</g>`;
}

const sealSvg = (size, opts = {}, id = 'tk') =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 400 400"><defs>${defs(id)}</defs>${seal(id, opts)}</svg>`;

/** Full-bleed starry midnight background for a w x h canvas. */
function backdrop(w, h, id = 'bg', { glowX = 0.5, glowY = 0.45, seed = 3, starCount } = {}) {
  const n = starCount ?? Math.round((w * h) / 3800);
  return `
    <defs>
      <radialGradient id="${id}-glow" cx="${glowX}" cy="${glowY}" r="0.75">
        <stop stop-color="#16306b" stop-opacity="0.95"/><stop offset="0.45" stop-color="#0a1736" stop-opacity="0.9"/><stop offset="1" stop-color="${C.ink}"/>
      </radialGradient>
      <linearGradient id="${id}-aurora" x1="0" y1="0" x2="1" y2="0.3">
        <stop stop-color="${C.primary}" stop-opacity="0"/><stop offset="0.5" stop-color="${C.primary}" stop-opacity="0.16"/><stop offset="1" stop-color="${C.gilt}" stop-opacity="0"/>
      </linearGradient>
      <filter id="${id}-blur"><feGaussianBlur stdDeviation="${Math.max(w, h) / 30}"/></filter>
    </defs>
    <rect width="${w}" height="${h}" fill="${C.ink}"/>
    <rect width="${w}" height="${h}" fill="url(#${id}-glow)"/>
    <ellipse cx="${w * 0.55}" cy="${h * 0.3}" rx="${w * 0.55}" ry="${h * 0.16}" fill="url(#${id}-aurora)" filter="url(#${id}-blur)" transform="rotate(-8 ${w / 2} ${h / 2})"/>
    ${stars(w, h, n, seed)}`;
}

const page = (w, h, body, { transparent = false, css = '' } = {}) => `<!doctype html><html><head><meta charset="utf-8">${FONTS}
<style>
  html,body{margin:0;padding:0;width:${w}px;height:${h}px;overflow:hidden;background:${transparent ? 'transparent' : C.ink};-webkit-font-smoothing:antialiased}
  .wrap{position:relative;width:${w}px;height:${h}px}
  .abs{position:absolute}
  .serif{font-family:${SERIF}} .sans{font-family:${SANS}} .mono{font-family:${MONO}}
  ${css}
</style></head><body><div class="wrap">${body}</div></body></html>`;

const svgLayer = (w, h, inner) => `<svg class="abs" style="left:0;top:0" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg">${inner}</svg>`;

/** A seal placed at (cx, cy) with diameter d inside a larger SVG. */
const placeSeal = (cx, cy, d, opts = {}, id = 'ps') => `<defs>${defs(id)}</defs><g transform="translate(${cx - d / 2} ${cy - d / 2}) scale(${d / 400})">${seal(id, opts)}</g>`;

const hairline = (x1, y, x2, color = C.gilt, o = 0.6) => `<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="${color}" stroke-opacity="${o}" stroke-width="1"/>`;

// ---- assets ------------------------------------------------------------------------------------------

const assets = [];
const add = (file, w, h, html, opts = {}) => assets.push({ file, w, h, html, ...opts });

// Token logo: transparent outside the disc. Small sizes use the simplified seal so it stays legible.
for (const size of [1024, 512, 256]) add(`token/elyusion-token-${size}.png`, size, size, page(size, size, sealSvg(size), { transparent: true }));
for (const size of [128, 64, 32]) add(`token/elyusion-token-${size}.png`, size, size, page(size, size, sealSvg(size, { simple: true }), { transparent: true }));

// Profile pictures (square; important content stays inside the circle crop).
{
  const s = 1000;
  add(
    'pfp/elyusion-pfp-seal-1000.png',
    s,
    s,
    page(s, s, svgLayer(s, s, backdrop(s, s, 'pb', { glowY: 0.5, seed: 11 }) + placeSeal(500, 500, 760, {}, 'p1'))),
  );
  add(
    'pfp/elyusion-pfp-mark-1000.png',
    s,
    s,
    page(
      s,
      s,
      svgLayer(
        s,
        s,
        backdrop(s, s, 'pm', { glowY: 0.5, seed: 21 }) +
          `<defs>${defs('pm')}</defs>
           <circle cx="500" cy="500" r="330" fill="url(#pm-core)"/>
           <circle cx="500" cy="500" r="360" fill="none" stroke="url(#pm-gilt)" stroke-opacity="0.55" stroke-width="2"/>
           <circle cx="500" cy="500" r="372" fill="none" stroke="url(#pm-gilt)" stroke-opacity="0.25" stroke-width="1"/>
           ${shield(500, 515, 470, 'pm', { sw: 1.7 })}`,
      ),
    ),
  );
  add(
    'pfp/elyusion-pfp-monogram-1000.png',
    s,
    s,
    page(
      s,
      s,
      svgLayer(s, s, backdrop(s, s, 'pg', { glowY: 0.5, seed: 31 }) + `<defs>${defs('pg')}</defs><circle cx="500" cy="500" r="360" fill="none" stroke="url(#pg-gilt)" stroke-width="3"/><circle cx="500" cy="500" r="340" fill="none" stroke="url(#pg-gilt)" stroke-opacity="0.4" stroke-width="1"/>`) +
        `<div class="abs serif" style="left:0;top:0;width:${s}px;height:${s}px;display:flex;align-items:center;justify-content:center;font-size:540px;font-weight:500;line-height:1;padding-bottom:40px;box-sizing:border-box;background:linear-gradient(180deg,${C.giltLight},${C.gilt} 55%,#8f7442);-webkit-background-clip:text;color:transparent">E</div>`,
    ),
  );
}

// Wordmark block used on banners.
const wordmark = ({ size = 110, tagline = 'Move unseen. Hold in silence.', sub = 'ZERO-KNOWLEDGE PRIVACY · ELYSIUM', align = 'center', gap = 1 } = {}) => `
  <div style="text-align:${align}">
    <div class="mono" style="font-size:${size * 0.15}px;letter-spacing:0.42em;color:${C.gilt};margin-bottom:${size * 0.22}px">✦ &nbsp;AN ORDER OF PRIVATE VALUE</div>
    <div class="serif" style="font-size:${size}px;font-weight:500;letter-spacing:0.2em;color:${C.text};line-height:1;margin-right:-0.2em">ELYUSION</div>
    <div class="serif" style="font-size:${size * 0.42}px;font-style:italic;color:${C.moon};margin-top:${size * 0.2 * gap}px">${tagline}</div>
    ${sub ? `<div class="mono" style="font-size:${size * 0.13}px;letter-spacing:0.32em;color:${C.muted};margin-top:${size * 0.24 * gap}px">${sub}</div>` : ''}
  </div>`;

// X / Twitter header 1500x500. The profile picture covers the lower-left, so the text sits centre-right.
add(
  'banners/x-header-1500x500.png',
  1500,
  500,
  page(
    1500,
    500,
    svgLayer(1500, 500, backdrop(1500, 500, 'xh', { glowX: 0.62, glowY: 0.5, seed: 5 }) + placeSeal(1575, 250, 720, { mark: false }, 'xs1') + placeSeal(150, 120, 420, { mark: false, numerals: false }, 'xs2').replace('<g transform', '<g opacity="0.35" transform')) +
      `<div class="abs" style="left:430px;top:0;width:780px;height:500px;display:flex;align-items:center;justify-content:center">${wordmark({ size: 100 })}</div>`,
  ),
);

// DEX Screener / generic 3:1 header 1500x500, centred.
add(
  'banners/dexscreener-header-1500x500.png',
  1500,
  500,
  page(
    1500,
    500,
    svgLayer(1500, 500, backdrop(1500, 500, 'dh', { glowY: 0.5, seed: 9 }) + placeSeal(750, 250, 900, { mark: false }, 'ds').replace('<g transform', '<g opacity="0.28" transform')) +
      `<div class="abs" style="left:0;top:0;width:1500px;height:500px;display:flex;align-items:center;justify-content:center">${wordmark({ size: 112, sub: 'ELYUSION.APP &nbsp;·&nbsp; X.COM/ELYUSIONX &nbsp;·&nbsp; T.ME/ELYUSION' })}</div>`,
  ),
);

// Discord server banner 960x540.
add(
  'banners/discord-banner-960x540.png',
  960,
  540,
  page(
    960,
    540,
    svgLayer(960, 540, backdrop(960, 540, 'dc', { glowY: 0.45, seed: 13 }) + placeSeal(480, 230, 300, {}, 'dcs')) +
      `<div class="abs" style="left:0;top:395px;width:960px">${`<div class="serif" style="text-align:center;font-size:64px;font-weight:500;letter-spacing:0.22em;color:${C.text}">ELYUSION</div><div class="serif" style="text-align:center;font-size:26px;font-style:italic;color:${C.moon};margin-top:6px">Move unseen. Hold in silence.</div>`}</div>`,
  ),
);

// Link preview / Open Graph 1200x630 (also copied to public/og.png for the site).
const og = page(
  1200,
  630,
  svgLayer(1200, 630, backdrop(1200, 630, 'og', { glowX: 0.3, glowY: 0.5, seed: 17 }) + placeSeal(330, 315, 470, {}, 'ogs')) +
    `<div class="abs" style="left:600px;top:0;width:560px;height:630px;display:flex;flex-direction:column;justify-content:center">
       <div class="mono" style="font-size:15px;letter-spacing:0.4em;color:${C.gilt};margin-bottom:22px">✦ &nbsp;PRIVACY ON ELYSIUM</div>
       <div class="serif" style="font-size:96px;font-weight:500;letter-spacing:0.12em;color:${C.text};line-height:1">ELYUSION</div>
       <div class="serif" style="font-size:44px;font-style:italic;color:${C.moon};margin-top:18px;line-height:1.15">Move unseen.<br/>Hold in silence.</div>
       <div class="sans" style="font-size:20px;color:${C.muted};margin-top:26px;line-height:1.55">Shielded vault, private swaps, private transfers and stealth addresses, proven by zero knowledge.</div>
       <div class="mono" style="font-size:16px;letter-spacing:0.28em;color:${C.soft};margin-top:30px">ELYUSION.APP</div>
     </div>`,
);
add('banners/og-1200x630.png', 1200, 630, og, { alsoPublic: 'og.png' });

// ---- community images ----------------------------------------------------------------------------------
const card = (inner, extra = '') =>
  `<div style="background:linear-gradient(180deg,rgba(14,25,50,0.78),rgba(8,15,31,0.72));border:1px solid rgba(140,170,230,0.18);border-radius:28px;padding:44px 40px;box-shadow:0 30px 80px -40px rgba(0,0,0,0.8);${extra}">${inner}</div>`;

const footerLine = (w, y) =>
  `<div class="abs mono" style="left:0;top:${y}px;width:${w}px;text-align:center;font-size:18px;letter-spacing:0.34em;color:${C.muted}">ELYUSION.APP &nbsp;·&nbsp; X.COM/ELYUSIONX &nbsp;·&nbsp; T.ME/ELYUSION</div>`;

add(
  'community/announce-live-1600x900.png',
  1600,
  900,
  page(
    1600,
    900,
    svgLayer(1600, 900, backdrop(1600, 900, 'al', { glowY: 0.42, seed: 23 }) + placeSeal(800, 330, 980, { mark: false }, 'als').replace('<g transform', '<g opacity="0.3" transform') + placeSeal(800, 250, 250, {}, 'alm')) +
      `<div class="abs" style="left:0;top:410px;width:1600px;text-align:center">
         <div class="mono" style="font-size:22px;letter-spacing:0.5em;color:${C.gilt}">✦ &nbsp;NOW LIVE ON ELYSIUM</div>
         <div class="serif" style="font-size:132px;font-weight:500;color:${C.text};line-height:1.05;margin-top:22px">The order is open.</div>
         <div class="serif" style="font-size:44px;font-style:italic;color:${C.moon};margin-top:14px">Shield. Swap. Whisper. Vanish.</div>
       </div>${footerLine(1600, 820)}`,
  ),
);

const PASSAGE = [
  ['Ⅰ', 'Enter', 'Deposit into the vault. You receive an encrypted note only your keys can open.'],
  ['Ⅱ', 'Move unseen', 'Transfer or swap. The proof is forged in your browser; no secret ever leaves it.'],
  ['Ⅲ', 'Depart', 'Withdraw to a fresh address through a relayer. No line runs back to where you came in.'],
];
add(
  'community/how-it-works-1600x900.png',
  1600,
  900,
  page(
    1600,
    900,
    svgLayer(1600, 900, backdrop(1600, 900, 'hw', { glowY: 0.3, seed: 29 })) +
      `<div class="abs" style="left:0;top:90px;width:1600px;text-align:center">
         <div class="mono" style="font-size:20px;letter-spacing:0.5em;color:${C.gilt}">✦ &nbsp;THE PASSAGE</div>
         <div class="serif" style="font-size:96px;font-weight:500;color:${C.text};margin-top:14px">How Elyusion works</div>
       </div>
       <div class="abs" style="left:110px;top:350px;width:1380px;display:grid;grid-template-columns:repeat(3,1fr);gap:36px">
         ${PASSAGE.map(([n, t, b]) => card(`<div class="serif" style="font-size:72px;color:${C.gilt};line-height:1">${n}</div><div class="serif" style="font-size:50px;font-weight:500;color:${C.text};margin-top:22px">${t}</div><div class="sans" style="font-size:23px;line-height:1.6;color:${C.muted};margin-top:14px">${b}</div>`, 'height:330px;box-sizing:border-box')).join('')}
       </div>${footerLine(1600, 820)}`,
  ),
);

const RITES = [
  ['I', 'The Vault', 'Shield HYPE, USDC or any ERC-20. No limits.'],
  ['II', 'The Exchange', 'Swap shielded assets in one atomic, unlinkable step.'],
  ['III', 'The Whisper', 'Send hidden amounts to another shielded address.'],
  ['IV', 'The Mask', 'Receive at one-time stealth addresses (ERC-5564).'],
];
add(
  'community/rites-1600x900.png',
  1600,
  900,
  page(
    1600,
    900,
    svgLayer(1600, 900, backdrop(1600, 900, 'rt', { glowY: 0.28, seed: 37 })) +
      `<div class="abs" style="left:0;top:80px;width:1600px;text-align:center">
         <div class="mono" style="font-size:20px;letter-spacing:0.5em;color:${C.gilt}">✦ &nbsp;FOUR RITES</div>
         <div class="serif" style="font-size:92px;font-weight:500;color:${C.text};margin-top:12px">Privacy, in full.</div>
       </div>
       <div class="abs" style="left:90px;top:320px;width:1420px;display:grid;grid-template-columns:repeat(4,1fr);gap:28px">
         ${RITES.map(([n, t, b]) => card(`<div class="mono" style="font-size:18px;letter-spacing:0.3em;color:${C.gilt}">${n}</div><div class="serif" style="font-size:46px;font-weight:500;color:${C.text};margin-top:26px;line-height:1.05">${t}</div><div class="sans" style="font-size:22px;line-height:1.6;color:${C.muted};margin-top:16px">${b}</div>`, 'height:380px;box-sizing:border-box;padding:40px 34px')).join('')}
       </div>${footerLine(1600, 820)}`,
  ),
);

add(
  'community/quote-1080x1080.png',
  1080,
  1080,
  page(
    1080,
    1080,
    svgLayer(1080, 1080, backdrop(1080, 1080, 'qt', { glowY: 0.5, seed: 41 }) + placeSeal(540, 540, 1000, { mark: false }, 'qts').replace('<g transform', '<g opacity="0.22" transform') + hairline(440, 300, 640)) +
      `<div class="abs" style="left:110px;top:330px;width:860px;text-align:center">
         <div class="serif" style="font-size:84px;font-style:italic;color:${C.text};line-height:1.12">“Quod tacitum velis nemini dixeris.”</div>
         <div class="sans" style="font-size:28px;color:${C.muted};margin-top:36px;line-height:1.5">What you would keep secret, tell no one.</div>
         <div class="mono" style="font-size:20px;letter-spacing:0.42em;color:${C.gilt};margin-top:70px">ELYUSION</div>
       </div>`,
  ),
);

add(
  'community/wallpaper-desktop-2560x1440.png',
  2560,
  1440,
  page(
    2560,
    1440,
    svgLayer(2560, 1440, backdrop(2560, 1440, 'wd', { glowY: 0.48, seed: 43 }) + placeSeal(1280, 680, 880, {}, 'wds')) +
      `<div class="abs serif" style="left:0;top:1210px;width:2560px;text-align:center;font-size:54px;letter-spacing:0.6em;color:${C.soft};opacity:0.8">ELYUSION</div>`,
  ),
);
add(
  'community/wallpaper-phone-1179x2556.png',
  1179,
  2556,
  page(
    1179,
    2556,
    svgLayer(1179, 2556, backdrop(1179, 2556, 'wp', { glowY: 0.5, seed: 47 }) + placeSeal(590, 1330, 860, {}, 'wps')) +
      `<div class="abs" style="left:0;top:1860px;width:1179px;text-align:center"><div class="serif" style="font-size:72px;letter-spacing:0.36em;color:${C.text};margin-right:-0.36em">ELYUSION</div><div class="serif" style="font-size:40px;font-style:italic;color:${C.moon};margin-top:18px">Move unseen.</div></div>`,
  ),
);

// ---- stickers (512x512, transparent; Telegram-ready) ------------------------------------------------
const STICKER_CSS = `.st{position:absolute;inset:0;display:flex;align-items:center;justify-content:center}`;

/** Round die-cut sticker: paper outline, midnight disc, optional mark, text lines. */
function roundSticker({ lines, mark = true, sealBg = false, italic = false, size = 76, color = C.text, sub, id }) {
  const svg = `<svg class="abs" style="left:0;top:0" width="512" height="512" viewBox="0 0 512 512"><defs>${defs(id)}
      <filter id="${id}-sh" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="6" stdDeviation="8" flood-color="#000" flood-opacity="0.45"/></filter></defs>
      <g filter="url(#${id}-sh)"><circle cx="256" cy="256" r="236" fill="${C.paper}"/></g>
      <circle cx="256" cy="256" r="222" fill="url(#${id}-disc)"/>
      <circle cx="256" cy="256" r="210" fill="none" stroke="url(#${id}-gilt)" stroke-width="3"/>
      ${sealBg ? `<g transform="translate(46 46) scale(1.05)" opacity="0.32">${seal(id, { disc: false, rim: false, mark: false })}</g>` : ''}
      ${mark ? shield(256, 150, 110, id, { sw: 2.2 }) : ''}
    </svg>`;
  const text = `<div class="st" style="top:${mark ? 150 : 0}px;flex-direction:column">
      ${lines.map((l) => `<div class="serif" style="font-size:${size}px;font-weight:600;${italic ? 'font-style:italic;' : 'letter-spacing:0.06em;'}color:${color};line-height:1.0;text-align:center">${l}</div>`).join('')}
      ${sub ? `<div class="mono" style="font-size:20px;letter-spacing:0.3em;color:${C.gilt};margin-top:16px">${sub}</div>` : ''}
    </div>`;
  return page(512, 512, svg + text, { transparent: true, css: STICKER_CSS });
}

/** Rectangular stamp sticker, slightly rotated. */
function stampSticker({ word, sub, id, rotate = -8, color = C.gilt }) {
  const svg = `<svg class="abs" style="left:0;top:0" width="512" height="512" viewBox="0 0 512 512"><defs>${defs(id)}
      <filter id="${id}-sh"><feDropShadow dx="0" dy="6" stdDeviation="8" flood-color="#000" flood-opacity="0.45"/></filter></defs>
      <g transform="rotate(${rotate} 256 256)" filter="url(#${id}-sh)">
        <rect x="36" y="146" width="440" height="220" rx="26" fill="${C.paper}"/>
        <rect x="50" y="160" width="412" height="192" rx="18" fill="url(#${id}-disc)"/>
        <rect x="62" y="172" width="388" height="168" rx="12" fill="none" stroke="${color}" stroke-width="3"/>
        <rect x="70" y="180" width="372" height="152" rx="8" fill="none" stroke="${color}" stroke-opacity="0.5" stroke-width="1"/>
      </g></svg>`;
  const text = `<div class="st" style="transform:rotate(${rotate}deg);flex-direction:column">
      <div class="serif" style="font-size:${word.length > 8 ? 54 : 60}px;font-weight:700;letter-spacing:0.06em;color:${color};line-height:1">${word}</div>
      ${sub ? `<div class="mono" style="font-size:18px;letter-spacing:0.34em;color:${C.moon};margin-top:10px">${sub}</div>` : ''}
    </div>`;
  return page(512, 512, svg + text, { transparent: true, css: STICKER_CSS });
}

/** Gold wax seal with the mark pressed in. */
function waxSticker(id) {
  const pts = [];
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    const r = i % 2 ? 222 : 236;
    pts.push(`${(256 + r * Math.cos(a)).toFixed(1)},${(256 + r * Math.sin(a)).toFixed(1)}`);
  }
  const svg = `<svg class="abs" style="left:0;top:0" width="512" height="512" viewBox="0 0 512 512"><defs>${defs(id)}
      <radialGradient id="${id}-wax" cx="0.38" cy="0.32" r="0.8"><stop stop-color="${C.giltLight}"/><stop offset="0.55" stop-color="${C.gilt}"/><stop offset="1" stop-color="#6e5530"/></radialGradient>
      <filter id="${id}-sh"><feDropShadow dx="0" dy="8" stdDeviation="9" flood-color="#000" flood-opacity="0.5"/></filter></defs>
      <polygon points="${pts.join(' ')}" fill="url(#${id}-wax)" filter="url(#${id}-sh)" stroke-linejoin="round"/>
      <circle cx="256" cy="256" r="168" fill="none" stroke="#6e5530" stroke-opacity="0.55" stroke-width="5"/>
      <circle cx="256" cy="256" r="156" fill="#a88a55" fill-opacity="0.35"/>
      ${shield(256, 262, 210, id, { stroke: '#5e4726', fill: 'rgba(110,85,48,0.35)', mark: '#4f3b1f', sw: 2.6, glow: false })}
    </svg>`;
  return page(512, 512, svg, { transparent: true });
}

const stickers = [
  ['seal', page(512, 512, sealSvg(512), { transparent: true })],
  ['wax-seal', waxSticker('wx')],
  ['go-dark', roundSticker({ id: 's1', lines: ['GO DARK'], size: 68 })],
  ['shhh', roundSticker({ id: 's2', lines: ['shhh…'], italic: true, size: 120, color: C.moon })],
  ['gm-initiate', roundSticker({ id: 's3', lines: ['gm,', 'initiate'], italic: true, size: 86, mark: false, sealBg: true })],
  ['we-were-never-here', roundSticker({ id: 's4', lines: ['WE WERE', 'NEVER HERE'], size: 62, mark: false, sealBg: true })],
  ['proof-not-trust', roundSticker({ id: 's5', lines: ['PROOF,', 'NOT TRUST'], size: 66, mark: false, sealBg: true, sub: 'ZK · GROTH16' })],
  ['move-unseen', roundSticker({ id: 's6', lines: ['Move', 'unseen.'], italic: true, size: 70 })],
  ['hold-in-silence', roundSticker({ id: 's7', lines: ['Hold in', 'silence.'], italic: true, size: 70, color: C.giltLight })],
  ['welcome-to-the-order', roundSticker({ id: 's8', lines: ['WELCOME', 'TO THE', 'ORDER'], size: 58, mark: false, sealBg: true })],
  ['no-trace', roundSticker({ id: 's9', lines: ['NO TRACE'], size: 62, sub: 'NOTHING TO SEE' })],
  ['lfg-quietly', roundSticker({ id: 's10', lines: ['LFG'], size: 120, sub: '(QUIETLY)', mark: false, sealBg: true })],
  ['shielded', stampSticker({ id: 's11', word: 'SHIELDED', sub: 'BY ELYUSION' })],
  ['anon-approved', stampSticker({ id: 's12', word: 'APPROVED', sub: 'BY ANON', rotate: 7, color: C.moon })],
  ['initiated', stampSticker({ id: 's13', word: 'INITIATED', sub: 'MEMBER OF THE ORDER', rotate: -5 })],
  ['zk', roundSticker({ id: 's14', lines: ['zk'], italic: true, size: 210, mark: false, sealBg: true, color: C.giltLight })],
];
for (const [name, html] of stickers) add(`stickers/elyusion-sticker-${name}.png`, 512, 512, html, { webp: true });

// SVG masters for print / vector use.
const vectors = {
  'token/elyusion-token.svg': sealSvg(1024),
  'token/elyusion-token-simple.svg': sealSvg(1024, { simple: true }),
};

// ---- render ---------------------------------------------------------------------------------------------

const filter = process.argv[2];
const todo = assets.filter((a) => !filter || a.file.includes(filter));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ely-brand-'));

for (const [file, svg] of Object.entries(vectors)) {
  if (filter && !file.includes(filter)) continue;
  fs.mkdirSync(path.dirname(path.join(OUT, file)), { recursive: true });
  fs.writeFileSync(path.join(OUT, file), svg);
}

for (const [i, a] of todo.entries()) {
  const html = path.join(tmp, `a${i}.html`);
  const out = path.join(OUT, a.file);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(html, a.html);
  execFileSync(
    CHROME,
    [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--force-device-scale-factor=1',
      '--default-background-color=00000000',
      `--window-size=${a.w},${a.h}`,
      '--virtual-time-budget=8000',
      `--screenshot=${out}`,
      `file://${html}`,
    ],
    { stdio: 'ignore' },
  );
  if (a.webp) execFileSync('magick', [out, '-quality', '92', out.replace(/\.png$/, '.webp')]);
  if (a.alsoPublic) fs.copyFileSync(out, path.join(PUBLIC, a.alsoPublic));
  console.log(`✓ ${a.file}`);
}
fs.rmSync(tmp, { recursive: true, force: true });
