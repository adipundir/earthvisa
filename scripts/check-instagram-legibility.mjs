// Legibility gate for brand-assets/instagram/p02-nauru.
//
// Run:
//   RECTS=1  node scripts/make-instagram-p02-nauru.mjs   # real slides + text-node dump
//   BG_ONLY=1 node scripts/make-instagram-p02-nauru.mjs  # same slides, type layer omitted
//   node scripts/check-instagram-legibility.mjs
//
// This exists because "does the text read?" was answered by eye for fifteen posts and
// the answer was wrong. The old p02 measured 1.93:1 under its own fact-strip labels.
//
// Two renders are compared: RECTS=1 dumps the bounding box, size, weight and computed
// colour of every text node; BG_ONLY=1 renders the same slides with the type layer
// omitted. The gate samples the background under each rect on the type-free image, so a
// thick display stroke can never be mistaken for bright backdrop.
//
// Bar: WCAG AA, 4.5:1 for normal text and 3:1 for large text (>=24px bold or >=32px
// regular, measured here at 1x canvas px which is what the design uses).
import sharp from "sharp";

// Slug is arg 1, so the gate works for every iteration, not just the first one.
const SLUG = process.argv[2] || "p02-nauru";
const BG = `brand-assets/instagram/.${SLUG}-bgcheck`;
const rel = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const L = (r, g, b) => 0.2126 * rel(r / 255) + 0.7152 * rel(g / 255) + 0.0722 * rel(b / 255);
const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

const parseColor = (c) => {
  const m = c.match(/rgba?\(([^)]+)\)/);
  if (!m) return null;
  const [r, g, b, a = "1"] = m[1].split(",").map((v) => parseFloat(v));
  return { r, g, b, a: a === undefined ? 1 : a };
};

const rects = JSON.parse(await (await import("node:fs/promises")).readFile(`${BG}/rects.json`, "utf8"));
let fails = [], checked = 0;

for (let i = 0; i < rects.length; i++) {
  const img = sharp(`${BG}/slide-${i + 1}.png`);
  for (const r of rects[i]) {
    let col = parseColor(r.color);
    // Outlined display type paints nothing in `color` - its ink is the stroke. Skipping
    // it would leave the single most fragile element on the cover ungraded.
    const strokeW = parseFloat(r.stroke || "0");
    if ((!col || col.a === 0) && strokeW > 0) col = { r: 255, g: 255, b: 255, a: 1 };
    if (!col || col.a === 0) continue;
    // sample the exact band the glyphs occupy, at 2x
    const box = { left: r.x * 2, top: r.y * 2, width: Math.min(r.w * 2, 2160 - r.x * 2), height: Math.min(r.h * 2, 3840 - r.y * 2) };
    if (box.width < 2 || box.height < 2) continue;
    const { data, info } = await img.clone().extract(box).raw().toBuffer({ resolveWithObject: true });
    const ch = info.channels;
    // worst case = brightest 8x8 patch anywhere under the glyph band
    const px = new Float64Array(info.width * info.height);
    for (let p = 0, k = 0; p < data.length; p += ch, k++) px[k] = L(data[p], data[p + 1], data[p + 2]);
    const BS = 8; let worst = 0;
    for (let by = 0; by + BS <= info.height; by += BS)
      for (let bx = 0; bx + BS <= info.width; bx += BS) {
        let s = 0;
        for (let y = by; y < by + BS; y++) for (let x = bx; x < bx + BS; x++) s += px[y * info.width + x];
        worst = Math.max(worst, s / (BS * BS));
      }
    if (!worst && !px.length) continue;
    // composite the ink over that background at its own alpha
    const bg255 = 255 * ((worst <= 0.0031308) ? worst * 12.92 : 1.055 * worst ** (1 / 2.4) - 0.055);
    const ink = L(
      col.r * col.a + bg255 * (1 - col.a),
      col.g * col.a + bg255 * (1 - col.a),
      col.b * col.a + bg255 * (1 - col.a),
    );
    const cr = ratio(ink, worst);
    const large = (r.size >= 24 && parseInt(r.weight) >= 700) || r.size >= 32;
    const bar = large ? 3 : 4.5;
    checked++;
    if (cr < bar) fails.push({ slide: i + 1, ...r, worstBg: worst.toFixed(3), cr: cr.toFixed(2), bar });
  }
}

console.log(`checked ${checked} text nodes across ${rects.length} slides`);
if (!fails.length) console.log("PASS - every text node clears WCAG AA against the brightest pixels beneath it.");
else {
  console.log(`\n${fails.length} FAIL:`);
  for (const f of fails) console.log(`  s${f.slide} ${f.size}px/${f.weight} "${f.text}" -> ${f.cr}:1 (needs ${f.bar}:1), bg ${f.worstBg}`);
}
