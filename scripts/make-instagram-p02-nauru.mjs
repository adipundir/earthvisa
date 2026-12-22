// Earth Visa - Instagram post 2 (Nauru), rebuilt 2026-08-23.
//
// Keeps the house style: full-bleed contextual photo, content band in the lower third,
// same 9:16 safe window as p01. What changes is why the text is readable and how the
// headline is set.
//
// LEGIBILITY, the actual bug. FMT916 content is bottom-anchored at 1920-530 = 1390px,
// i.e. the type lives between ~42% and ~72% of the frame. The series scrim in
// make-instagram-series.mjs only reaches .32 alpha at 50% and .66 at 66%; it spends its
// darkest stops (.86 at 82%, .92 at 100%) below the type, inside the band Instagram
// covers with its own UI. Measured against the brightest patch under the text, the
// shipped p02 labels ran 1.93:1 (wing-over-ocean) to 3.15:1. That gradient was authored
// for a 4:5 crop and rendered on 9:16. Here the ramp FINISHES by 44% and holds its floor
// to 100%, so the whole content band sits on a real plate, and .legib-tmp.mjs measures
// every glyph against the pixels actually beneath it rather than trusting the eye.
//
// TYPOGRAPHY. One family, extreme weight contrast. Archivo's variable font carries
// wght 100-900; the series @font-face clamps it to 400-800 and never uses the range.
// Unlocking it gives hairline (190), black (900) and outlined-black in a single family,
// which is what carries a poster headline without a second typeface.
//
// SUBTEXT. The owner's note was "subtext should not be too small and thin". Strip labels
// go 20px/500/.62 -> 27px/700/.88, notes 23px/400/.72 -> 29px/500/.92, footer source
// 19px/500/.62 -> 22px/600/.72. No text-shadow anywhere: a 14px blur behind a 20px glyph
// fills its counters and makes it read thinner, not clearer. p01 shipped with none.
//
// FACTS verified 2026-08-23 against data/countries/NRU.json plus a live re-fetch of
// ecrcp.gov.nr. The promo was at risk of having lapsed: the record carried both a
// 30 Jun 2026 and a 31 Dec 2026 deadline and had not been checked since 2026-06-29.
// Both the homepage and the contribution page now state only 31 December 2026. Claims
// the dataset does not support were cut, not softened - see the per-slide comments.
//
// Output: brand-assets/instagram/p02-nauru/slide-N.png, 1080x1920 at 2x = 2160x3840.
// No em or en dashes anywhere (owner copy rule).
import { chromium } from "playwright";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

// BG_ONLY=1 re-renders every slide with the type layer omitted so the legibility gate can
// sample the luminance each glyph actually sits on; without it a thick display stroke
// reads as "bright background" and the gate lies. RECTS=1 dumps every text node's box,
// size, weight and computed colour for the same gate.
const BG_ONLY = process.env.BG_ONLY === "1";
const RECTS = process.env.RECTS === "1";
const OUT = BG_ONLY ? "brand-assets/instagram/.p02-nauru-bgcheck" : "brand-assets/instagram/p02-nauru";

const W = 1080, H = 1920;
// 9:16 safe window (brand-assets/instagram/README.md): top 290, bottom 530, left 84, right 150.
const PT = 290, PB = 530, PL = 84, PR = 150;

// Brand red, lifted for a dark ground. #D9251C is 3.92:1 on near-black, which only clears
// AA for large text; #E8332A is 4.63:1 and holds at display size without going pink the
// way the series file's #FF6B5E does.
const RED = "#E8332A";
const RED_FILL = "#D9251C"; // filled chips/pills keep the exact brand red, white on top
// Access-level hues (DESIGN-SYSTEM.md, owner directive: every level visually distinct).
// Data-category hues, never accents. The numeral carries the hue; its label never does,
// or the strip reads as three warning states.
const GREEN = "#3ED37E";   // visa-free ONLY
const AMBER = "#E8B04B";   // visa on arrival
const BLUE  = "#7AA2FF";   // eTA / e-visa, the AA-lifted form of the #2036E8 token

// Sourced per slide, not once for the post. The programme portal backs the price and the
// process; it does not back the geography, and the reach figures come from this project's
// own dataset. Citing ecrcp.gov.nr under a map would be a false attribution.
const SRC_PROGRAM = "Source: ecrcp.gov.nr, verified August 2026";
const SRC_DATASET = "Source: official entry rules, earthvisa.in";

// Self-hosted Archivo, base64-embedded so a CDN hiccup can never fall the render back to
// an emoji font (that has happened on this account before). Weight range opened to
// 100-900: the file carries wght 100..900, the series @font-face just clamped it.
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
// Every photo is either Nauru itself or the literal subject of its slide. The old post
// put a Canadian passport on a Nauru "how it works" slide and shot the price over a US
// $50 bill; both read as the wrong country at a glance.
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

// ---------------- Background ----------------
// Scrim shape follows p01, which the owner picked out by name: the photo stays clearly
// visible BEHIND the headline and only goes opaque where the small type lives. A display
// line at 86-136px survives a light scrim (AA large text is a 3:1 bar); a 27px label does
// not. So the ramp stays under a fifth of its floor through the headline zone (34-42%),
// then arrives in full by 68%, which is where the fact strip, note and footer sit.
// floor: the alpha the plate holds from 68% of the frame down. Tuned per photo from the
//   measured brightness of the band beneath the type, not guessed.
// blur: a masked backdrop-filter for high-frequency photos (fronds, sun glint) where a
//   flat scrim alone cannot stop detail cutting through 27px type. It has no background,
//   border or radius and a feathered mask, so it produces no visible panel edge.
// zoom/shift: object-position alone cannot move a subject vertically once object-fit
//   cover has the image exactly filling the frame - a near-square source like
//   nauru-aerial has zero vertical slack, so "center 62%" silently does nothing and the
//   island lands dead centre, behind the plate. Scaling up first creates the slack;
//   shift (percent of frame height, negative = subject moves up) then spends it.
// grade: per-photo colour correction. The palette is black, white and one red; a photo
//   that arrives with its own strong hue (the passport spread is magenta) has to be
//   pulled back to a neutral texture or it becomes a second accent colour by accident.
const bg = (key, pos, { floor = 0.9, blur = 0, zoom = 1, shift = 0, grade = "saturate(1.02) contrast(1.04)" } = {}) => `
  <img src="${PH[key]}" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;
       object-position:${pos};transform:scale(${fit(zoom, shift)}) translateY(${shift}%);filter:${grade}"/>
  <div style="position:absolute;inset:0;background:linear-gradient(180deg,
      rgba(6,9,15,.58) 0%,
      rgba(6,9,15,.50) 12%,
      rgba(6,9,15,.48) 18%,
      rgba(6,9,15,.12) 26%,
      rgba(6,9,15,${(floor * 0.18).toFixed(3)}) 34%,
      rgba(6,9,15,${(floor * 0.34).toFixed(3)}) 42%,
      rgba(6,9,15,${(floor * 0.54).toFixed(3)}) 50%,
      rgba(6,9,15,${(floor * 0.78).toFixed(3)}) 58%,
      rgba(6,9,15,${(floor * 0.93).toFixed(3)}) 64%,
      rgba(6,9,15,${floor}) 68%,
      rgba(6,9,15,${floor}) 100%)"></div>
  ${blur ? `<div style="position:absolute;inset:0;backdrop-filter:blur(${blur}px) saturate(.9);
      -webkit-backdrop-filter:blur(${blur}px) saturate(.9);
      -webkit-mask-image:linear-gradient(180deg,transparent 48%,#000 64%,#000 100%);
              mask-image:linear-gradient(180deg,transparent 48%,#000 64%,#000 100%)"></div>` : ""}
  <div style="position:absolute;inset:0;background:radial-gradient(130% 52% at 50% 104%,rgba(6,9,15,.42),transparent 74%)"></div>`;

// No text-shadow anywhere. Every glyph sits on the plate, and a blur behind small type
// fills its counters and makes it read thinner, which is the opposite of what was asked.
const masthead = `
  <div style="display:flex;align-items:center;gap:14px">
    ${mark(34, "#FFFFFF")}
    <span style="font-size:27px;font-weight:800;letter-spacing:.22em;text-transform:uppercase;color:#fff">Earth Visa</span>
  </div>`;

const footer = (src) => `
  <div>
    <div style="height:1px;background:rgba(255,255,255,.26);margin-bottom:24px"></div>
    <div style="display:flex;justify-content:space-between;align-items:baseline;gap:24px">
      <span style="font-size:22px;font-weight:600;color:rgba(255,255,255,.72)">${src || ""}</span>
      <span style="font-size:26px;font-weight:800;letter-spacing:-.01em;color:#fff;white-space:nowrap">earthvisa.in</span>
    </div>
  </div>`;

const frame = (bgHtml, body, { src = SRC_PROGRAM } = {}) => `${FONT}
<body style="margin:0;background:#07090F">
  <div style="width:${W}px;height:${H}px;position:relative;overflow:hidden;background:#07090F;
       font-family:'Archivo',-apple-system,'Segoe UI',Roboto,sans-serif">
    ${bgHtml}
    ${`<div style="position:absolute;left:${PL}px;right:${PR}px;top:${PT}px;bottom:${PB}px;
         display:flex;flex-direction:column">
      ${masthead}
      <div style="flex:1;display:flex;flex-direction:column;justify-content:flex-end;padding-bottom:40px">${body}</div>
      ${footer(src)}
    </div>`}
  </div>
</body>`;

// ---------------- Type ----------------
// Three textures in one family: hairline solid, black outline, black solid.
const thin = (t, s = 86) =>
  `<div style="font-size:${s}px;font-weight:190;line-height:1.0;letter-spacing:.006em;color:#fff">${t}</div>`;
const heavy = (t, { size = 136, color = "#fff" } = {}) =>
  `<div style="font-size:${size}px;font-weight:900;line-height:.93;letter-spacing:-.042em;color:${color}">${t}</div>`;
const outline = (t, { size = 136, stroke = 2.8 } = {}) =>
  `<div style="font-size:${size}px;font-weight:900;line-height:.93;letter-spacing:-.042em;color:transparent;
       -webkit-text-stroke:${stroke}px #fff">${t}</div>`;
// The house highlight: white on solid brand red, not red text. This is the one filled
// red element the slide is allowed, and it is what p01's cover does.
const chip = (t, { size = 136 } = {}) =>
  `<div style="font-size:${size}px;font-weight:900;line-height:.93;letter-spacing:-.042em">
     <span style="background:${RED_FILL};color:#fff;padding:2px 24px 14px;border-radius:16px;
           display:inline-block;line-height:.93">${t}</span></div>`;
// p01's opener chip, ink on white.
const pill = (t) =>
  `<div style="display:inline-flex;align-self:flex-start;background:#fff;color:#0B0E14;font-size:29px;
       font-weight:800;letter-spacing:-.01em;padding:12px 26px;border-radius:12px;margin-bottom:28px">${t}</div>`;

const display = (t, size) =>
  `<div style="font-size:${size}px;font-weight:900;line-height:.9;letter-spacing:-.05em;
       font-variant-numeric:tabular-nums;color:#fff">${t}</div>`;

// The line under a display numeral. 35/600 - the owner's "not too small and thin".
const lede = (t) =>
  `<div style="font-size:35px;font-weight:600;line-height:1.3;letter-spacing:-.005em;color:#fff;margin-top:24px;max-width:800px">${t}</div>`;

// Fact strip. Label floor 27px/700 at .88 - the element the owner named.
const strip = (cells) => `
  <div style="display:flex;margin-top:48px">
    ${cells.map(([v, l, c], i) => `
      <div style="flex:1;${i ? "border-left:1px solid rgba(255,255,255,.24);padding-left:32px;" : ""}${i < cells.length - 1 ? "padding-right:32px;" : ""}">
        <div style="font-size:60px;font-weight:900;letter-spacing:-.035em;line-height:1;
             font-variant-numeric:tabular-nums;white-space:nowrap;color:${c || "#fff"}">${v}</div>
        <div style="font-size:27px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;
             color:rgba(255,255,255,.88);margin-top:14px;white-space:nowrap">${l}</div>
      </div>`).join("")}
  </div>`;

const note = (t) =>
  `<div style="margin-top:40px;padding-top:26px;border-top:1px solid rgba(255,255,255,.24);
       font-size:29px;font-weight:500;line-height:1.4;color:rgba(255,255,255,.92);max-width:820px">${t}</div>`;

// ---------------- Locator map ----------------
const locator = () => {
  const dots = WORLD_DOTS.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2.8" fill="rgba(255,255,255,.42)"/>`).join("");
  // Nauru is too small to own a dot in the grid. Its real coordinates (0.53 S, 166.93 E)
  // placed in the same equirectangular projection the site's world map uses, fitted from
  // the grid itself: x = (lon+180)/360*1000; y(0 deg) = 300.7 with 3.588 px per degree
  // (fitted on Iceland and New Zealand).
  // The label carries its own ink chip. Drawn over a sunlit cloud sheet it measured
  // 1.60:1 in v2 and 2.55:1 in v1 - both below the 3:1 bar for large text. The rect is a
  // fixed size because the string is fixed; if the label ever changes, re-measure.
  const mx = 963.7, my = 302.6;
  return `<svg viewBox="0 0 1000 470" style="width:100%;display:block">
    ${dots}
    <circle cx="${mx}" cy="${my}" r="27" fill="none" stroke="${RED}" stroke-width="2.2" opacity=".45"/>
    <circle cx="${mx}" cy="${my}" r="9.5" fill="${RED_FILL}"/>
    <line x1="${mx - 32}" y1="${my}" x2="${mx - 112}" y2="${my}" stroke="rgba(255,255,255,.8)" stroke-width="2.2"/>
    <rect x="${mx - 306}" y="${my - 33}" width="196" height="62" rx="10" fill="#07090F" opacity=".9"/>
    <text x="${mx - 128}" y="${my + 15}" text-anchor="end" font-family="Archivo" font-size="46" font-weight="900" fill="#fff" letter-spacing="-1.4">NAURU</text>
  </svg>`;
};

// ---------------- Slides ----------------
const slides = [
  // 1. Cover. Three textures on one headline; the payoff word is the slide's single
  //    filled red element, which is the p01 pattern.
  () => frame(
    bg("nauru-aerial", "48% center", { floor: 0.88, zoom: 1.34, shift: -15 }),
    `${pill("Did you know?")}
     <div style="text-transform:uppercase">
       ${thin("The cheapest")}
       ${outline("Passport")}
       ${thin("on Earth is")}
       ${chip("on sale.")}
     </div>
     <div style="margin-top:40px;font-size:34px;font-weight:600;line-height:1.32;color:#fff;max-width:820px">
       Nauru sells citizenship. You never have to visit.
     </div>`,
  ),

  // 2. Where it is. The almost-wordless slide: one map, one number, one line. No
  //    programme source: ecrcp.gov.nr does not publish geography and data/ carries no
  //    area or coordinate field, so this slide must not borrow the portal's authority.
  //    "Third-smallest" was dropped outright - it is only true counting Vatican City;
  //    among UN member states Nauru is second-smallest, and the repo backs neither.
  () => frame(
    bg("pacific-iss", "center center", { floor: 0.93, blur: 10, zoom: 1.2, shift: -8 }),
    `${locator()}
     <div style="display:flex;align-items:flex-end;gap:26px;margin-top:44px">
       ${display("21", 172)}
       <div style="font-size:74px;font-weight:190;line-height:1.3;color:#fff">km²</div>
     </div>
     ${lede("The whole country. About 3,000 km from Australia.")}`,
    { src: "" },
  ),

  // 3. The price. Change-as-data: the old rate struck through in red, the live rate in
  //    white. The $65,000 is deliberately NOT red - a price is not a change-value, and a
  //    168px red numeral would be the largest red mass in the carousel for a moment that
  //    is good news. The strike is this slide's one red element.
  //    The source has a photographer credit burned into its lower left. zoom 1.34 with
//    shift -11 crops past it; verified on the rendered PNG, not assumed. Any future
//    change to this crop re-arms that landmine, so re-check the bottom-left corner.
  () => frame(
    bg("nauru-pinnacles", "center center", { floor: 0.9, blur: 12, zoom: 1.34, shift: -11 }),
    `<div style="display:inline-block;position:relative;align-self:flex-start;
         font-size:60px;font-weight:400;line-height:1;letter-spacing:.01em;color:rgba(255,255,255,.86)">
       $90,000
       <span style="position:absolute;left:-8px;right:-8px;top:38%;height:5px;background:${RED}"></span>
     </div>
     <div style="margin-top:22px">${display("$65,000", 168)}</div>
     ${lede("The promotional rate. Currently advertised.")}
     ${strip([["$77,700", "all-in"], ["3-4 mo", "processing"], ["0", "visits"]])}`,
  ),

  // 4. How it works. Ordinals demoted to dim white: four red numerals on one slide was
  //    the clearest breach of the accent-scarcity rule in the old post.
  //    Three claims were cut rather than reworded, because data/countries/NRU.json does
  //    not carry them: "$11,000 in agent fees" (those are the programme's own application
  //    and due-diligence fees, not the agent's, and the agent's commission is unknown to
  //    the dataset), "you pay the rest only after you are approved" (that is St Kitts'
  //    rule), and "couriered to you" (no delivery language exists in the record).
  () => frame(
    bg("passport-stamps", "62% center", { floor: 0.92, blur: 10, zoom: 1.42, shift: -4,
       grade: "saturate(.16) brightness(.78) contrast(1.16)" }),
    `<div style="text-transform:uppercase">
       ${thin("Four steps.", 72)}
       ${heavy("Zero flights.", { size: 100 })}
     </div>
     <div style="margin-top:44px">
       ${[
         "Apply through a licensed agent",
         "Pass due diligence",
         "Take the oath by video call",
         "Passport issued in 3 to 4 months",
       ].map((t, i) => `
         <div style="display:flex;gap:26px;align-items:baseline;padding:21px 0;${i ? "border-top:1px solid rgba(255,255,255,.18);" : ""}">
           <span style="font-size:28px;font-weight:900;color:rgba(255,255,255,.55);
                 font-variant-numeric:tabular-nums;min-width:52px">${String(i + 1).padStart(2, "0")}</span>
           <span style="font-size:34px;font-weight:600;line-height:1.3;color:#fff">${t}</span>
         </div>`).join("")}
     </div>`,
  ),

  // 5. What it reaches. The one slide where hue carries meaning. 76 stays white: it spans
  //    three access levels, and tinting it green would assert 76 visa-free, which is the
  //    class of error this project treats as the worst kind.
  () => frame(
    bg("wing-over-ocean", "62% center", { floor: 0.9, blur: 10, zoom: 1.42, shift: -19 }),
    `${display("76", 232)}
     ${lede("destinations with no visa arranged in advance.")}
     ${strip([["50", "visa-free", GREEN], ["21", "on arrival", AMBER], ["5", "eTA", BLUE]])}
     ${note("St Kitts costs $250,000. It reaches 115.")}`,
    { src: SRC_DATASET },
  ),

  // 6. Closer. Blue Marble scaled until the planet covers the frame corner to corner, so
  //    no space shows at all. The size is solved, not eyeballed: the mask circle must reach
  //    every frame corner from its centre. At centre (540, 940) the furthest corner is
  //    1119px away; a 2420px box masked with `closest-side` at 97% gives radius 1174px,
  //    which clears it by 55px. 2420px renders at 1.26x upscale from the 3840px source.
  //
  //    The mask MUST say `closest-side`. A bare `radial-gradient(circle ...)` defaults to
  //    farthest-corner, so a 48.8% stop was being measured against the box half-DIAGONAL
  //    (1711px) and produced an 835px disc, not the 1181px one the arithmetic assumed. The
  //    planet was being cut by its own mask, which is what left black in the corners.
  //    Verified by probing the four corner pixels of the rendered PNG, not by eye.
  //    The disc is masked to a hard circle because the source frame carries its own black
  //    square, which shows as a rectangle against the slide ground.
  //    It replaces the Milky Way over Oeschinensee, a Swiss lake standing in for a global
  //    product, and finally uses Earth imagery the library was carrying unrendered.
  //    No red button: the URL is the closing line on a hairline, and the only red left is
  //    the dot inside the logo mark.
  () => `${FONT}
    <body style="margin:0;background:#07090F">
      <div style="width:${W}px;height:${H}px;position:relative;overflow:hidden;background:#07090F;
           font-family:'Archivo',-apple-system,'Segoe UI',Roboto,sans-serif">
        <img src="${PH["earth-blue-marble"]}" style="position:absolute;left:50%;top:-270px;
             transform:translateX(-50%);width:2420px;height:2420px;object-fit:cover;
             filter:brightness(1.05) saturate(1.12);
             -webkit-mask-image:radial-gradient(circle closest-side at 50% 50%,#000 97%,transparent 98.6%);
                     mask-image:radial-gradient(circle closest-side at 50% 50%,#000 97%,transparent 98.6%)"/>
        <div style="position:absolute;inset:0;background:linear-gradient(180deg,
             rgba(6,9,15,.40) 0%,rgba(6,9,15,0) 14%,rgba(6,9,15,0) 44%,
             rgba(6,9,15,.34) 54%,rgba(6,9,15,.66) 64%,rgba(6,9,15,.78) 74%,
             rgba(6,9,15,.80) 100%)"></div>
        ${`<div style="position:absolute;left:${PL}px;right:${PR}px;top:${PT}px;bottom:${PB}px;
             display:flex;flex-direction:column;align-items:center;justify-content:flex-end;
             text-align:center;padding-bottom:26px">
          ${mark(112, "#FFFFFF")}
          <div style="font-size:88px;font-weight:900;letter-spacing:-.035em;color:#fff;line-height:1;margin-top:28px">Earth Visa</div>
          <div style="font-size:39px;font-weight:600;color:#fff;line-height:1.32;max-width:760px;margin-top:24px">Visit the blue planet.</div>
          <div style="margin-top:36px;font-size:34px;font-weight:800;letter-spacing:.02em;color:#fff;
               border-top:1px solid rgba(255,255,255,.38);padding-top:24px">earthvisa.in</div>
        </div>`}
      </div>
    </body>`,
];

// ---------------- Render ----------------
mkdirSync(OUT, { recursive: true });
if (RECTS) mkdirSync("brand-assets/instagram/.p02-nauru-bgcheck", { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 2 });
const rects = [];
for (let i = 0; i < slides.length; i++) {
  await page.setContent(slides[i](), { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready); // never guess with a timer
  await page.waitForTimeout(120);                  // settle image decode
  if (RECTS) {
    // Bounding box of every element that actually paints glyphs. The gate samples the
    // background under exactly these rects; sampling the whole safe box instead would
    // grade the photo above the plate, where no body copy ever lands.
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
          // SVG <text> colours itself with `fill`, not `color`; reading `color` there
          // would grade white map type as black ink and report a phantom failure.
          color: el.namespaceURI === "http://www.w3.org/2000/svg" ? cs.fill : cs.color,
          stroke: cs.webkitTextStrokeWidth,
        });
      }
      return out;
    }));
  }
  await page.screenshot({ path: `${OUT}/slide-${i + 1}.png`, clip: { x: 0, y: 0, width: W, height: H } });
}
if (RECTS) writeFileSync("brand-assets/instagram/.p02-nauru-bgcheck/rects.json", JSON.stringify(rects, null, 1));
await browser.close();
console.log(`Done -> ${OUT} (${slides.length} slides, ${W * 2}x${H * 2})`);
