// Earth Visa - paid-social ad creatives for the apply service (Reels/Stories 9:16).
//
// One image per destination: the place full-bleed under a bright sky, a
// perforated postage stamp holding the destination and its all-in price, and a
// tilted rubber stamp with the refusal promise. Inspired by the travel-stamp
// ad genre; everything here is Earth Visa's own: Archivo, brand red, the
// ringed-planet mark, our words.
//
// FACTS: every price, stay and decision time is the live catalog
// (GET https://earthvisa.in/api/corridors?residence=IND, 2026-12-23): govt fee
// + Earth Visa fee, which is exactly what checkout charges. The refusal promise
// is the live policy at earthvisa.in/refunds (23 Dec 2026). Re-check both
// before any ad goes out: `node scripts/make-instagram-ads.mjs --check`.
//
// Canvas 1080x1920 at 2x. Content stays in the safe window (top 290, bottom
// 530, right 150, left 84 kept clear) so Reels/Stories chrome covers nothing.
// No em or en dashes anywhere (owner copy rule).
//
//   node scripts/make-instagram-ads.mjs            render all
//   node scripts/make-instagram-ads.mjs vnm        render one
//   node scripts/make-instagram-ads.mjs --check    compare prices with the live catalog
import { chromium } from "playwright";
import { mkdirSync, readFileSync } from "node:fs";

const OUT = "brand-assets/instagram/ads-01";
const RED = "#B23528", INK = "#11203A", CREAM = "#FFF7E8", PAPER = "#FFFDF8";

const ADS = [
  {
    slug: "vnm", cc: "vn", product: "vnm-evisa-90d-single",
    place: "Vietnam", kind: "e-Visa", stay: "90 days", price: 3329, decision: "Decided in 3 to 5 days",
    photo: "vnm-golden-bridge.jpg", px: [3840, 5376], subject: [0.5, 0.62], at: 1500, width: 1080, sky: "#ad998e", scrim: 0.32,
  },
  {
    slug: "lka", cc: "lk", product: "lka-eta-30d-multiple",
    place: "Sri Lanka", kind: "ETA", stay: "30 days", price: 499, decision: null,
    photo: "lka-sigiriya-blue-sky.jpg", px: [3840, 2880], subject: [0.44, 0.40], at: 1440, width: 1500, sky: "#69bae8", scrim: 0.22,
  },
  {
    slug: "idn", cc: "id", product: "idn-evoa-30d-single",
    place: "Bali", kind: "Indonesia e-VOA", stay: "30 days", price: 3539, decision: null,
    photo: "idn-ulun-danu-beratan.jpg", px: [1920, 3415], subject: [0.42, 0.47], at: 1450, width: 1080, sky: "#5288cf", scrim: 0.22,
  },
  {
    slug: "geo", cc: "ge", product: "geo-evisa-30d",
    place: "Georgia", kind: "e-Visa", stay: "30 days", price: 4269, decision: null,
    photo: "geo-gergeti-kazbek.jpg", px: [3840, 2560], subject: [0.62, 0.44], at: 1440, width: 1600, sky: "#1955a6", scrim: 0.22,
  },
];

const args = process.argv.slice(2);

if (args.includes("--check")) {
  const body = await (await fetch("https://earthvisa.in/api/corridors?residence=IND")).json();
  let bad = 0;
  for (const ad of ADS) {
    const c = body.corridors.find((x) => x.visaProductId === ad.product);
    if (!c) { console.log(`MISSING  ${ad.slug}: ${ad.product} is not in the live catalog`); bad++; continue; }
    const govt = c.govtFeePaidBy === "applicant" ? 0 : (c.govtFeeMinor ?? 0);
    const live = Math.round((govt + (c.serviceFeeMinor ?? 0)) / 100);
    const ok = live === ad.price;
    if (!ok) bad++;
    console.log(`${ok ? "OK      " : "CHANGED "} ${ad.slug}: ad ₹${ad.price}, live ₹${live}`);
  }
  process.exit(bad ? 1 : 0);
}

const ARCHIVO = readFileSync("brand-assets/fonts/archivo-latin.woff2").toString("base64");
const ARCHIVO_EXT = readFileSync("brand-assets/fonts/archivo-latin-ext.woff2").toString("base64");
const FONT = `<style>
@font-face { font-family:'Archivo'; font-weight:400 800; font-style:normal; font-display:block;
  src: url(data:font/woff2;base64,${ARCHIVO}) format('woff2');
  unicode-range: U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215; }
@font-face { font-family:'Archivo'; font-weight:400 800; font-style:normal; font-display:block;
  src: url(data:font/woff2;base64,${ARCHIVO_EXT}) format('woff2');
  unicode-range: U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+1E00-1E9F,U+20A0-20AB,U+20B9; }
</style>`;

const mark = (s, ink) =>
  `<svg width="${s}" height="${s}" viewBox="0 0 48 48"><circle cx="24" cy="24" r="8.5" fill="${ink}"/><g transform="rotate(-26 24 24)"><ellipse cx="24" cy="24" rx="16" ry="6.1" fill="none" stroke="${ink}" stroke-width="2.4"/><circle cx="40" cy="24" r="3.1" fill="#FF6B5E"/></g></svg>`;

const photo = (f) => "data:image/jpeg;base64," + readFileSync(`brand-assets/photos/${f}`).toString("base64");
async function flag(cc) {
  const r = await fetch(`https://flagcdn.com/w320/${cc}.png`);
  return "data:image/png;base64," + Buffer.from(await r.arrayBuffer()).toString("base64");
}
// A perforated stamp sheet: a cream rectangle with half-circle bites every
// `pitch` px along all four edges, drawn as an SVG mask so the photo shows
// through the holes.
function stampSheet(w, h, pitch = 46, r = 15) {
  const holes = [];
  const nx = Math.floor(w / pitch), ny = Math.floor(h / pitch);
  const ox = (w - (nx - 1) * pitch) / 2, oy = (h - (ny - 1) * pitch) / 2;
  for (let i = 0; i < nx; i++) holes.push([ox + i * pitch, 0], [ox + i * pitch, h]);
  for (let j = 0; j < ny; j++) holes.push([0, oy + j * pitch], [w, oy + j * pitch]);
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="position:absolute;inset:0">
    <defs><mask id="perf"><rect width="${w}" height="${h}" fill="#fff"/>
      ${holes.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#000"/>`).join("")}</mask></defs>
    <rect width="${w}" height="${h}" fill="${CREAM}" mask="url(#perf)"/></svg>`;
}
const rupees = (n) => "₹" + n.toLocaleString("en-IN");

// The rubber stamp's worn ink: noise thresholded into a mask, so the edges
// break up the way a real stamp's do. Deterministic seed per ad.
const inkFilter = (seed) => `
  <filter id="ink" x="-5%" y="-5%" width="110%" height="110%">
    <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="${seed}" result="n"/>
    <feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -1.4 1.75" result="m"/>
    <feComposite in="SourceGraphic" in2="m" operator="in"/>
  </filter>`;

// Where the photo goes: the landmark stands BELOW the stamp (y = ad.at), as in
// a postcard, and the open sky above it is the photo's own top colour, blended
// in over the photo's top edge.
function placement(ad) {
  const [w0, h0] = ad.px;
  const w = ad.width, h = Math.round((w * h0) / w0);
  let top = Math.round(ad.at - ad.subject[1] * h);
  top = Math.min(Math.max(top, 1920 - h), 1600);
  if (top > 0 && top + h < 1920) top = 1920 - h;
  const left = Math.min(0, Math.max(1080 - w, Math.round(540 - ad.subject[0] * w)));
  return { w, h, top: Math.min(top, Math.max(0, 1920 - h) + Math.max(0, top)), left };
}

function html(ad, flagUrl, i) {
  const pl = placement(ad);
  const nameSize = ad.place.length > 7 ? 104 : 122;
  return `<!doctype html><html><head><meta charset="utf-8">${FONT}<style>
  * { margin:0; padding:0; box-sizing:border-box; }
  body { width:1080px; height:1920px; overflow:hidden; position:relative;
    font-family:'Archivo', -apple-system, 'Segoe UI', Roboto, sans-serif; color:${INK}; }
  body { background:${ad.sky}; }
  .bg { position:absolute; left:${pl.left}px; top:${pl.top}px; width:${pl.w}px; height:${pl.h}px;
    background:url(${photo(ad.photo)}) 0 0/100% 100% no-repeat;
    -webkit-mask-image: linear-gradient(180deg, transparent 0, #000 ${pl.top > 0 ? 220 : 0}px); }
  .scrim { position:absolute; inset:0;
    background: linear-gradient(180deg, rgba(0,0,0,${ad.scrim + 0.18}) 0px, rgba(0,0,0,0) 470px),
                linear-gradient(0deg, rgba(0,0,0,.18) 0px, rgba(0,0,0,0) 420px); }
  .mast { position:absolute; left:84px; top:300px; width:846px; height:78px;
    display:flex; align-items:center; justify-content:space-between; }
  .brand { display:flex; align-items:center; gap:14px; color:#fff; font-weight:800; font-size:40px;
    letter-spacing:-.5px; text-shadow:0 2px 14px rgba(0,0,0,.35); }
  .flag { height:64px; border-radius:8px; border:1px solid rgba(255,255,255,.5); box-shadow:0 4px 14px rgba(0,0,0,.25); }

  /* The postage stamp: a cream sheet with perforated edges (a mask of holes
     along every side), a white face, and a thin red frame line. */
  .stamp { position:absolute; left:84px; top:430px; width:846px; height:700px;
    transform:rotate(-1.5deg); filter:drop-shadow(0 18px 30px rgba(0,0,0,.28)); }
  .face { position:absolute; inset:34px; background:${PAPER}; border-radius:6px;
    padding:46px 52px 40px; display:flex; flex-direction:column; }
  .face::after { content:""; position:absolute; inset:14px; border:2.5px solid ${RED}; border-radius:4px; opacity:.85; pointer-events:none; }
  .eyebrow { font-size:27px; font-weight:700; letter-spacing:3px; text-transform:uppercase; color:${RED}; }
  .name { font-size:${nameSize}px; line-height:.98; font-weight:800; font-style:italic; letter-spacing:-4px;
    color:${INK}; margin-top:18px; }
  .price { display:flex; align-items:baseline; gap:16px; margin-top:20px; }
  .amount { font-size:80px; font-weight:800; letter-spacing:-2.5px; color:${INK}; font-variant-numeric:tabular-nums; }
  .allin { font-size:30px; font-weight:600; color:#525E6E; }
  .fine { font-size:20px; font-weight:500; color:#646D79; margin-top:14px; }
  .cta { margin-top:auto; align-self:flex-start; display:flex; align-items:center; gap:14px;
    background:${RED}; color:#fff; font-size:34px; font-weight:700; padding:22px 38px; border-radius:999px;
    box-shadow:0 8px 20px rgba(178,53,40,.35); }
  .note { font-size:26px; font-weight:600; color:#525E6E; margin-top:6px; }

  /* The rubber stamp: red ink, double rule, worn edges, slammed on at an angle. */
  .rubber { position:absolute; left:575px; top:1010px; transform:rotate(-9deg);
    filter:drop-shadow(0 6px 14px rgba(0,0,0,.25)); }
  .rubber svg { display:block; }

  .terms { position:absolute; left:84px; top:1318px; width:500px; font-size:22px; font-weight:500;
    color:rgba(255,255,255,.92); text-shadow:0 1px 8px rgba(0,0,0,.55); line-height:1.35; }
  </style></head><body>
  <div class="bg"></div><div class="scrim"></div>
  <div class="mast"><div class="brand">${mark(56, "#fff")}Earth Visa</div><img class="flag" src="${flagUrl}"/></div>

  <div class="stamp">
    ${stampSheet(846, 700)}
    <div class="face">
      <div class="eyebrow">${ad.kind} · ${ad.stay}</div>
      <div class="name">${ad.place}<br>visa</div>
      <div class="price"><span class="amount">${rupees(ad.price)}</span><span class="allin">all in, per person</span></div>
      ${ad.decision ? `<div class="note">${ad.decision}</div>` : ""}
      <div class="cta">Apply in the app <span style="font-size:36px">→</span></div>
      <div class="fine">*Earth Visa fee only. T&amp;C apply</div>
    </div>
  </div>

  <div class="rubber">
    <svg width="330" height="230" viewBox="0 0 360 250">
      <defs>${inkFilter(7 + i * 13)}</defs>
      <rect x="0" y="0" width="360" height="250" rx="26" fill="${PAPER}" opacity=".94"/>
      <g filter="url(#ink)" fill="${RED}" stroke="${RED}" opacity=".93">
        <rect x="6" y="6" width="348" height="238" rx="22" fill="none" stroke-width="7"/>
        <rect x="20" y="20" width="320" height="210" rx="14" fill="none" stroke-width="3"/>
        <text x="180" y="70" text-anchor="middle" font-family="Archivo" font-weight="800" font-size="27" letter-spacing="2" stroke="none">VISA REFUSED?</text>
        <line x1="44" y1="88" x2="316" y2="88" stroke-width="3"/>
        <text x="180" y="146" text-anchor="middle" font-family="Archivo" font-weight="800" font-size="50" letter-spacing="-1" stroke="none">OUR FEE</text>
        <rect x="74" y="164" width="212" height="50" rx="8" stroke="none"/>
        <text x="180" y="200" text-anchor="middle" font-family="Archivo" font-weight="800" font-size="30" letter-spacing="3" fill="${PAPER}" stroke="none">REFUNDED*</text>
      </g>
    </svg>
  </div>


  </body></html>`;
}

const only = args.filter((a) => !a.startsWith("--"));
const todo = ADS.filter((a) => !only.length || only.includes(a.slug));
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 2 });
for (const [i, ad] of todo.entries()) {
  await page.setContent(html(ad, await flag(ad.cc), i), { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${OUT}/${ad.slug}.png` });
  console.log(`${OUT}/${ad.slug}.png`);
}
await browser.close();
