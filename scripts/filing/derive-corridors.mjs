// Derives the sellable corridor catalog for one residence from the dataset.
//
// Pure: callers pass the data in, nothing here touches a database or the
// network, so the same derivation runs in the seed script, its --dry-run, and
// the tests.
//
// What "derived" means, step by step, so a price in the app can always be
// traced back to a line in data/:
//
//   1. ACCESS. dataset.passportAccess[<residence>] is the edge list the site's
//      own passport pages use (src/lib/compute-core.ts). Only levels where the
//      applicant applies ONLINE before travel can be a filing product: eta,
//      e_visa, and visa_on_arrival when the destination runs an online
//      pre-application (e-VOA or an e-visa). visa_free needs nothing; a visa
//      with no edge needs an embassy, which is not this catalog.
//      The residence is used as the nationality here. Corridors are keyed on
//      residence, and at launch the catalog is "Indian residents"; the access
//      and fee data are per nationality, so this assumes Indian nationals. A
//      non-Indian resident of India picks the same corridor and the operator
//      checks eligibility before filing.
//   2. PRODUCT. From dataset.destinationVisaTypes[dest], the online tourist
//      type whose name matches the access level (an eTA for eta, an e-visa
//      for e_visa, an e-VOA for visa_on_arrival), preferring single entry and
//      the plain product over multi-year, express or group variants.
//   3. GOVERNMENT FEE, from src/data/visa-fees.json, in this order:
//        a. a fee variation published for this nationality. If it names a
//           different KIND of visa (e.g. "Indians apply through VFS"), the
//           online route is not the one this nationality uses: CLOSED.
//        b. the cheapest plain fee row of the matching kind (transit,
//           business, multi-year, child and express rows excluded).
//        c. the visa type's own fee_usd.
//      Converted to INR with the repo FX snapshot (src/data/fx-rates.json,
//      USD-based rates) and rounded UP to the next Rs 10, so the quote never
//      falls short of the real fee because of a rounding direction.
//      No fee anywhere = CLOSED with a reason. Zero is a real price (some ETAs
//      are free) and is kept as zero.
//   4. DOCUMENTS. Passport bio page and photograph always. When the VFS
//      checklist for this corridor (data/vfs/<res>-<dest>.json, tourist type)
//      names other documents, they are added as OPTIONAL: that checklist is for
//      the visa centre route, so it tells us what may be asked, not what the
//      online form demands.

import { visaSpec } from "../../src/lib/filing/visa-specs.mjs";

const LEVEL_CHANNEL = { eta: "eta", e_visa: "e_visa", visa_on_arrival: "e_visa" };

const FEE_KINDS = {
  eta: ["eta"],
  e_visa: ["e_visa"],
  visa_on_arrival: ["visa_on_arrival", "e_visa"],
};

const TYPE_PREFERENCE = {
  eta: /\beta\b|electronic travel|pre-?arrival|authori[sz]ation/i,
  e_visa: /e-?visa|electronic visa/i,
  visa_on_arrival: /e-?voa|on arrival|e-?visa/i,
};

/** Variants that are not the plain tourist product a first-time traveller buys.
 *  `\bsponsored` so "Unsponsored" (the plain Omani e-visa) is not caught. */
const VARIANTS =
  "multiple|multi-?entry|double|one year|five year|\\d+\\s*-?\\s*years?|group|express|urgent|priority|extension|gcc resident|\\bsponsored|more than|emergency|religious|child|under \\d+|minor|student|free-of-charge|exempt|on-arrival application|referral|long stay";
const NOT_PLAIN = new RegExp(`${VARIANTS}|transit|business`, "i");

/** A fee row that is about tourism may still MENTION business or transit
 *  ("e-VOA - tourism, business meeting, transit"); only rows that are not
 *  about tourism are excluded for those words. */
const TOURISM = /tour(ism|ist)|visit|holiday/i;
const NOT_PLAIN_TOURISM = new RegExp(VARIANTS, "i");
const isPlain = (name) => !(TOURISM.test(name) ? NOT_PLAIN_TOURISM : NOT_PLAIN).test(name);

/** The kinds a traveller applies for online before travel. A nationality
 *  variation of any of these is the same route (data sources label a free
 *  Sri Lankan ETA as "e_visa"); a variation naming any OTHER kind (an embassy
 *  tourist_visa) means this nationality does not use the online route. */
const ONLINE_KINDS = ["eta", "e_visa", "visa_on_arrival"];

const LABEL = { eta: "eTA", e_visa: "e-Visa", visa_on_arrival: "e-Visa on arrival" };
const SLUG = { eta: "eta", e_visa: "evisa", visa_on_arrival: "evoa" };

export const BASE_DOCUMENTS = [
  {
    kind: "passport_bio_page",
    label: "Passport bio page",
    required: true,
    help: "The page with your photo and details, in colour, all four corners visible.",
  },
  {
    kind: "photograph",
    label: "Photo",
    required: true,
    help: "A recent photo of your face on a plain white background.",
  },
];

/** Keyword -> document kind, for the VFS checklist prose. Conservative on
 *  purpose: a missed document costs an operator request, an invented one costs
 *  every applicant an upload nobody asked for. */
const VFS_DOCUMENTS = [
  [/bank statement/i, "bank_statement", "Bank statement"],
  [/(return|onward)[^.\n]{0,30}(ticket|booking|itinerary)|flight (ticket|booking|itinerary|reservation)/i, "flight_ticket", "Return or onward flight booking"],
  [/hotel|accommodation/i, "accommodation_proof", "Hotel booking or where you will stay"],
  [/income tax return|\bITR\b/i, "income_tax_returns", "Income tax returns"],
  [/cover(ing)? letter/i, "cover_letter", "Cover letter"],
  [/invitation letter|letter of invitation/i, "invitation_letter", "Invitation letter"],
];

const OPTIONAL_HELP = "On the official checklist for this country. Add it if you have it.";

function pickType(types, level) {
  const online = types.filter((t) => t.online && t.category === "tourist");
  if (!online.length) return null;
  const preferred = online.filter((t) => TYPE_PREFERENCE[level].test(t.name));
  const pool = preferred.length ? preferred : online;
  const plain = pool.filter((t) => isPlain(t.name));
  const ranked = (plain.length ? plain : pool).slice().sort((a, b) => {
    const single = (t) => (t.entries === "single" ? 0 : 1);
    return single(a) - single(b);
  });
  return ranked[0];
}

/** INR paise, rounded up to the next Rs 10. Null when there is no rate. */
export function toInrMinor(amount, currency, rates) {
  if (amount == null || !currency) return null;
  if (amount === 0) return 0;
  const inr = currency === "INR" ? amount : (rates[currency] ? (amount / rates[currency]) * rates.INR : null);
  if (inr == null || !Number.isFinite(inr)) return null;
  // The epsilon absorbs float noise (2700.0000000001 must stay Rs 2,700).
  return Math.ceil(inr / 10 - 1e-9) * 10 * 100;
}

function govtFee({ fees, rates, dest, level, type, nationality }) {
  const kinds = FEE_KINDS[level];
  const d = fees[dest];
  const variation = d?.variations?.find((v) => v.nationalities?.includes(nationality));
  if (variation) {
    if (variation.kind && !ONLINE_KINDS.includes(variation.kind)) {
      return {
        closedReason: `Fees for ${nationality} nationals follow a different route (${variation.kind}): ${String(variation.note).slice(0, 160)}`,
      };
    }
    if (variation.amount != null && variation.currency) {
      return {
        amount: variation.amount,
        currency: variation.currency,
        from: "variation",
        note: String(variation.note ?? "").slice(0, 300),
        sourceUrl: variation.source_url ?? null,
        addons: variation.mandatory_addons ?? [],
      };
    }
  }
  const applies = (f) => !f.applies_nationalities || f.applies_nationalities.includes(nationality);
  for (const kind of kinds) {
    const rows = (d?.fees ?? []).filter(
      (f) =>
        f.kind === kind &&
        f.amount != null &&
        f.currency &&
        applies(f) &&
        (f.applies ?? "").trim().toLowerCase() !== "none" &&
        !/^not?\s/i.test(f.name) &&
        isPlain(f.name),
    );
    if (!rows.length) continue;
    // Prefer the row for the product's own length of stay ("30 Day"), so the
    // quoted fee is for the visa described, then the cheapest plain row.
    const stay = type.max_stay_days;
    const sameStay = stay ? rows.filter((f) => new RegExp(`\\b${stay}[- ]?days?\\b`, "i").test(f.name)) : [];
    const usd = (f) => (f.currency === "USD" ? f.amount : f.amount / (rates[f.currency] ?? Infinity));
    const row = (sameStay.length ? sameStay : rows).slice().sort((a, b) => usd(a) - usd(b))[0];
    return {
      amount: row.amount,
      currency: row.currency,
      from: "fee_schedule",
      note: row.name,
      sourceUrl: row.source_url ?? null,
      rowName: row.name,
      // Costs the official portal adds on top of the visa fee for every
      // applicant (Georgia's DuVerify identity check, for example). We pay them
      // when we file, so the quoted government fee must include them.
      addons: row.mandatory_addons ?? [],
    };
  }
  if (type.fee_usd != null) {
    return { amount: type.fee_usd, currency: "USD", from: "visa_type", note: type.name, sourceUrl: type.official_url ?? null };
  }
  return { closedReason: "Government fee unknown: no published amount in the fee data" };
}

function vfsDocuments(vfs) {
  const tourist = vfs?.visa_types?.find((t) => t.category === "tourist" && t.documents_required);
  if (!tourist) return [];
  const text = String(tourist.documents_required);
  return VFS_DOCUMENTS.filter(([re]) => re.test(text)).map(([, kind, label]) => ({
    kind,
    label,
    required: false,
    help: OPTIONAL_HELP,
  }));
}

function entriesOf(rowName, type) {
  if (rowName && /multiple|multi-?entry/i.test(rowName)) return "multiple";
  if (rowName && /single/i.test(rowName)) return "single";
  if (type.entries === "single") return "single";
  if (type.entries === "multiple" || type.entries === "double") return "multiple";
  return null;
}

/** Published visas that are NOT a separate product a traveller picks for
 *  their own trip: schemes for other residents or groups, regional visas,
 *  letters bought from an agent, and emergency/referral routes. */
const NOT_A_CHOICE =
  /group|gcc resident|\bsponsored|emergency|referral|taiwan|joint|kaza|east african|social|cultural|workshop|conference|studies|facilitation|travel pass|pre-?approved|letter|\bpaid\b/i;

/**
 * The OTHER visas a traveller could pick at this destination besides the
 * plain product: a longer stay, more entries, or a business visa. Each is a
 * separate product with its own price, so the app can ask "how long is your
 * trip?" and offer what fits. Only online tourist and business types with a
 * stated stay and a published fee; one per (purpose, stay, entries).
 */
function variantTypes(types, primary) {
  const key = (t) => `${t.category}|${t.max_stay_days}|${normEntries(t.entries)}`;
  const seen = new Set([key(primary)]);
  const out = [];
  for (const t of types) {
    if (t === primary || !t.online) continue;
    if (!["tourist", "business"].includes(t.category)) continue;
    if (!t.max_stay_days || t.fee_usd == null) continue;
    if (NOT_A_CHOICE.test(t.name)) continue;
    const k = key(t);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(t);
  }
  return out;
}

function normEntries(e) {
  if (e === "multiple" || e === "double") return "multiple";
  if (e === "single") return "single";
  return null;
}

export const BUSINESS_DOCUMENTS = [
  {
    kind: "invitation_letter",
    label: "Business invitation letter",
    required: true,
    help: "From the company you are visiting, on its letterhead, naming you and the dates.",
  },
];

/**
 * @param {object} input
 * @param {object} input.dataset  src/data/dataset.json
 * @param {object} input.fees     src/data/visa-fees.json
 * @param {{rates: Record<string, number>, date: string}} input.fx  src/data/fx-rates.json
 * @param {object} input.config   scripts/filing/launch-corridors.json
 * @param {(dest: string) => object | null} input.vfsFor  the VFS corridor file, if any
 * @returns {{corridors: object[], skipped: {dest: string, level: string, reason: string}[]}}
 */
export function deriveCorridors({ dataset, fees, fx, config, vfsFor }) {
  const residence = config.residence;
  const names = new Map(dataset.allCountries.map((c) => [c.iso3, c.name]));
  const open = new Set(config.open ?? []);
  const closed = config.closed ?? {};
  const corridors = [];
  const skipped = [];

  for (const edge of dataset.passportAccess[residence] ?? []) {
    const channel = LEVEL_CHANNEL[edge.level];
    if (!channel) continue;
    const dest = edge.dest;
    const type = pickType(dataset.destinationVisaTypes[dest] ?? [], edge.level);
    if (!type) {
      skipped.push({ dest, level: edge.level, reason: "no online tourist application in the data" });
      continue;
    }

    const fee = govtFee({ fees, rates: fx.rates, dest, level: edge.level, type, nationality: residence });
    const baseMinor = fee.closedReason ? null : toInrMinor(fee.amount, fee.currency, fx.rates);
    const addonMinors = (fee.addons ?? []).map((a) => toInrMinor(a.amount, a.currency, fx.rates));
    const govtFeeMinor =
      baseMinor == null || addonMinors.some((m) => m == null)
        ? null
        : addonMinors.reduce((sum, m) => sum + m, baseMinor);
    const serviceFeeMinor = config.serviceFeeMinorByChannel?.[channel] ?? null;

    const maxStay = type.max_stay_days ?? edge.maxStayDays ?? null;
    const entries = entriesOf(fee.rowName, type);
    const min = type.processing_days_min ?? null;
    const max = type.processing_days_max ?? null;
    const p50 = min != null && max != null ? Math.round((min + max) / 2) : (max ?? min);

    const name = names.get(dest) ?? dest;
    const displayName = [
      `${name} ${LABEL[edge.level]}`,
      maxStay ? `${maxStay} days` : null,
      entries ? `${entries} entry` : null,
    ]
      .filter(Boolean)
      .join(", ");
    const productId = [dest.toLowerCase(), SLUG[edge.level], maxStay ? `${maxStay}d` : null, entries]
      .filter(Boolean)
      .join("-");

    const seen = new Set(BASE_DOCUMENTS.map((d) => d.kind));
    const documents = [
      ...BASE_DOCUMENTS,
      ...vfsDocuments(vfsFor(dest)).filter((d) => !seen.has(d.kind) && seen.add(d.kind)),
    ];

    let closedReason = null;
    if (closed[dest]) closedReason = closed[dest];
    else if (fee.closedReason) closedReason = fee.closedReason;
    else if (govtFeeMinor == null) closedReason = `No FX rate for ${fee.currency} in the ${fx.date} snapshot`;
    // A free visa on arrival means there is nothing to apply for in advance;
    // selling an online pre-application for it would be selling nothing.
    else if (edge.level === "visa_on_arrival" && govtFeeMinor === 0) {
      closedReason = `Visa on arrival is free for ${residence} nationals; nothing to file in advance`;
    }
    else if (serviceFeeMinor == null) closedReason = `No service fee set for the ${channel} channel`;
    else if (!open.has(dest)) closedReason = "Not in the launch list";

    corridors.push({
      residence_iso3: residence,
      destination_iso3: dest,
      destination_name: name,
      visa_product_id: productId,
      visa_type: type.name,
      display_name: displayName,
      channel,
      govt_fee_minor: govtFeeMinor ?? 0,
      service_fee_minor: serviceFeeMinor ?? 0,
      currency: config.currency ?? "INR",
      // We collect the government fee and pay the portal ourselves (the
      // Atlys model), so the checkout charges it: see the payments slice.
      govt_fee_paid_by: "earthvisa",
      processing_days_min: min,
      processing_days_max: max,
      processing_days_p50: p50 ?? null,
      max_stay_days: maxStay,
      validity_days: type.validity_days ?? null,
      entries,
      documents,
      is_open: closedReason === null,
      closed_reason: closedReason,
      source: {
        access: { level: edge.level, sourceUrl: edge.sourceUrl, official: edge.sourceOfficial },
        visaType: { name: type.name, officialUrl: type.official_url ?? null },
        govtFee: fee.closedReason
          ? { unknown: true, reason: fee.closedReason }
          : {
              amount: fee.amount,
              currency: fee.currency,
              from: fee.from,
              note: fee.note,
              sourceUrl: fee.sourceUrl,
              addons: fee.addons?.length ? fee.addons : undefined,
              fxDate: fx.date,
              fxRate: fee.currency === "INR" ? 1 : (fx.rates[fee.currency] ? fx.rates.INR / fx.rates[fee.currency] : null),
            },
        datasetUpdated: dataset.meta?.lastUpdated ?? null,
      },
    });
  }

  // Variants are derived after the primary products so each can reuse its
  // destination's access edge, documents and closing rules.
  for (const primary of corridors.slice()) {
    const dest = primary.destination_iso3;
    const edge = (dataset.passportAccess[residence] ?? []).find((e) => e.dest === dest);
    const types = dataset.destinationVisaTypes[dest] ?? [];
    const primaryType = types.find((t) => t.name === primary.visa_type);
    if (!edge || !primaryType) continue;
    // A nationality whose fees follow a different (embassy) route gets no
    // online variants either.
    if (primary.source.govtFee.unknown && /different route/.test(primary.source.govtFee.reason ?? "")) continue;
    for (const type of variantTypes(types, primaryType)) {
      const business = type.category === "business";
      // A tourist variant of the SAME visa (a longer Madagascar e-visa) keeps
      // the plain product's name and channel so the app shows it as another
      // length of one visa, not as a different visa.
      const sameVisa = !business && TYPE_PREFERENCE[edge.level].test(type.name);
      const isEta = sameVisa ? primary.channel === "eta" && edge.level === "eta" : TYPE_PREFERENCE.eta.test(type.name);
      const channel = sameVisa ? primary.channel : isEta ? "eta" : "e_visa";
      // Costs the portal adds for every applicant (Georgia's identity check)
      // apply to every visa filed there, not only the plain one.
      const addons = primary.source.govtFee.addons ?? [];
      const baseMinor = toInrMinor(type.fee_usd, "USD", fx.rates);
      const addonMinors = addons.map((a) => toInrMinor(a.amount, a.currency, fx.rates));
      const govtFeeMinor =
        baseMinor == null || addonMinors.some((m) => m == null)
          ? null
          : addonMinors.reduce((sum, m) => sum + m, baseMinor);
      const serviceFeeMinor = config.serviceFeeMinorByChannel?.[channel] ?? null;
      const maxStay = type.max_stay_days;
      const entries = normEntries(type.entries);
      const min = type.processing_days_min ?? null;
      const max = type.processing_days_max ?? null;
      const p50 = min != null && max != null ? Math.round((min + max) / 2) : (max ?? min);
      const kindLabel = business
        ? (isEta ? "Business eTA" : "Business e-Visa")
        : sameVisa ? LABEL[edge.level] : (isEta ? "eTA" : "e-Visa");
      const slug = sameVisa ? SLUG[edge.level] : isEta ? "eta" : "evisa";
      const displayName = [
        `${primary.destination_name} ${kindLabel}`,
        `${maxStay} days`,
        entries ? `${entries} entry` : null,
      ].filter(Boolean).join(", ");
      const productId = [dest.toLowerCase(), business ? "biz" : null, slug, `${maxStay}d`, entries]
        .filter(Boolean)
        .join("-");
      if (corridors.some((c) => c.destination_iso3 === dest && c.visa_product_id === productId)) continue;
      const documents = business
        ? [...BASE_DOCUMENTS, ...BUSINESS_DOCUMENTS]
        : primary.documents;

      let closedReason = null;
      if (closed[dest]) closedReason = closed[dest];
      else if (govtFeeMinor == null) closedReason = `No FX rate for USD in the ${fx.date} snapshot`;
      else if (serviceFeeMinor == null) closedReason = `No service fee set for the ${channel} channel`;
      else if (!open.has(dest)) closedReason = "Not in the launch list";

      corridors.push({
        ...primary,
        visa_product_id: productId,
        visa_type: type.name,
        display_name: displayName,
        channel,
        govt_fee_minor: govtFeeMinor ?? 0,
        service_fee_minor: serviceFeeMinor ?? 0,
        processing_days_min: min,
        processing_days_max: max,
        processing_days_p50: p50 ?? null,
        max_stay_days: maxStay,
        validity_days: type.validity_days ?? null,
        entries,
        documents,
        is_open: closedReason === null,
        closed_reason: closedReason,
        source: {
          ...primary.source,
          visaType: { name: type.name, officialUrl: type.official_url ?? null, variantOf: primary.visa_product_id },
          govtFee: {
            amount: type.fee_usd,
            currency: "USD",
            from: "visa_type",
            note: type.name,
            sourceUrl: type.official_url ?? null,
            addons: addons.length ? addons : undefined,
            fxDate: fx.date,
            fxRate: fx.rates.USD ? fx.rates.INR / fx.rates.USD : null,
          },
        },
      });
    }
  }

  for (const c of corridors) {
    // 5. What the official portal really asks for (src/lib/filing/visa-specs.mjs)
    //    replaces the VFS guess, for every destination that has been read.
    const spec = visaSpec(c.destination_iso3, c.visa_product_id);
    if (spec?.documents) c.documents = spec.documents;
    // 6. A product the dataset described wrongly (Indonesia's D1 is a 1 year
    //    visa, not 60 days) is corrected to what the portal sells
    //    (config.productFixes).
    const fix = config.productFixes?.[c.visa_product_id];
    if (fix) {
      for (const k of ["display_name", "visa_type", "max_stay_days", "validity_days", "entries",
        "processing_days_min", "processing_days_max", "govt_fee_paid_by"]) {
        if (k in fix) c[k] = fix[k];
      }
      if ("processing_days_min" in fix || "processing_days_max" in fix) {
        const lo = c.processing_days_min, hi = c.processing_days_max;
        c.processing_days_p50 = lo != null && hi != null ? Math.round((lo + hi) / 2) : (hi ?? lo);
      }
      if (fix.fee) {
        const minor = toInrMinor(fix.fee.amount, fix.fee.currency, fx.rates);
        if (minor == null) throw new Error(`productFixes ${c.visa_product_id}: no FX rate for ${fix.fee.currency}`);
        c.govt_fee_minor = minor;
        c.source = {
          ...c.source,
          visaType: { ...c.source.visaType, name: c.visa_type },
          govtFee: {
            amount: fix.fee.amount,
            currency: fix.fee.currency,
            from: "productFixes",
            note: c.visa_type,
            sourceUrl: c.source.visaType?.officialUrl ?? null,
            fxDate: fx.date,
            fxRate: fx.rates[fix.fee.currency] ? fx.rates.INR / fx.rates[fix.fee.currency] : null,
          },
        };
      }
      c.source = { ...c.source, fixed: true };
    }
    // 7. A product the portal does not offer this nationality at all is held
    //    back by id (config.closedProducts).
    const held = config.closedProducts?.[c.visa_product_id];
    if (held && c.is_open) {
      c.is_open = false;
      c.closed_reason = held;
    }
  }

  corridors.sort((a, b) => Number(b.is_open) - Number(a.is_open) || a.display_name.localeCompare(b.display_name));
  return { corridors, skipped };
}
