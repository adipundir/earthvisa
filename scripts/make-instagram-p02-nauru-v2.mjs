// Earth Visa - Instagram post 2 (Nauru), STRUCTURE ITERATION 2, 2026-08-24.
//
// This is a separate iteration. It does not touch brand-assets/instagram/p02-nauru;
// it renders to p02-nauru-v2 so the two structures can be compared as pixels.
// Content, copy and every verified figure are identical to v1 - only the structure moves.
//
// WHY A NEW STRUCTURE. v1 kept the house frame (full-bleed photo, type on a gradient
// scrim) and fixed legibility by driving the scrim to an opaque floor under the type.
// That worked - every glyph cleared AA - but it cost the photograph: the bottom half of
// every slide crushed to near-black, and on the closer the planet disappeared into the
// ground. Tuning the gradient lighter brings the legibility failure straight back. The
// two goals are in direct conflict as long as type sits ON the image.
//
// So the type stops sitting on the image. A solid ink band carries every word; the
// photograph runs at FULL brightness, undimmed, above it. Legibility stops being a
// per-photo gradient tuning exercise and becomes a property of the layout.
//
// THE BAND FLOATS. It is only as tall as its own content and it stops at the safe line
// (bottom 530), so the photo continues BELOW it. That is deliberate: the 4:5 feed crop is
// y 285..1635, so everything between the safe line and 1635 is visible in the feed, and in
// a band-to-the-bottom layout that region is dead ground. Here it is photograph.
//
// No red rule on the band edge. DESIGN-SYSTEM.md is explicit that red is never a border,
// rule, divider or section edge - the hard ink-against-photo edge carries it instead, and
// red stays on exactly one filled element per slide.
//
// Verify with: RECTS=1 + BG_ONLY=1 renders, then
//   node scripts/check-instagram-legibility.mjs p02-nauru-v2
//
// Output: brand-assets/instagram/p02-nauru-v2/slide-N.png, 1080x1920 at 2x = 2160x3840.
// No em or en dashes anywhere (owner copy rule).
import { chromium } from "playwright";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const BG_ONLY = process.env.BG_ONLY === "1";
const RECTS = process.env.RECTS === "1";
const SLUG = "p02-nauru-v2";
const OUT = BG_ONLY ? `brand-assets/instagram/.${SLUG}-bgcheck` : `brand-assets/instagram/${SLUG}`;

const W = 1080, H = 1920;
// 9:16 safe window (brand-assets/instagram/README.md): top 290, bottom 530, left 84, right 150.
const PT = 290, PB = 530, PL = 84, PR = 150;

const INK = "#07090F";
const RED = "#E8332A";       // AA-lifted brand red, for type on a dark ground
const RED_FILL = "#D9251C";  // filled chips keep the exact brand red, white on top
const GREEN = "#3ED37E";     // visa-free ONLY
const AMBER = "#E8B04B";     // visa on arrival
const BLUE  = "#7AA2FF";     // eTA / e-visa

const SRC_PROGRAM = "Source: ecrcp.gov.nr, verified August 2026";
const SRC_DATASET = "Source: official entry rules, earthvisa.in";

const A_LATIN = readFileSync("brand-assets/fonts/archivo-latin.woff2").toString("base64");
const A_EXT = readFileSync("brand-assets/fonts/archivo-latin-ext.woff2").toString("base64");
const FONT = `<style>
@font-face { font-family:'Archivo'; font-weight:100 900; font-style:normal; font-display:block;
  src:url(data:font/woff2;base64,${A_LATIN}) format('woff2');
  unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215; }
@font-face { font-family:'Archivo'; font-weight:100 900; font-style:normal; font-display:block;
  src:url(data:font/woff2;base64,${A_EXT}) format('woff2');
  unicode-range:U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+1E00-1E9F,U+20A0-20AB; }
* { margin:0; padding:0; box-sizing:border-box; }
${BG_ONLY ? `/* BG_ONLY makes glyphs invisible while leaving every background, band and chip
   painted. Removing the text LAYER instead - which this file used to do - measures the
   wrong thing the moment any type sits on its own fill: the gate graded the cover's
   "on sale." against the photo scrim rather than against the red chip it actually sits
   on, and it graded a whole ink band as bright photograph. */
* { color: transparent !important; -webkit-text-stroke-color: transparent !important; }
svg text { fill: transparent !important; }` : ""}
</style>`;

const photoFile = (f) => "data:image/jpeg;base64," + readFileSync(`brand-assets/photos/${f}.jpg`).toString("base64");
const PH = Object.fromEntries(
  ["nauru-aerial", "pacific-iss", "nauru-pinnacles", "passport-stamps", "wing-over-ocean", "earth-blue-marble"]
    .map((f) => [f, photoFile(f)]),
);

const WORLD_DOTS = JSON.parse(readFileSync("src/data/world-dots.json", "utf8"));

const mark = (s, ink) =>
  `<svg width="${s}" height="${s}" viewBox="0 0 48 48" xmlns="http://www.w3.org/2000/svg"><circle cx="24" cy="24" r="8.5" fill="${ink}"/><g transform="rotate(-26 24 24)"><ellipse cx="24" cy="24" rx="16" ry="6.1" fill="none" stroke="${ink}" stroke-width="2.4"/><circle cx="40" cy="24" r="3.1" fill="${RED}"/></g></svg>`;

// A scaled image can only be shifted as far as its own overflow. `transform: scale(z)
// translateY(s%)` scales the translate too, so the real offset is s% * H * z while the
// overflow available on each edge is only (z-1)*H/2. Exceed it and the frame runs off the
// image, leaving ground showing - which is exactly the black strip that appeared under the
// band on the cover. Solving (z-1)/(2z) >= |s|/100 gives the minimum zoom for a given
// shift, so the shift stays the compositional intent and the zoom follows it.
const fit = (zoom, shift) => {
  const k = Math.abs(shift) / 100;
  if (k >= 0.5) throw new Error(`shift ${shift}% cannot be covered at any zoom`);
  return Math.max(zoom, 1 / (1 - 2 * k) + 0.004); // +0.004 guards sub-pixel rounding
};

// ---------------- Frame ----------------
// The photo is never dimmed for the BODY copy - that is the band's job. The only gradient
// is a masthead wash over the top ~30%, sized from measurement: the kicker sits at y 290,
// where the brightest photo in the deck reads 0.56 luminance, and 24px/800 white needs the
// background at or under 0.30 to clear AA large text. That takes 0.54 alpha, not the 0.18
// this first carried. Below 34% the photograph is at full strength.
// zoom/shift exist because object-position cannot move a subject vertically once
// object-fit cover has the image exactly filling the frame - a near-square source like
// nauru-aerial has zero vertical slack. Scaling up creates it; shift (percent of frame
// height, negative = subject moves up) spends it.
const frame = (photo, body, { pos = "center", zoom = 1, shift = 0, grade = "saturate(1.02) contrast(1.03)", src = SRC_PROGRAM } = {}) => `${FONT}
<body style="margin:0;background:${INK}">
  <div style="width:${W}px;height:${H}px;position:relative;overflow:hidden;background:${INK};
       font-family:'Archivo',-apple-system,'Segoe UI',Roboto,sans-serif">
    <img src="${PH[photo]}" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;
         object-position:${pos};transform:scale(${fit(zoom, shift)}) translateY(${shift}%);filter:${grade}"/>
    <div style="position:absolute;inset:0;background:linear-gradient(180deg,rgba(7,9,15,.60) 0%,rgba(7,9,15,.56) 12%,rgba(7,9,15,.54) 19%,rgba(7,9,15,.16) 27%,rgba(7,9,15,0) 34%,rgba(7,9,15,0) 100%)"></div>
    ${`
      <div style="position:absolute;left:${PL}px;right:${PR}px;top:${PT}px;display:flex;align-items:center;gap:13px">
        ${mark(30, "#FFFFFF")}
        <span style="font-size:24px;font-weight:800;letter-spacing:.22em;text-transform:uppercase;color:#fff">Earth Visa</span>
      </div>
      <div style="position:absolute;left:0;right:0;bottom:${PB}px;background:${INK};
           padding:46px ${PR}px 40px ${PL}px">
        ${body}
        <div style="display:flex;justify-content:space-between;align-items:baseline;gap:22px;
             border-top:1px solid rgba(255,255,255,.24);padding-top:22px;margin-top:34px">
          <span style="font-size:22px;font-weight:600;color:rgba(255,255,255,.72)">${src || ""}</span>
          <span style="font-size:25px;font-weight:800;letter-spacing:-.01em;color:#fff;white-space:nowrap">earthvisa.in</span>
        </div>
      </div>`}
  </div>
</body>`;

// ---------------- Type ----------------
// Three textures in one family. Archivo's variable font carries wght 100-900; the series
// @font-face clamps it to 400-800 and never uses the range.
const thin = (t, s = 76) =>
  `<div style="font-size:${s}px;font-weight:190;line-height:1.0;letter-spacing:.006em;color:#fff">${t}</div>`;
const outline = (t, s = 118) =>
  `<div style="font-size:${s}px;font-weight:900;line-height:.93;letter-spacing:-.042em;color:transparent;
       -webkit-text-stroke:2.6px #fff">${t}</div>`;
const chip = (t, s = 118) =>
  `<div style="font-size:${s}px;font-weight:900;line-height:.93;letter-spacing:-.042em">
     <span style="background:${RED_FILL};color:#fff;padding:2px 22px 12px;border-radius:14px;
           display:inline-block;line-height:.93">${t}</span></div>`;
const pill = (t) =>
  `<div style="display:inline-block;background:#fff;color:#0B0E14;font-size:28px;font-weight:800;
       letter-spacing:-.01em;padding:11px 24px;border-radius:12px;margin-bottom:26px">${t}</div>`;
const display = (t, size) =>
  `<div style="font-size:${size}px;font-weight:900;line-height:.9;letter-spacing:-.05em;
       font-variant-numeric:tabular-nums;color:#fff">${t}</div>`;
// The line under a display numeral. 34/600 - the owner's "not too small and thin".
const lede = (t) =>
  `<div style="font-size:34px;font-weight:600;line-height:1.3;letter-spacing:-.005em;color:#fff;margin-top:20px;max-width:790px">${t}</div>`;
// Fact strip. Label floor 26px/700 at .88. The value carries any hue; the label never does,
// or the strip reads as three warning states.
const strip = (cells) => `
  <div style="display:flex;margin-top:42px">
    ${cells.map(([v, l, c], i) => `
      <div style="flex:1;${i ? "border-left:1px solid rgba(255,255,255,.24);padding-left:30px;" : ""}${i < cells.length - 1 ? "padding-right:30px;" : ""}">
        <div style="font-size:58px;font-weight:900;letter-spacing:-.035em;line-height:1;
             font-variant-numeric:tabular-nums;white-space:nowrap;color:${c || "#fff"}">${v}</div>
        <div style="font-size:26px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;
             color:rgba(255,255,255,.88);margin-top:13px;white-space:nowrap">${l}</div>
      </div>`).join("")}
  </div>`;
const note = (t) =>
  `<div style="margin-top:36px;padding-top:24px;border-top:1px solid rgba(255,255,255,.24);
       font-size:28px;font-weight:500;line-height:1.4;color:rgba(255,255,255,.92);max-width:800px">${t}</div>`;

// ---------------- Locator map ----------------
// Drawn into the photo area rather than the band: it is an image, not type.
const locator = () => {
  const dots = WORLD_DOTS.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2.8" fill="rgba(255,255,255,.5)"/>`).join("");
  // Nauru is too small to own a dot in the grid. Real coordinates (0.53 S, 166.93 E) placed
  // in the same equirectangular projection the site's world map uses, fitted from the grid
  // itself: x = (lon+180)/360*1000; y(0 deg) = 300.7 at 3.588 px per degree (fitted on
  // Iceland and New Zealand).
  // The label carries its own ink chip. Drawn over a sunlit cloud sheet it measured
  // 1.60:1 in v2 and 2.55:1 in v1 - both below the 3:1 bar for large text. The rect is a
  // fixed size because the string is fixed; if the label ever changes, re-measure.
  const mx = 963.7, my = 302.6;
  // The dot grid and its label are drawn ON the photo, so they carry their own ground: a
  // soft elliptical wash sized to the map. Without it the label measured 1.60:1 against
  // the sunlit cloud sheet.
  return `<svg viewBox="0 0 1000 470" style="position:absolute;left:${PL}px;right:${PR}px;top:640px;width:${W - PL - PR}px">
    <defs><radialGradient id="mapwash"><stop offset="0%" stop-color="#07090F" stop-opacity=".92"/>
      <stop offset="62%" stop-color="#07090F" stop-opacity=".78"/>
      <stop offset="100%" stop-color="#07090F" stop-opacity="0"/></radialGradient></defs>
    <ellipse cx="500" cy="250" rx="620" ry="330" fill="url(#mapwash)"/>
    ${dots}
    <circle cx="${mx}" cy="${my}" r="27" fill="none" stroke="${RED}" stroke-width="2.2" opacity=".5"/>
    <circle cx="${mx}" cy="${my}" r="9.5" fill="${RED_FILL}"/>
    <line x1="${mx - 32}" y1="${my}" x2="${mx - 112}" y2="${my}" stroke="#fff" stroke-width="2.2"/>
    <rect x="${mx - 306}" y="${my - 33}" width="196" height="62" rx="10" fill="#07090F" opacity=".9"/>
    <text x="${mx - 128}" y="${my + 15}" text-anchor="end" font-family="Archivo" font-size="46" font-weight="900" fill="#fff" letter-spacing="-1.4">NAURU</text>
  </svg>`;
};

// ---------------- Slides ----------------
const slides = [
  // 1. Cover. Three textures on one headline; the payoff word is the slide's single filled
  //    red element, which is the p01 pattern the owner picked out by name.
  () => frame("nauru-aerial",
    `${pill("Did you know?")}
     <div style="text-transform:uppercase">
       ${thin("The cheapest")}
       ${outline("Passport")}
       ${thin("on Earth is")}
       ${chip("on sale.")}
     </div>
     <div style="margin-top:32px;font-size:33px;font-weight:600;line-height:1.3;color:#fff;max-width:810px">
       Nauru sells citizenship. You never have to visit.
     </div>`,
    { pos: "48% center", zoom: 1.34, shift: -11 }),

  // 2. Where it is. The almost-wordless slide. No programme source: ecrcp.gov.nr does not
  //    publish geography and data/ carries no area or coordinate field, so this slide must
  //    not borrow the portal's authority. "Third-smallest" was dropped outright - it is
  //    only true counting Vatican City; among UN member states Nauru is second, and the
  //    repo backs neither.
  () => frame("pacific-iss",
    `<div style="display:flex;align-items:flex-end;gap:24px">
       ${display("21", 150)}
       <div style="font-size:66px;font-weight:190;line-height:1.3;color:#fff">km²</div>
     </div>
     ${lede("The whole country. About 3,000 km from Australia.")}`,
    { pos: "center center", zoom: 1.2, shift: -8, src: "" }),

  // 3. The price. Change-as-data: the old rate struck through in red, the live rate in
  //    white. The $65,000 is deliberately NOT red - a price is not a change-value, and a
  //    150px red numeral would be the largest red mass in the carousel for a moment that is
  //    good news. The strike is this slide's one red element.
  //    The source photo carries a photographer credit burned into its lower left; the zoom
  //    crops past it. Verified on the rendered PNG, not assumed - re-check that corner if
  //    this crop ever changes.
  () => frame("nauru-pinnacles",
    `<div style="display:inline-block;position:relative;
         font-size:54px;font-weight:400;line-height:1;letter-spacing:.01em;color:rgba(255,255,255,.86)">
       $90,000
       <span style="position:absolute;left:-8px;right:-8px;top:38%;height:5px;background:${RED}"></span>
     </div>
     <div style="margin-top:18px">${display("$65,000", 150)}</div>
     ${lede("The promotional rate. Currently advertised.")}
     ${strip([["$77,700", "all-in"], ["3-4 mo", "processing"], ["0", "visits"]])}`,
    { pos: "center center", zoom: 1.34, shift: -12 }),

  // 4. How it works. Ordinals in dim white: four red numerals on one slide was the clearest
  //    breach of the accent-scarcity rule in the old post.
  //    Three claims were cut rather than reworded, because data/countries/NRU.json does not
  //    carry them: "$11,000 in agent fees" (those are the programme's own application and
  //    due-diligence fees, and the agent's commission is unknown to the dataset), "you pay
  //    the rest only after you are approved" (that is St Kitts' rule), and "couriered to
  //    you" (no delivery language exists in the record).
  () => frame("passport-stamps",
    `<div style="text-transform:uppercase;margin-bottom:34px">
       ${thin("Four steps.", 62)}
       <div style="font-size:88px;font-weight:900;line-height:.93;letter-spacing:-.042em;color:#fff">Zero flights.</div>
     </div>
     <div>
       ${[
         "Apply through a licensed agent",
         "Pass due diligence",
         "Take the oath by video call",
         "Passport issued in 3 to 4 months",
       ].map((t, i) => `
         <div style="display:flex;gap:24px;align-items:baseline;padding:19px 0;${i ? "border-top:1px solid rgba(255,255,255,.18);" : ""}">
           <span style="font-size:26px;font-weight:900;color:rgba(255,255,255,.55);
                 font-variant-numeric:tabular-nums;min-width:48px">${String(i + 1).padStart(2, "0")}</span>
           <span style="font-size:32px;font-weight:600;line-height:1.3;color:#fff">${t}</span>
         </div>`).join("")}
     </div>`,
    { pos: "62% center", zoom: 1.42, shift: -8, grade: "saturate(.2) brightness(.98) contrast(1.1)" }),

  // 5. What it reaches. The one slide where hue carries meaning. 76 stays white: it spans
  //    three access levels, and tinting it green would assert 76 visa-free, which is the
  //    class of error this project treats as the worst kind.
  () => frame("wing-over-ocean",
    `${display("76", 196)}
     ${lede("destinations with no visa arranged in advance.")}
     ${strip([["50", "visa-free", GREEN], ["21", "on arrival", AMBER], ["5", "eTA", BLUE]])}
     ${note("St Kitts costs $250,000. It reaches 115.")}`,
    { pos: "62% center", zoom: 1.42, shift: -13, src: SRC_DATASET }),

  // 6. Closer. Blue Marble at full brightness, filling the frame. No plate crushing it to
  //    black: the brand block sits in the same band as every other slide, and the planet
  //    continues below it.
  () => frame("earth-blue-marble",
    `<div style="font-size:76px;font-weight:900;letter-spacing:-.035em;color:#fff;line-height:1">Earth Visa</div>
     <div style="font-size:35px;font-weight:600;color:#fff;line-height:1.3;margin-top:18px;max-width:770px">Visit the blue planet.</div>`,
    { pos: "center center", zoom: 1.04, src: "" }),
];

// ---------------- Render ----------------
mkdirSync(OUT, { recursive: true });
if (RECTS) mkdirSync(`brand-assets/instagram/.${SLUG}-bgcheck`, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 2 });
const rects = [];
for (let i = 0; i < slides.length; i++) {
  let html = slides[i]();
  // Slide 2 draws the locator into the photo area, above the band. It must be injected in
  // BG_ONLY too: the map carries its own ink chip behind the label, and that chip IS the
  // background the gate has to grade against. Skipping it here made the gate measure bare
  // sunlit cloud and report a failure that the rendered slide does not have.
  if (i === 1) html = html.replace("</div>\n</body>", `${locator()}</div>\n</body>`);
  await page.setContent(html, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready); // never guess with a timer
  await page.waitForTimeout(120);                  // settle image decode
  if (RECTS) {
    rects.push(await page.evaluate(() => {
      const out = [];
      for (const el of document.querySelectorAll("*")) {
        const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
        if (!hasText) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 4 || r.height < 4) continue;
        const cs = getComputedStyle(el);
        out.push({
          text: el.textContent.trim().slice(0, 40),
          x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
          size: Math.round(parseFloat(cs.fontSize)), weight: cs.fontWeight,
          // SVG <text> colours itself with `fill`, not `color`
          color: el.namespaceURI === "http://www.w3.org/2000/svg" ? cs.fill : cs.color,
          stroke: cs.webkitTextStrokeWidth,
        });
      }
      return out;
    }));
  }
  await page.screenshot({ path: `${OUT}/slide-${i + 1}.png`, clip: { x: 0, y: 0, width: W, height: H } });
}
if (RECTS) writeFileSync(`brand-assets/instagram/.${SLUG}-bgcheck/rects.json`, JSON.stringify(rects, null, 1));
await browser.close();
console.log(`Done -> ${OUT} (${slides.length} slides, ${W * 2}x${H * 2})`);
