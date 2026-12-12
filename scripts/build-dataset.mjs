// Reads data/countries/*.json (crawl output) and builds src/data/dataset.json:
//  - cleans each country record
//  - resolves visa-policy nationality strings -> iso3 (alias + regional-group expansion)
//  - inverts the matrix: per passport, where can it go and at what access level
//  - flattens CBI / RBI / fast-track programs into global lists
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";
import {
  restrictedPassportTypes,
  isExplicitAnyNat,
  negationInfo,
  visaRequiredIso3,
  NEG_CLAUSE_RE,
  GEO_RESTRICTED_RE,
  NON_OPERATIONAL_RE,
} from "./lib/negation-parsers.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const COUNTRIES_DIR = join(ROOT, "data", "countries");
const LIST_PATH = join(ROOT, "data", "countries.json");
const OUT_DIR = join(ROOT, "src", "data");
const OUT_PATH = join(OUT_DIR, "dataset.json");

const masterList = JSON.parse(readFileSync(LIST_PATH, "utf8"));
const byIso3 = new Map(masterList.map((c) => [c.iso3, c]));

// ---- name -> iso3 resolution -----------------------------------------------
const strip = (s) =>
  (s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const nameToIso3 = new Map();
for (const c of masterList) {
  nameToIso3.set(strip(c.name), c.iso3);
  nameToIso3.set(strip(c.iso2), c.iso3);
  nameToIso3.set(strip(c.iso3), c.iso3);
}
const ALIASES = {
  "united states of america": "USA", usa: "USA", "u s a": "USA", america: "USA", "u s": "USA",
  "united kingdom": "GBR", uk: "GBR", "great britain": "GBR", britain: "GBR", "u k": "GBR",
  "republic of korea": "KOR", "korea republic of": "KOR", "south korea": "KOR", "korea south": "KOR",
  "democratic people s republic of korea": "PRK", dprk: "PRK", "north korea": "PRK", "korea north": "PRK",
  "russian federation": "RUS", "czech republic": "CZE", czechia: "CZE",
  "united arab emirates": "ARE", uae: "ARE",
  "ivory coast": "CIV", "cote d ivoire": "CIV",
  "cape verde": "CPV", "cabo verde": "CPV", burma: "MMR",
  "holy see": "VAT", vatican: "VAT", "vatican city": "VAT",
  palestinian: "PSE", "palestinian territories": "PSE", "state of palestine": "PSE",
  "hong kong sar": "HKG", "hong kong sar china": "HKG", hongkong: "HKG",
  macao: "MAC", "chinese taipei": "TWN",
  swaziland: "SWZ", "kingdom of eswatini": "SWZ", "east timor": "TLS",
  "st kitts and nevis": "KNA", "st lucia": "LCA", "st vincent and the grenadines": "VCT",
  "republic of the congo": "COG", "congo brazzaville": "COG", congo: "COG",
  "democratic republic of the congo": "COD", "congo kinshasa": "COD", "dr congo": "COD", drc: "COD",
  "lao pdr": "LAO", "lao people s democratic republic": "LAO",
  "syrian arab republic": "SYR", "brunei darussalam": "BRN",
  "republic of moldova": "MDA", "united republic of tanzania": "TZA",
  "plurinational state of bolivia": "BOL", "bolivarian republic of venezuela": "VEN",
  "islamic republic of iran": "IRN", "federated states of micronesia": "FSM",
  "sao tome and principe": "STP", "the gambia": "GMB", "kyrgyz republic": "KGZ",
  "slovak republic": "SVK", "republic of north macedonia": "MKD", macedonia: "MKD",
  "turkiye": "TUR", "republic of turkey": "TUR",
  israeli: "ISR", chinese: "CHN", taiwanese: "TWN",
  // SAR / long-form / comma-inverted variants that appear as free-text nationality
  // labels but carry no structured iso3 - without these the passport loses reach
  // (Macau) or a single-nationality diplomatic waiver leaks to every passport.
  macau: "MAC", "macao sar": "MAC", "macau sar": "MAC",
  "hong kong": "HKG",
  "peoples republic of china": "CHN", "people s republic of china": "CHN",
  "republic of china": "TWN", "republic of china taiwan": "TWN",
  "republic of india": "IND", "republic of cuba": "CUB",
  "viet nam": "VNM", "socialist republic of vietnam": "VNM",
  "dpr korea": "PRK", "korea democratic people s republic of korea": "PRK",
  "korea republic of korea": "KOR",
  "republic of congo": "COG", "congo republic of the": "COG", "congo republic of": "COG",
  "democratic republic of congo": "COD", "congo democratic republic of the": "COD",
  "sao tome principe": "STP",
  "bosnia herzegovina": "BIH", "maldive islands": "MDV",
};
for (const [k, v] of Object.entries(ALIASES)) nameToIso3.set(strip(k), v);

// Resolve SAR / "of China" / "Special Administrative Region" / parenthetical
// variants of Hong Kong & Macao (and similar long-form labels) that the flat
// alias table can't enumerate combinatorially. Runs only as a FALLBACK after the
// direct lookups, so it can never override a structured match. Returns iso3 or null.
function normalizedLookup(label) {
  const noParens = strip(String(label).replace(/\([^)]*\)/g, " "));
  if (noParens && nameToIso3.has(noParens)) return nameToIso3.get(noParens);
  const base = noParens || strip(label);
  const s = base
    .replace(/\bspecial administrative region\b/g, " ")
    .replace(/\bsar\b/g, " ")
    .replace(/\bprc\b/g, " ")
    .replace(/\bof china\b/g, " ")
    .replace(/\bchina\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (s && s !== base && nameToIso3.has(s)) return nameToIso3.get(s);
  return null;
}

// ---- regional groups (iso3 lists) ------------------------------------------
const GROUPS = {
  EU: ["AUT","BEL","BGR","HRV","CYP","CZE","DNK","EST","FIN","FRA","DEU","GRC","HUN","IRL","ITA","LVA","LTU","LUX","MLT","NLD","POL","PRT","ROU","SVK","SVN","ESP","SWE"],
  EFTA: ["ISL","LIE","NOR","CHE"],
  GCC: ["BHR","KWT","OMN","QAT","SAU","ARE"],
  CARICOM: ["ATG","BHS","BRB","BLZ","DMA","GRD","GUY","HTI","JAM","KNA","LCA","VCT","SUR","TTO"],
  OECS: ["ATG","DMA","GRD","KNA","LCA","VCT"],
  ECOWAS: ["BEN","BFA","CPV","CIV","GMB","GHA","GIN","GNB","LBR","MLI","NER","NGA","SEN","SLE","TGO"],
  ASEAN: ["BRN","KHM","IDN","LAO","MYS","MMR","PHL","SGP","THA","VNM"],
  MERCOSUR: ["ARG","BRA","PRY","URY","BOL"],
  ANDEAN: ["BOL","COL","ECU","PER"],
  CIS: ["ARM","AZE","BLR","KAZ","KGZ","MDA","RUS","TJK","TKM","UZB"],
  CTA: ["GBR","IRL"],
  TRANS_TASMAN: ["AUS","NZL"],
  EAC: ["BDI","COD","KEN","RWA","SSD","TZA","UGA","SOM"],
};
GROUPS.EEA = [...GROUPS.EU, "ISL", "LIE", "NOR"];
GROUPS.SCHENGEN = [...GROUPS.EU.filter((c) => !["IRL","CYP"].includes(c)), "ISL","LIE","NOR","CHE"];
const GROUP_LABELS = {
  EU: "European Union", EEA: "European Economic Area", EFTA: "EFTA", SCHENGEN: "Schengen Area",
  GCC: "Gulf Cooperation Council", CARICOM: "CARICOM", OECS: "Org. of Eastern Caribbean States",
  ECOWAS: "ECOWAS (West Africa)", ASEAN: "ASEAN", MERCOSUR: "Mercosur", ANDEAN: "Andean Community",
  CIS: "Commonwealth of Independent States", CTA: "Common Travel Area (UK - Ireland)",
  TRANS_TASMAN: "Trans-Tasman (AU - NZ)", EAC: "East African Community",
};

// Extra regional blocs used ONLY to expand visa-policy nationality labels (not shipped as
// "freedom of movement", since most are trade blocs without settlement rights).
const EXPANSION_ONLY = {
  // Commonwealth of Nations (56 members, 2026) and the Organisation of American
  // States - both appear as nationality labels in Caribbean visa policies
  // (KNA, TZA). NOT the Commonwealth of Independent States (CIS above), whose
  // matcher runs first in labelToGroup.
  COMMONWEALTH: ["ATG","AUS","BHS","BGD","BRB","BLZ","BWA","BRN","CMR","CAN","CYP","DMA","SWZ","FJI","GAB","GMB","GHA","GRD","GUY","IND","JAM","KEN","KIR","LSO","MWI","MYS","MDV","MLT","MUS","MOZ","NAM","NRU","NZL","NGA","PAK","PNG","RWA","WSM","SYC","SLE","SGP","SLB","ZAF","LKA","KNA","LCA","VCT","TZA","TGO","TON","TTO","TUV","UGA","GBR","VUT","ZMB"],
  OAS: ["ATG","ARG","BHS","BRB","BLZ","BOL","BRA","CAN","CHL","COL","CRI","CUB","DMA","DOM","ECU","SLV","GRD","GTM","GUY","HTI","HND","JAM","MEX","NIC","PAN","PRY","PER","KNA","LCA","VCT","SUR","TTO","USA","URY","VEN"],
  SAARC: ["AFG","BGD","BTN","IND","MDV","NPL","PAK","LKA"],
  COMESA: ["BDI","COM","COD","DJI","EGY","ERI","SWZ","ETH","KEN","LBY","MDG","MWI","MUS","RWA","SYC","SOM","SDN","TUN","UGA","ZMB","ZWE"],
  SADC: ["AGO","BWA","COD","SWZ","LSO","MWI","MOZ","MUS","NAM","ZAF","SYC","TZA","ZMB","ZWE","MDG","COM"],
  ECCAS: ["AGO","BDI","CMR","CAF","TCD","COD","COG","GNQ","GAB","RWA","STP"],
  CEMAC: ["CMR","CAF","TCD","COG","GNQ","GAB"],
  WAEMU: ["BEN","BFA","CIV","GNB","MLI","NER","SEN","TGO"],
  SACU: ["BWA","SWZ","LSO","NAM","ZAF"],
};
const ALL_ISO3 = masterList.map((c) => c.iso3);

// match a free-text nationality label to a regional group, returns iso3[] or null
function labelToGroup(label) {
  const s = strip(label);
  const has = (...words) => words.some((w) => s.includes(w));
  // "all nationalities / all countries / any nationality / all visitors" -> every passport
  if (
    /\ball (nationalit|countr|passport|visitor|foreign national|traveler|traveller)/.test(s) ||
    /\b(any|every|each) (nationalit|countr|passport)/.test(s) ||
    s === "all" || s === "worldwide" || s.includes("all other nationalit")
  ) {
    return ALL_ISO3;
  }
  if (has("european union", "eu citizen", "eu national", "eu member", "schengen")) {
    if (has("schengen")) return GROUPS.SCHENGEN;
    if (has("eea", "european economic")) return GROUPS.EEA;
    return GROUPS.EU;
  }
  if (has("eea", "european economic")) return GROUPS.EEA;
  if (has("efta")) return GROUPS.EFTA;
  if (has("gcc", "gulf cooperation", "gulf countries")) return GROUPS.GCC;
  if (has("caricom")) return GROUPS.CARICOM;
  if (has("oecs", "eastern caribbean")) return GROUPS.OECS;
  if (has("ecowas")) return GROUPS.ECOWAS;
  if (has("asean")) return GROUPS.ASEAN;
  if (has("mercosur")) return GROUPS.MERCOSUR;
  if (has("andean")) return GROUPS.ANDEAN;
  if (has("cis countries", "commonwealth of independent")) return GROUPS.CIS;
  if (has("east african community", "eac member", "eac partner")) return GROUPS.EAC;
  // after the CIS check so "Commonwealth of Independent States" never lands here
  if (has("commonwealth")) return EXPANSION_ONLY.COMMONWEALTH;
  if (has("organisation of american states", "organization of american states", "oas member")) return EXPANSION_ONLY.OAS;
  if (has("saarc")) return EXPANSION_ONLY.SAARC;
  if (has("comesa")) return EXPANSION_ONLY.COMESA;
  if (has("sadc", "southern african development")) return EXPANSION_ONLY.SADC;
  if (has("cemac")) return EXPANSION_ONLY.CEMAC;
  if (has("eccas", "central african states")) return EXPANSION_ONLY.ECCAS;
  if (has("waemu", "uemoa", "west african economic")) return EXPANSION_ONLY.WAEMU;
  if (has("sacu", "southern african customs")) return EXPANSION_ONLY.SACU;
  return null;
}

// ---- conditional access: held third-country credentials, special status, passport-type waivers ---
// The credential catalog is DATA-DRIVEN: every (issuer, kind) pair found in the official rules
// becomes a selectable credential. kind ∈ visa | tr (residence permit) | pr (permanent residence).
// US-visa rules almost always say "any valid US visa", so visa classes are NOT split into chips -
// the exact accepted classes / exclusions are surfaced in each destination's note instead.
const GROUP_ORDER = ["United States", "Canada", "United Kingdom", "Schengen / Europe", "Australia / NZ", "Japan / Asia", "Gulf (GCC)", "India", "Other"];

// canonical issuer -> { code, name, group }
function normIssuer(raw) {
  const s = String(raw || "").toLowerCase().trim();
  const table = [
    [/united states|u\.?s\.?\b|america/, { code: "US", name: "United States", group: "United States" }],
    [/canada/, { code: "CA", name: "Canada", group: "Canada" }],
    [/united kingdom|britain|\buk\b/, { code: "UK", name: "United Kingdom", group: "United Kingdom" }],
    [/schengen/, { code: "SCHENGEN", name: "Schengen", group: "Schengen / Europe" }],
    [/european union|\beu\b|eea/, { code: "EU", name: "EU", group: "Schengen / Europe" }],
    [/ireland/, { code: "IE", name: "Ireland", group: "Schengen / Europe" }],
    [/switzerland|swiss/, { code: "CH", name: "Switzerland", group: "Schengen / Europe" }],
    [/cyprus/, { code: "CY", name: "Cyprus", group: "Schengen / Europe" }],
    [/romania/, { code: "RO", name: "Romania", group: "Schengen / Europe" }],
    [/bulgaria/, { code: "BG", name: "Bulgaria", group: "Schengen / Europe" }],
    [/germany/, { code: "DE", name: "Germany", group: "Schengen / Europe" }],
    [/croatia/, { code: "HR", name: "Croatia", group: "Schengen / Europe" }],
    [/australia/, { code: "AU", name: "Australia", group: "Australia / NZ" }],
    [/new zealand/, { code: "NZ", name: "New Zealand", group: "Australia / NZ" }],
    [/japan/, { code: "JP", name: "Japan", group: "Japan / Asia" }],
    [/korea/, { code: "KR", name: "South Korea", group: "Japan / Asia" }],
    [/gcc|gulf cooperation/, { code: "GCC", name: "GCC", group: "Gulf (GCC)" }],
    [/uae|united arab emirates/, { code: "UAE", name: "UAE", group: "Gulf (GCC)" }],
    [/saudi/, { code: "SA", name: "Saudi Arabia", group: "Gulf (GCC)" }],
    [/qatar/, { code: "QA", name: "Qatar", group: "Gulf (GCC)" }],
    [/\bapec\b/, { code: "APEC", name: "APEC", group: "Other" }],
    [/india/, { code: "IN", name: "India", group: "India" }],
  ];
  for (const [re, meta] of table) if (re.test(s)) return meta;
  const name = (String(raw || "Other").trim() || "Other").replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 22);
  return { code: (s.replace(/[^a-z0-9]+/g, "_").toUpperCase().slice(0, 14)) || "OTHER", name, group: "Other" };
}

// classify a credential into a kind bucket
function kindOf(type, subtype) {
  const t = String(type || "").toLowerCase();
  const sub = String(subtype || "").toLowerCase();
  // respect the explicit type first - a "visa (incl. Green Card)" rule is still a visa
  if (t === "oci") return "oci";
  if (t === "permanent_resident") return "pr";
  if (t === "residence_permit") return "tr";
  if (t === "visa") return "visa";
  if (t === "other") return "other";
  // no/ambiguous type → fall back to subtype wording
  if (/\boci\b|overseas citizen of india/.test(sub)) return "oci";
  if (/green card|permanent resident|long-term resident|\bilr\b|settle/.test(sub)) return "pr";
  if (/residence permit|residence card|residency/.test(sub)) return "tr";
  return "visa";
}

// Consolidated, COMPLETE credential catalog - one clean chip per common held credential.
// (EU member-state visas/permits all roll up to Schengen/EU; institutional permits roll to "other".)
const CRED_CATALOG = [
  { id: "US_VISA", group: "United States", short: "US visa", label: "US visa (any valid type)" },
  { id: "US_GREEN_CARD", group: "United States", short: "US Green Card", label: "US Green Card / permanent resident" },
  { id: "CA_VISA", group: "Canada", short: "Canada visa", label: "Canada visa" },
  { id: "CA_PR", group: "Canada", short: "Canada PR", label: "Canada permanent resident" },
  { id: "UK_VISA", group: "United Kingdom", short: "UK visa", label: "UK visa" },
  { id: "UK_PR", group: "United Kingdom", short: "UK PR", label: "UK ILR / settled status" },
  { id: "SCHENGEN_VISA", group: "Schengen / EU", short: "Schengen visa", label: "Schengen visa (any member state)" },
  { id: "EU_RESIDENCE", group: "Schengen / EU", short: "EU residence", label: "EU / Schengen residence permit or PR" },
  { id: "IE_VISA", group: "Ireland", short: "Ireland visa", label: "Ireland visa" },
  { id: "IE_PR", group: "Ireland", short: "Ireland residence", label: "Ireland residence permit (IRP) / Stamp 4" },
  { id: "AU_VISA", group: "Australia", short: "Australia visa", label: "Australia visa" },
  { id: "AU_PR", group: "Australia", short: "Australia PR", label: "Australia permanent resident" },
  { id: "NZ_VISA", group: "New Zealand", short: "NZ visa", label: "New Zealand visa or residence" },
  { id: "JP_VISA", group: "Japan", short: "Japan visa", label: "Japan visa or residence" },
  { id: "KR_VISA", group: "South Korea", short: "Korea visa", label: "South Korea visa or residence permit" },
  { id: "SGP_VISA", group: "Singapore", short: "Singapore visa", label: "Singapore visa or residence permit" },
  { id: "GCC_RESIDENCE", group: "Gulf (GCC)", short: "GCC residence", label: "GCC / UAE residence permit" },
  { id: "OCI", group: "India", short: "OCI card", label: "OCI card (Overseas Citizen of India)" },
  // Pacific Alliance member PRs unlock reciprocal visa-free entry between Pacific Alliance states.
  // Sources: Pacific Alliance Framework Agreement art. 10; DS N° 061-2016-RE (Peru);
  // Guatemalan IGM Acuerdo 015-2025 (Mexico visa/PR -> Guatemala entry).
  { id: "MX_VISA", group: "Mexico", short: "Mexico visa", label: "Mexico visa (any valid type)" },
  { id: "MX_PR", group: "Mexico", short: "Mexico PR", label: "Mexico permanent resident" },
  { id: "CHL_PR", group: "Chile", short: "Chile PR", label: "Chile permanent resident (Pacific Alliance)" },
  { id: "COL_PR", group: "Colombia", short: "Colombia PR", label: "Colombia permanent resident (Pacific Alliance)" },
  { id: "PER_PR", group: "Peru", short: "Peru PR", label: "Peru permanent resident (Pacific Alliance)" },
  { id: "BRA_PR", group: "Brazil", short: "Brazil PR/residence", label: "Brazil legal residence permit" },
];

// Map a structured credential {issuer,type,subtype} to ONE consolidated catalog id.
function credId(cr) {
  if (!cr) return "OTHER_CRED";
  const iss = String(cr.issuer || "").toLowerCase();
  const type = String(cr.type || "").toLowerCase();
  const sub = String(cr.subtype || "").toLowerCase();
  const isPR = type === "permanent_resident" || type === "residence_permit" ||
    /green card|permanent resident|residence permit|residence card|long-term resident|\bilr\b|settle|residency|\bpr\b/.test(sub);
  if (type === "oci" || /\boci\b|overseas citizen of india/.test(iss + " " + sub)) return "OCI";
  // A refugee/stateless travel document, laissez-passer or EU-family-member card is
  // not a VISA, even when the issuer is the US or the EU: mapping it to US_VISA /
  // SCHENGEN_VISA told every US-visa holder Belgium was visa-free (it only waives
  // US-issued refugee travel documents). Keep these off the visa chips entirely.
  if (/refugee|stateless|travel document|laissez|passport|family member of an? (eu|union)/.test(type + " " + sub)) return "OTHER_CRED";
  // The leading \b is load-bearing. Without it, `u\.?s\.?\b` matches the TAIL of
  // "cyprus", "belarus" and "mauritius" - and because this test runs before the
  // EU branch below, seven Cyprus-issued permits and two Belarusian ones were
  // being published as US visas and US green cards. That is a false-permissive
  // answer in the worst direction: it told anyone holding a US visa that it
  // opened a border which in truth only a Cyprus permit opens.
  //
  // `a?` is here because the old pattern also FAILED to match a bare "USA"
  // (the trailing "a" defeated the word boundary), which silently demoted a
  // real US credential to OTHER_CRED.
  if (/\bunited states\b|\bu\.?s\.?a?\b|\bamerica/.test(iss)) return isPR ? "US_GREEN_CARD" : "US_VISA";
  if (/canada/.test(iss)) return isPR ? "CA_PR" : "CA_VISA";
  if (/united kingdom|britain|\buk\b/.test(iss)) return isPR ? "UK_PR" : "UK_VISA";
  if (/australia/.test(iss)) return isPR ? "AU_PR" : "AU_VISA";
  if (/new zealand/.test(iss)) return "NZ_VISA";
  if (/japan/.test(iss)) return "JP_VISA";
  if (/gcc|gulf|uae|united arab emirates|saudi|qatar|bahrain|kuwait|\boman\b/.test(iss)) return "GCC_RESIDENCE";
  if (/south korea|republic of korea|\bkorea\b|\bkor\b/.test(iss)) return "KR_VISA";
  if (/singapore|\bsgp\b/.test(iss)) return "SGP_VISA";
  // Ireland and Cyprus are EU but NOT Schengen: an Irish or Cypriot national visa
  // must never surface under the "Schengen visa" chip (a Schengen-visa holder would
  // be shown rules that only an Irish visa opens). Permits still roll up to EU residence.
  if (/ireland|irish/.test(iss)) return isPR ? "IE_PR" : "IE_VISA";
  if (/cyprus/.test(iss) && !isPR) return "OTHER_CRED";
  if (/schengen|european union|\beu\b|eea|efta|switzerland|swiss|cyprus|romania|bulgaria|germany|croatia|france|spain|italy|portugal|netherland|belgium|austria|sweden|denmark|finland|norway|iceland|liechtenstein|poland|czech|hungary|greece|slovak|sloven|estonia|latvia|lithuania|luxembourg|malta|andorra|san marino|monaco/.test(iss)) return isPR ? "EU_RESIDENCE" : "SCHENGEN_VISA";
  // Pacific Alliance member credentials
  if (/\bmexico\b|\bmex\b/.test(iss)) return isPR ? "MX_PR" : "MX_VISA";
  if (/\bchile\b|\bchl\b/.test(iss)) return "CHL_PR";
  if (/\bcolombia\b|\bcol\b|pacific alliance/.test(iss)) return "COL_PR";
  if (/\bperu\b|\bper\b/.test(iss)) return "PER_PR";
  if (/\bbrazil\b|\bbra\b/.test(iss)) return "BRA_PR";
  return "OTHER_CRED";
}

// Safety net for entries NOT yet reclassified: detect a held-foreign-credential REQUIREMENT
// stated in the NOTES (e.g. "requires valid multiple-entry EU/Schengen visa"). Conservative -
// must have a requirement marker AND a foreign visa/residence phrase, and must not be a plain
// nationality/freedom-of-movement grant. Returns credential objects or [].
function notesHeldCredential(notes) {
  const s = (notes || "").toLowerCase();
  if (!/\b(requir|must (hold|have|possess)|only (with|valid with)|provided[^.]{0,15}(hold|have)|conditional on|holders? of (a )?valid)\b/.test(s)) return [];
  const foreignCred =
    /\b(us|u\.s|united states|schengen|eu|european|uk|united kingdom|british|canad|australia|japan|gcc|gulf)\b[^.]{0,30}\b(visa|residence|permit|green card|permanent resident)\b/.test(s) ||
    /\bvalid[^.]{0,30}\b(visa|residence permit|green card|permanent resident)\b/.test(s);
  if (!foreignCred) return [];
  if (/freedom of movement|national identity card|annex ii|\betias\b|may enter with/.test(s)) return [];
  return credObjsFromLabel(s);
}

// fallback: synthesize credential objects from a free-text visa-policy nationality label
function credObjsFromLabel(natRaw) {
  const s = (natRaw || "").toLowerCase();
  if (!/holder|valid|residence permit|green card|permanent resident|\boci\b/.test(s)) return [];
  const out = [];
  if (/\boci\b|overseas citizen of india/.test(s)) out.push({ issuer: "India", type: "oci", subtype: "OCI card" });
  if (/green card|permanent resident|lawful permanent resident/.test(s)) out.push({ issuer: "US", type: "permanent_resident", subtype: "Green Card" });
  else if (/\b(u\.?s\.?|united states|american)\b[^.]{0,24}\bvisa\b|\bus visa\b/.test(s)) out.push({ issuer: "US", type: "visa", subtype: "" });
  if (/schengen/.test(s)) out.push({ issuer: "Schengen", type: "visa", subtype: /type d|long-?stay|national/.test(s) ? "Type D" : "Type C" });
  if (/\b(uk|united kingdom|british)\b[^.]{0,18}\b(visa|residence)\b/.test(s)) out.push({ issuer: "UK", type: /ilr|settle|permanent/.test(s) ? "permanent_resident" : "visa", subtype: "" });
  if (/canad/.test(s)) out.push({ issuer: "Canada", type: /permanent|pr card/.test(s) ? "permanent_resident" : "visa", subtype: "" });
  if (/\beu\b|european union|\beea\b|european economic/.test(s)) out.push({ issuer: "EU", type: "residence_permit", subtype: "" });
  if (/\buae\b|united arab emirates|\bgcc\b|gulf cooperation/.test(s)) out.push({ issuer: "GCC", type: "residence_permit", subtype: "" });
  return out;
}

// restrictedPassportTypes -> ./lib/negation-parsers.mjs

// Resolve a free-text nationality (or list) to iso3[]; null/"any" => any nationality.
function resolveNatList(val) {
  if (val == null || (typeof val === "string" && /^any$/i.test(val.trim()))) return null;
  const items = Array.isArray(val) ? val : [val];
  const out = new Set();
  for (const it of items) {
    const grp = labelToGroup(it);
    if (grp) { grp.forEach((x) => out.add(x)); continue; }
    const direct = nameToIso3.get(strip(it));
    if (direct) { out.add(direct); continue; }
    const trimmed = strip(it).replace(/\b(citizens?|nationals?|passport holders?|residents?)\b/g, "").trim();
    if (trimmed && nameToIso3.get(trimmed)) { out.add(nameToIso3.get(trimmed)); continue; }
    // drop parentheticals ("China (People's Republic of)", "US citizens (see note)") and retry
    const noParens = strip(String(it).replace(/\([^)]*\)/g, " "));
    if (noParens && nameToIso3.get(noParens)) { out.add(nameToIso3.get(noParens)); continue; }
    const noParensTrimmed = noParens.replace(/\b(citizens?|nationals?|passport holders?|residents?)\b/g, "").trim();
    if (noParensTrimmed && nameToIso3.get(noParensTrimmed)) { out.add(nameToIso3.get(noParensTrimmed)); continue; }
    // SAR / "of China" / long-form normalization (Macao SAR, Hong Kong SAR (PRC), ...)
    const norm = normalizedLookup(it);
    if (norm) out.add(norm);
  }
  return out.size ? [...out] : null;
}

// isExplicitAnyNat -> ./lib/negation-parsers.mjs

// Which nationalities does a credential-conditional LABEL apply to? iso3[] or null = any.
function nationalityScope(natRaw) {
  const noParens = (natRaw || "").replace(/\([^)]*\)/g, "").trim();
  const direct = nameToIso3.get(strip(noParens));
  if (direct) return [direct];
  const trimmed = strip(noParens).replace(/\b(citizens?|nationals?|passport holders?|residents?)\b/g, "").trim();
  if (trimmed && nameToIso3.get(trimmed)) return [nameToIso3.get(trimmed)];
  const grp = labelToGroup(noParens);
  if (grp && !/holder|valid/.test(noParens.toLowerCase())) return grp;
  return null;
}

// negationInfo (+ NEG_CUE_RE / NEG_CLAUSE_RE) and visaRequiredIso3 -> ./lib/negation-parsers.mjs

const unresolved = new Map(); // label -> count
const negationGaps = []; // entries we could not safely expand

// GEO_RESTRICTED_RE and NON_OPERATIONAL_RE -> ./lib/negation-parsers.mjs

function resolveOrigins(entry) {
  // returns array of iso3
  if (entry.iso3 && byIso3.has(String(entry.iso3).toUpperCase())) return [String(entry.iso3).toUpperCase()];
  // enumerated exemption lists (e.g. Kiribati's Visa Exemption Order 2023) store the grant
  // as an exempt_countries name array instead of a per-nationality label
  if (Array.isArray(entry.exempt_countries) && entry.exempt_countries.length) {
    const resolved = resolveNatList(entry.exempt_countries) || [];
    for (const nm of entry.exempt_countries) {
      if (!(resolveNatList([nm]) || []).length) unresolved.set(String(nm), (unresolved.get(String(nm)) || 0) + 1);
    }
    return resolved;
  }
  const label = entry.nationality || "";
  const grp = labelToGroup(label);
  if (grp) return grp;
  const direct = nameToIso3.get(strip(label));
  if (direct) return [direct];
  // try trimming trailing words like "citizens", "nationals", "passport holders"
  const trimmed = strip(label).replace(/\b(citizens?|nationals?|passport holders?|residents?)\b/g, "").trim();
  if (trimmed && nameToIso3.get(trimmed)) return [nameToIso3.get(trimmed)];
  // parenthetical / SAR / "of China" normalization (resolveNatList has this; resolveOrigins
  // historically did not, silently dropping Macau/Hong-Kong-SAR reach)
  const norm = normalizedLookup(label);
  if (norm) return [norm];
  if (label.trim()) unresolved.set(label.trim(), (unresolved.get(label.trim()) || 0) + 1);
  return [];
}

// ---- read country files ----------------------------------------------------
let files = [];
try {
  files = readdirSync(COUNTRIES_DIR).filter((f) => f.endsWith(".json"));
} catch {
  files = [];
}

const LEVEL_RANK = { visa_free: 4, visa_on_arrival: 3, eta: 2, e_visa: 1 };
const LEVEL_KEYS = { visa_free: "visa_free", visa_on_arrival: "visa_on_arrival", eta: "eta", e_visa: "e_visa" };

const countries = [];
const cbi = [];
const rbi = [];
const fastTrack = [];
// passportAccess[origin] = Map(dest -> bestEdge)  - ORDINARY-passport nationality reach only
const access = new Map();
// credAccess[credentialId] = [ edges ]  - held-credential exemptions
const credAccess = new Map();
// diploAccess[origin] = [ edges {..., passportTypes} ]  - nationality-specific diplomatic waivers
const diploAccess = new Map();
// diploAny = [ edges {..., passportTypes} ]  - waivers for ANY nationality's diplomatic/service passport
// (stored once instead of duplicated across all 199 passports)
const diploAny = [];
let destinationsWithVisaPolicy = 0;

function addEdge(origin, dest, level, edge) {
  if (origin === dest) return;
  if (!access.has(origin)) access.set(origin, new Map());
  const m = access.get(origin);
  const prev = m.get(dest);
  if (!prev || LEVEL_RANK[level] > LEVEL_RANK[prev.level]) {
    m.set(dest, { dest, level, maxStayDays: edge.maxStayDays, sourceUrl: edge.sourceUrl, sourceOfficial: edge.sourceOfficial, notes: edge.notes });
  }
}

function isTransitOnly(conditions) {
  const s = (conditions || "").toLowerCase();
  // Airport-transit-visa (ATV) exemptions are phrased many ways ("exempt from the
  // airport transit visa (Category A) requirement", "airside transit exemption
  // only"). Missing one publishes a TRANSIT waiver as tourist entry - Austria and
  // Germany showed "Visa-free via Japan visa" that way. Records now carry an
  // explicit scope:"transit"; this text test is the safety net for any that don't.
  if (/exempt(ed|ion)?\s+from\s+(the\s+)?(requirement\s+(of|for)\s+)?(an?\s+)?airport[\s-]+transit\s+visa|airport[\s-]+transit\s+visa\s+\((type|category)\s+a\)|\batv\b\s+(exempt|requirement)|airside\s+transit\s+exemption|does\s+not\s+grant\s+entry/.test(s)) return true;
  return /\btransit[\s-]?only\b|airport\s+transit\s+visa[\s-]?exempt|airside\s+transit\s+only|landside\s+transit\s+only|\btwov\b|transit\s+without\s+visa\s+\(twov\)|type\s+[ab]\s+transit\s+visa\s+exempt/.test(s);
}

// APEC Business Travel Card holders can only be citizens of the fully participating
// ABTC economies - an unscoped ABTC edge would advertise the card to nationalities
// that cannot hold one (USA/CAN are transitional members: fast-track lanes only,
// no visa-free entry, so they are excluded here).
const ABTC_ISO3 = ["AUS", "BRN", "CHL", "CHN", "HKG", "IDN", "JPN", "KOR", "MEX", "MYS", "NZL", "PER", "PHL", "PNG", "RUS", "SGP", "THA", "TWN", "VNM"];

function addCredEdge(credId, dest, level, scope, edge) {
  // Keep every edge (scope + level differ by nationality, e.g. India gets visa-free to
  // Argentina with a US visa while others get only the e-visa AVE). compute resolves the
  // best QUALIFYING level per destination against the user's actual passport. Dedupe only
  // exact (dest, level, scope) repeats.
  if (!credAccess.has(credId)) credAccess.set(credId, []);
  const list = credAccess.get(credId);
  if (scope == null && /APEC Business Travel Card|\bABTC\b/i.test(`${edge.conditions || ""} ${edge.notes || ""}`)) {
    scope = ABTC_ISO3.filter((x) => x !== dest);
  }
  const scopeKey = scope ? [...scope].sort().join(",") : "*";
  // Explicit record scope wins; "entry" is a positive assertion that overrides the text heuristic.
  const transit = edge.scope === "transit" || (edge.scope !== "entry" && isTransitOnly(edge.conditions));
  const acceptsExpired = !!edge.acceptsExpired;
  // Dedupe exact repeats only - a transit waiver must never shadow an entry grant
  // (or vice versa), nor a valid-only grant an expired-accepting one.
  const prevIdx = list.findIndex((e) => e.dest === dest && e.level === level && !!e.transit === transit && (e.nationalityScope ? [...e.nationalityScope].sort().join(",") : "*") === scopeKey);
  if (prevIdx >= 0) {
    if (acceptsExpired && !list[prevIdx].acceptsExpired) list.splice(prevIdx, 1); else return;
  }
  list.push({ dest, level, maxStayDays: edge.maxStayDays, sourceUrl: edge.sourceUrl, sourceOfficial: edge.sourceOfficial, notes: edge.notes, nationalityScope: scope, conditions: edge.conditions || "", transit, ...(acceptsExpired ? { acceptsExpired: true, expiredWithinYears: edge.expiredWithinYears ?? null } : {}), ...(edge.docLabel ? { docLabel: edge.docLabel } : {}) });
}

function addDiploEdge(origin, dest, level, passportTypes, edge) {
  if (origin === dest || !passportTypes.length) return;
  if (!diploAccess.has(origin)) diploAccess.set(origin, []);
  const list = diploAccess.get(origin);
  const ptKey = [...passportTypes].sort().join(",");
  if (list.some((e) => e.dest === dest && e.level === level && [...e.passportTypes].sort().join(",") === ptKey)) return;
  list.push({ dest, level, maxStayDays: edge.maxStayDays, sourceUrl: edge.sourceUrl, sourceOfficial: edge.sourceOfficial, notes: edge.notes, passportTypes });
}

function addDiploAny(dest, level, passportTypes, edge) {
  if (!passportTypes.length) return;
  const ptKey = [...passportTypes].sort().join(",");
  if (diploAny.some((e) => e.dest === dest && e.level === level && [...e.passportTypes].sort().join(",") === ptKey)) return;
  diploAny.push({ dest, level, maxStayDays: edge.maxStayDays, sourceUrl: edge.sourceUrl, sourceOfficial: edge.sourceOfficial, notes: edge.notes, passportTypes });
}

for (const f of files) {
  let d;
  try {
    d = JSON.parse(readFileSync(join(COUNTRIES_DIR, f), "utf8"));
  } catch {
    continue;
  }
  if (!d || !d.iso3) continue;
  const iso3 = d.iso3;
  const meta = byIso3.get(iso3) || { name: d.name, region: d.region, iso2: d.iso2 };
  const vp = d.visa_policy || {};
  const counts = { visa_free: 0, visa_on_arrival: 0, eta: 0, e_visa: 0 };
  let anyVp = false;
  // If the conditional-access crawl has run for this country (field present, even if []),
  // the structured conditional_access is authoritative for credential / passport-type rules,
  // so we don't also derive them heuristically from the visa_policy labels.
  const hasStructured = Array.isArray(d.conditional_access);
  // This country's own structured visa-required list - these passports must NEVER receive an
  // edge from a catch-all "all nationalities" expansion (dedicated per-country entries still win).
  const vrList = visaRequiredIso3(d);
  const vrSet = new Set(vrList);

  for (const level of ["visa_free", "visa_on_arrival", "eta", "e_visa"]) {
    const arr = Array.isArray(vp[level]) ? vp[level] : [];
    for (const entry of arr) {
      counts[level] += 1;
      anyVp = true;
      const edge = {
        maxStayDays: typeof entry.max_stay_days === "number" ? entry.max_stay_days : null,
        sourceUrl: entry.source_url || (vp.source_urls && vp.source_urls[0]) || "",
        sourceOfficial: entry.source_official !== false,
        notes: entry.notes || "",
      };
      // ETIAS/ETD-style entries whose scope is defined by REFERENCE to the
      // visa-free list - either "all Annex II / visa-exempt nationals" (ETIAS)
      // or "all nationals NOT on the visa-free list" (Latvia's Electronic
      // Travel Declaration) - describe a pre-screening/declaration layered on
      // top of the traveller's existing status, not a nationality grant.
      // Expanding them like "all except X" told visa-REQUIRED nationals they
      // only need an eTA (India -> Italy "eTA Required" when a full Schengen
      // visa is needed; same for Latvia's ETD) - the false-easier-access error
      // class. Each nationality's real level already comes from the
      // destination's other entries, so skip these instead of expanding.
      if (level === "eta" && !entry.iso3 && /(annex ii|visa[- ]exempt|visa[- ]free (national|list)|travel declaration)/i.test(entry.nationality || "")) {
        negationGaps.push(`${iso3} [eta] "${(entry.nationality || "").slice(0, 50)}" - pre-screening/declaration scoped by visa-free list, not expanded`);
        continue;
      }
      const geoText = `${entry.nationality || ""} ${entry.notes || ""}`;
      // Geographically/purpose-limited permit on a BROAD (no-iso3) label - do not
      // invert as country-wide reach; the real per-nationality level survives via
      // the destination's other entries.
      if (!entry.iso3 && GEO_RESTRICTED_RE.test(geoText)) {
        negationGaps.push(`${iso3} [${level}] "${(entry.nationality || "").slice(0, 50)}" - geographically/purpose-limited permit, not country-wide reach`);
        continue;
      }
      // Scheme the data itself marks not-operational - skip so it never feeds reach.
      // Matched on the NATIONALITY LABEL only (Syria: "All nationalities (not yet
      // operational) except ..."), never on notes: notes routinely mention OTHER
      // systems' status ("...ETIAS was not yet operational...") and matching them
      // would wrongly strip a real grant (Kosovo -> Bulgaria visa-free).
      if (NON_OPERATIONAL_RE.test(entry.nationality || "")) {
        negationGaps.push(`${iso3} [${level}] "${(entry.nationality || "").slice(0, 50)}" - scheme flagged not operational, skipped`);
        continue;
      }
      // Conditional entries (held-credential or diplomatic/service-only) must NOT be inverted
      // as ordinary nationality reach - that mis-maps "valid Schengen visa" onto Schengen
      // passports and counts diplomatic-only waivers for ordinary travellers.
      // An entry that carries an explicit iso3 IS a nationality edge; its label is just
      // qualified prose ("Australia (citizens and permanent residents)", "Serbia
      // (biometric passport holders)"). credObjsFromLabel matches on words like
      // "permanent resident" and "holders", so without this guard it reclassified 27 such
      // entries as held-credential rules and dropped them - including Australia -> New
      // Zealand, which made New Zealand publish zero inbound visa-free nationalities.
      // A genuine credential rule ("holders of a valid US visa") never carries an iso3.
      const credObjs = entry.iso3 ? [] : credObjsFromLabel(entry.nationality);
      const ptypes = restrictedPassportTypes(entry.nationality, entry.notes, level);
      if (credObjs.length) {
        if (!hasStructured) {
          const scope = nationalityScope(entry.nationality);
          for (const obj of credObjs) addCredEdge(credId(obj), iso3, level, scope, edge);
        }
        continue;
      }
      // passport-type-ONLY waiver - never count for an ordinary passport; route to the
      // diplomatic/service dimension (always, even if structured data exists; addDiploEdge dedupes).
      if (ptypes.length) {
        const origins = resolveOrigins(entry);
        if (origins.length >= ALL_ISO3.length - 5) addDiploAny(iso3, level, ptypes, edge);
        else for (const o of origins) addDiploEdge(o, iso3, level, ptypes, edge);
        continue;
      }
      // safety net: a grant whose NOTES require a held foreign visa/permit must not count for
      // an ordinary passport - route it to the credential dimension instead.
      const noteCreds = notesHeldCredential(entry.notes);
      if (noteCreds.length) {
        const scope = resolveOrigins(entry);
        for (const obj of noteCreds) addCredEdge(credId(obj), iso3, level, scope.length ? scope : null, edge);
        continue;
      }
      // "all nationalities EXCEPT …" - expand only when the excluded set is KNOWN, otherwise
      // we'd wrongly grant entry to the very nationalities that actually need a visa. Entries
      // that already carry a structured entry.iso3 name ONE specific nationality no matter what
      // parenthetical caveat is in the free-text label ("Serbia (biometric passports, excluding
      // passports issued by …)" - not a nationality exclusion at all, a passport-subtype one) -
      // let those fall through to resolveOrigins(), which honours entry.iso3 directly.
      const hasDirectIso3 = entry.iso3 && byIso3.has(String(entry.iso3).toUpperCase());
      const neg = hasDirectIso3 ? null : negationInfo(entry.nationality);
      if (neg) {
        const exclude = new Set([iso3]);
        const resolvedExcepts = resolveNatList(neg.excepts) || [];
        resolvedExcepts.forEach((c) => exclude.add(c));
        const vr = vrList.length ? vrList : null;
        if (vr) vr.forEach((c) => exclude.add(c));
        if (!vr && resolvedExcepts.length === 0) {
          // The excluded set is unknown (external restricted/exemption list, or except-names we
          // could not resolve) → expanding would grant entry to the very nationalities that need
          // a visa. A false "easier access" claim is the worst error class, so skip instead.
          negationGaps.push(`${iso3} [${level}] "${(entry.nationality || "").slice(0, 50)}" - needs structured visa_required list`);
          continue;
        }
        // scope the grant to the named bloc when the label is group-bound
        // ("EU member states (all except Ireland …)") instead of every passport
        const baseLabel = (entry.nationality || "").replace(new RegExp(`\\b${NEG_CLAUSE_RE.source}`, "i"), "");
        const knownGroup = labelToGroup(baseLabel);
        if (!knownGroup && !neg.isAll) {
          // The base isn't a recognized bloc ("Commonwealth countries except …" - no
          // COMMONWEALTH group defined) and the label doesn't literally say all/any/
          // every, so it's NOT safe to assume "every passport" here - that would be a
          // much bigger false grant than the omission it replaces. Needs the bloc
          // added to labelToGroup() or a structured nationalities list; skip for now.
          negationGaps.push(`${iso3} [${level}] "${(entry.nationality || "").slice(0, 50)}" - unrecognized group, needs group definition or structured list`);
          continue;
        }
        const base = knownGroup || ALL_ISO3;
        for (const o of base) if (!exclude.has(o)) addEdge(o, iso3, level, edge);
        continue;
      }
      // plain expansion; a catch-all that reaches (nearly) every passport must still respect the
      // country's own structured visa-required list (e.g. Palau's "All other nationalities" VoA
      // must not cover Bangladesh/Myanmar, who need an advance visa per bcbp.pw)
      let origins = resolveOrigins(entry);
      if (vrSet.size && !entry.iso3 && origins.length >= ALL_ISO3.length - 5) {
        origins = origins.filter((o) => !vrSet.has(o));
      }
      for (const o of origins) addEdge(o, iso3, level, edge);
    }
  }
  if (anyVp) destinationsWithVisaPolicy += 1;

  // ---- structured conditional_access (authoritative when present) ----
  for (let ca of (Array.isArray(d.conditional_access) ? d.conditional_access : [])) {
    // "visa_free_transit" is a transit-only waiver: rank it as visa_free but force scope transit.
    const level = ca.level === "visa_free_transit" ? "visa_free" : ca.level;
    if (ca.level === "visa_free_transit") ca = { ...ca, scope: "transit" };
    if (!LEVEL_RANK[level]) continue;
    const conditions = ca.conditions || "";
    let scope = resolveNatList(ca.eligible_nationalities);
    // "any nationality EXCEPT these" - a credential-basis grant can carve out specific
    // nationalities via a structured excluded_nationalities list (set by hand once the
    // exclusion is confirmed from an official source; free text in `conditions` alone
    // is not enough - the compute engine never reads prose, only nationalityScope). An
    // "any" grant with an unresolvable/unenumerated exclusion should not appear here at
    // all - see EGY/JAM (resolvable, listed) vs GTM/SLV (unenumerable, entry omitted).
    // Two spellings exist in data/ for the same idea. KOR.json writes its 23-nationality
    // carve-out as `ineligible_nationalities`; everything else writes
    // `excluded_nationalities`. Reading only the latter silently published Korea's
    // credential waiver to all 199 nationalities including the 23 it explicitly bars -
    // a false-permissive edge, which is the worst error this project can ship. Accept
    // both keys rather than rewriting the record, so a future file using either spelling
    // is safe by default.
    const carveOut = ca.excluded_nationalities || ca.ineligible_nationalities;
    if (scope === null && ca.basis === "credential" && carveOut) {
      const excluded = new Set(resolveNatList(carveOut) || []);
      if (excluded.size) scope = ALL_ISO3.filter((x) => !excluded.has(x));
      else negationGaps.push(`${iso3} [${level}] credential carve-out did not resolve to any iso3, grant left unscoped: ${JSON.stringify(carveOut).slice(0, 80)}`);
    }
    if (ca.basis === "passport_type") {
      const types = (Array.isArray(ca.passport_types) ? ca.passport_types : []).filter((t) => t !== "ordinary" && t !== "any");
      const pts = types.length ? types : ["diplomatic", "service"];
      const edge = { maxStayDays: typeof ca.max_stay_days === "number" ? ca.max_stay_days : null, sourceUrl: ca.source_url || "", sourceOfficial: ca.source_official !== false, notes: conditions };
      if (scope === null) {
        // Only broadcast to ALL passports when the label EXPLICITLY means "any".
        // A named single-country list we merely failed to resolve ("Congo, Republic
        // of the", "Republic of China (Taiwan)") must NOT become a global waiver -
        // that broadcasts one nation's diplomatic exemption to all 199 passports.
        if (isExplicitAnyNat(ca.eligible_nationalities)) addDiploAny(iso3, level, pts, edge);
        else negationGaps.push(`${iso3} [${level}] diplomatic scope unresolved, NOT broadcast: ${JSON.stringify(ca.eligible_nationalities).slice(0, 60)}`);
      } else for (const o of scope) addDiploEdge(o, iso3, level, pts, edge);
    } else {
      const cid = credId(ca.credential);
      // surface the exact issuer + accepted classes so granularity stays visible per destination
      const subtype = ca.credential && ca.credential.subtype ? String(ca.credential.subtype) : "";
      const issuer = ca.credential && ca.credential.issuer ? String(ca.credential.issuer) : "";
      const accepts = [issuer && subtype ? `${issuer}: ${subtype}` : issuer || subtype, conditions].filter(Boolean).join(" - ");
      // Short human name of the specific document ("APEC Business Travel Card", not
      // the raw catalog bucket id) - the UI needs it for OTHER_CRED edges, where the
      // catalog has no label. Trailing parentheticals are per-destination caveats
      // that already live in conditions.
      const type = ca.credential && ca.credential.type ? String(ca.credential.type).replace(/_/g, " ") : "";
      const docLabel = (subtype.replace(/\s*\(.*$/, "").trim() || [issuer, type].filter(Boolean).join(" ")).trim();
      const acceptsExpired = !!(ca.credential && ca.credential.accepts_expired === true);
      const expiredWithinYears = acceptsExpired && typeof ca.credential.expired_within_years === "number" ? ca.credential.expired_within_years : null;
      const edge = { maxStayDays: typeof ca.max_stay_days === "number" ? ca.max_stay_days : null, sourceUrl: ca.source_url || "", sourceOfficial: ca.source_official !== false, notes: accepts, conditions, docLabel, scope: ca.scope, acceptsExpired, expiredWithinYears };
      addCredEdge(cid, iso3, level, scope, edge);
    }
  }

  // CBI
  const c = d.cbi || {};
  if (c.has_program) {
    // structured excluded_nationalities (set by hand once a flat, unconditional ban is
    // confirmed from an official source - see KNA) keeps a program off a banned nationality's
    // passport page even though the CBI entry itself is otherwise nationality-agnostic
    const cbiExcluded = resolveNatList(c.excluded_nationalities);
    cbi.push({
      iso3, name: meta.name, region: meta.region,
      program_name: c.program_name || "Citizenship by Investment",
      official_url: c.official_url || "", source_official: c.source_official !== false,
      options: Array.isArray(c.options) ? c.options.map((o) => ({ type: o.type || "other", min_amount: typeof o.min_amount === "number" ? o.min_amount : null, currency: o.currency || "", notes: o.notes || "" })) : [],
      processing_time: c.processing_time || "", dual_citizenship_allowed: c.dual_citizenship_allowed ?? null,
      residency_required: c.residency_required ?? null, notes: c.notes || "",
      verified: c._verified === true,
      ...(cbiExcluded && cbiExcluded.length ? { excludedNationalities: cbiExcluded } : {}),
    });
  }
  // RBI
  for (const p of (d.rbi && Array.isArray(d.rbi.programs) ? d.rbi.programs : [])) {
    rbi.push({
      iso3, name: meta.name, region: meta.region,
      program_name: p.name || "Residence by Investment", type: p.type || "",
      min_amount: typeof p.min_amount === "number" ? p.min_amount : null, currency: p.currency || "",
      path_to_pr_years: p.path_to_pr_years ?? null, path_to_citizenship_years: p.path_to_citizenship_years ?? null,
      official_url: p.official_url || "", source_official: p.source_official !== false, notes: p.notes || "",
    });
  }
  // fast track
  for (const p of (d.fast_track && Array.isArray(d.fast_track.programs) ? d.fast_track.programs : [])) {
    // surface closures so the UI can badge/exclude discontinued programs
    const closed = /discontinu|closed to new applications|no longer accept/i.test(`${p.status || ""} ${p.eligibility || ""}`);
    fastTrack.push({
      iso3, name: meta.name, region: meta.region,
      program_name: p.name || "Program", category: p.category || "", eligibility: p.eligibility || "",
      processing_time: p.processing_time || "", official_url: p.official_url || "",
      source_official: p.source_official !== false, notes: p.notes || "",
      status: p.status || "", discontinued: closed,
    });
  }

  countries.push({
    iso2: meta.iso2, iso3, name: meta.name, region: meta.region,
    agreements: Array.isArray(d.agreements) ? d.agreements : [],
    officialDomains: Array.isArray(d.official_domains) ? d.official_domains : [],
    hasCbi: !!c.has_program,
    rbiCount: d.rbi && Array.isArray(d.rbi.programs) ? d.rbi.programs.length : 0,
    fastTrackCount: d.fast_track && Array.isArray(d.fast_track.programs) ? d.fast_track.programs.length : 0,
    visaPolicyCounts: counts,
    completeness: (d.data_quality && d.data_quality.completeness) || "unknown",
    gaps: (d.data_quality && d.data_quality.gaps) || [],
  });
}

const passportAccess = {};
for (const [origin, m] of access) passportAccess[origin] = [...m.values()].sort((a, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a.level] || a.dest.localeCompare(b.dest));

// True inbound reach per destination: distinct origin passports at their best access level.
// visaPolicyCounts counts raw policy ENTRIES ("All EU member states" = 1), so any "N admitted"
// figure must come from this inversion - the same computation the destination detail page uses.
const admittedByDest = new Map();
for (const edges of Object.values(passportAccess)) {
  for (const e of edges) {
    const rec = admittedByDest.get(e.dest) || { visa_free: 0, visa_on_arrival: 0, eta: 0, e_visa: 0 };
    rec[e.level] += 1;
    admittedByDest.set(e.dest, rec);
  }
}
for (const c of countries) {
  c.admittedCounts = admittedByDest.get(c.iso3) || { visa_free: 0, visa_on_arrival: 0, eta: 0, e_visa: 0 };
}

const credentialAccess = {};
for (const [cred, list] of credAccess) credentialAccess[cred] = list.sort((a, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a.level] || a.dest.localeCompare(b.dest));
const diplomaticAccess = {};
for (const [origin, list] of diploAccess) diplomaticAccess[origin] = list.sort((a, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a.level] || a.dest.localeCompare(b.dest));
const diplomaticAny = diploAny.sort((a, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a.level] || a.dest.localeCompare(b.dest));
// Index the catalog by ID so we can filter to entries that actually unlock something
const CRED_REGISTRY = Object.fromEntries(CRED_CATALOG.map((c) => [c.id, c]));
// ship only credentials that actually unlock something, grouped by issuer region then name
const credentials = Object.values(CRED_REGISTRY)
  .filter((c) => (credentialAccess[c.id] || []).length > 0)
  .sort((a, b) => {
    const ga = GROUP_ORDER.indexOf(a.group), gb = GROUP_ORDER.indexOf(b.group);
    return (ga < 0 ? 99 : ga) - (gb < 0 ? 99 : gb) || a.label.localeCompare(b.label);
  });

const topUnresolved = [...unresolved.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([k, v]) => `${k} (${v})`);

// Build destinationVisaTypes and advanceVisaNotes indexes
const destinationVisaTypes = {};
const advanceVisaNotes = {};
for (const file of files) {
  let d2;
  try { d2 = JSON.parse(readFileSync(join(COUNTRIES_DIR, file), "utf8")); } catch { continue; }
  if (!d2 || !d2.iso3) continue;
  if (d2.visa_types && d2.visa_types.length > 0) {
    destinationVisaTypes[d2.iso3] = d2.visa_types;
  }
  // Nationality-scoped process/fee/advisory notes for genuinely visa-required
  // corridors (no access-level edge exists, so the corridor page would
  // otherwise show only generic "apply at an embassy" boilerplate).
  // Two shapes carry this same information: the canonical `advance_visa_notes`
  // (one entry listing many nationalities) and `visa_required.advance_visa_required`
  // (one entry per nationality - PLW is the only file using it). Normalise both
  // into one index, so a key-name difference can't silently drop a corridor's
  // explanatory note the way it did for Bangladesh/Myanmar -> Palau.
  const advEntries = [];
  for (const n of Array.isArray(d2.advance_visa_notes) ? d2.advance_visa_notes : []) {
    if (Array.isArray(n?.nationalities_iso3) && n.nationalities_iso3.length > 0 && n.notes) {
      advEntries.push({
        nationalitiesIso3: n.nationalities_iso3.map((c) => String(c).toUpperCase()),
        notes: n.notes,
        sourceUrl: n.source_url || "",
        sourceOfficial: n.source_official !== false,
      });
    }
  }
  for (const n of Array.isArray(d2.visa_required?.advance_visa_required) ? d2.visa_required.advance_visa_required : []) {
    if (n?.iso3 && n.notes) {
      advEntries.push({
        nationalitiesIso3: [String(n.iso3).toUpperCase()],
        notes: n.notes,
        sourceUrl: n.source_url || "",
        sourceOfficial: n.source_official !== false,
      });
    }
  }
  if (advEntries.length > 0) advanceVisaNotes[d2.iso3] = advEntries;
}

// Build acceptanceRates index from data/acceptance-rates/<DEST>.json - official
// per-nationality visa refusal statistics, built by scripts/build-acceptance-*.py.
// Only a handful of governments publish these at all (US, UK, IE today); every
// other destination is deliberately absent rather than estimated.
//
// The metric's semantics travel with the numbers: a consumer must render `label`
// and `caveats` from here, never its own wording, so a B-visa-only or short-stay-only
// figure can't be presented as a general "chance of approval".
const acceptanceRates = {};
const AR_DIR = join(ROOT, "data", "acceptance-rates");
if (existsSync(AR_DIR)) {
  for (const file of readdirSync(AR_DIR).filter((f) => f.endsWith(".json")).sort()) {
    let a;
    try { a = JSON.parse(readFileSync(join(AR_DIR, file), "utf8")); } catch { continue; }
    if (!a?.dest_iso3 || !Array.isArray(a.rows)) continue;
    const byNat = {};
    for (const r of a.rows) {
      // Rows flagged ambiguous carry no rate (see the US 0.00% footnote) and are
      // skipped here so nothing downstream can render them as a number.
      if (typeof r.rate_percent !== "number" || !r.iso3) continue;
      byNat[r.iso3] = r.rate_percent;
    }
    acceptanceRates[a.dest_iso3] = {
      metricId: a.metric_id,
      label: a.label,
      definition: a.definition,
      scope: a.scope,
      caveats: a.caveats ?? [],
      sourceName: a.source_name,
      sourceUrl: a.source_url,
      sourceOfficial: a.source_official !== false,
      period: a.period,
      byNationality: byNat,
    };
  }
}

// Build vfsCorridors index from data/vfs/*.json (VFS Global document checklists).
// The full sectioned document text stays in those files; here we keep only a
// compact per-destination index so dataset.json stays lean.
const vfsCorridors = {};
const VFS_DIR = join(ROOT, "data", "vfs");
let vfsFiles = [];
try { vfsFiles = readdirSync(VFS_DIR).filter((f) => f.endsWith(".json") && !f.startsWith("_")); } catch {}
// Only attach corridors to destinations that are real countries in our master
// list. VFS uses some non-country URL slugs (e.g. ltr=long-term-resident program,
// att=attestation, dha=SA Home Affairs) that must not become phantom dataset keys.
const validIso3 = new Set(masterList.map((c) => c.iso3));
const vfsSkipped = {};
for (const file of vfsFiles) {
  let c;
  try { c = JSON.parse(readFileSync(join(VFS_DIR, file), "utf8")); } catch { continue; }
  if (!c || !c.destination_iso3) continue;
  const dest = c.destination_iso3;
  if (!validIso3.has(dest)) {
    vfsSkipped[c.destination_code || dest] = (vfsSkipped[c.destination_code || dest] || 0) + 1;
    continue;
  }
  (vfsCorridors[dest] ||= []).push({
    sourceIso3: c.source_iso3,
    sourceCode: c.source_code,
    destCode: c.destination_code,
    detailFile: `vfs/${file}`,
    sourceUrl: c.source_url,
    visaTypes: (c.visa_types || []).map((v) => ({
      name: v.name,
      category: v.category,
      hasDocuments: Boolean(v.documents_required),
    })),
  });
}
for (const dest of Object.keys(vfsCorridors)) {
  vfsCorridors[dest].sort((a, b) => (a.sourceIso3 || "").localeCompare(b.sourceIso3 || ""));
}
const vfsCorridorCount = Object.values(vfsCorridors).reduce((s, a) => s + a.length, 0);
if (Object.keys(vfsSkipped).length) {
  console.log(
    `  ⚠ VFS: skipped ${Object.values(vfsSkipped).reduce((a, b) => a + b, 0)} corridor(s) with non-country destination slugs: ${Object.entries(vfsSkipped).map(([k, v]) => `${k}(${v})`).join(", ")}`
  );
}
console.log(`  VFS: indexed ${vfsCorridorCount} corridors across ${Object.keys(vfsCorridors).length} destinations.`);

// ---- per-country last-modified dates, from git history ---------------------
// The sitemap needs a per-page lastModified so an update to one country's data
// doesn't bump every URL's timestamp and trigger a full-site recrawl wave -
// so this is sourced from each data/countries/{ISO}.json file's own most
// recent commit, not the single build-time date used for meta.lastUpdated.
//
// COSMETIC_COMMITS exists because that guard has one failure mode: a sitewide
// find-replace over the data layer. On 2026-07-20, dae06d6 ("no dashes
// anywhere") rewrote en-dashes to hyphens in 142 of 199 country files. Since a
// corridor's date is max(nationality, destination), a corridor is bumped when
// EITHER endpoint moves - so 71.4% of countries touched re-dated
// 1 - 0.286^2 = 91.8% of corridors. The sitemap then told Google that 36,611 of
// 39,932 URLs had changed, for punctuation. Impressions fell 97.7% the same day
// (5,886/day -> 137/day) - a crawl-budget wave a 3-week-old domain cannot absorb.
//
// Listing a commit here means "this changed bytes, not information". Add a SHA
// only for pure reformatting; anything that alters a fact must NOT be listed,
// or the sitemap will under-report a real update.
const COSMETIC_COMMITS = new Set([
  // 2026-07-20 "Owner feedback round: no dashes anywhere" - en-dash -> hyphen
  // across 941 JSON files, 142 of them country data. No fact changed.
  "dae06d6e77ce09e65168c2a92882684d8fac9def",
]);

const countryLastUpdated = {};
try {
  const log = execSync('git log --format="COMMIT %H %aI" --name-only -- data/countries/', {
    cwd: ROOT,
    maxBuffer: 1024 * 1024 * 64,
  }).toString();
  let currentDate = null;
  let cosmetic = false;
  for (const line of log.split("\n")) {
    if (line.startsWith("COMMIT ")) {
      const [sha, iso] = line.slice(7).trim().split(/\s+/);
      cosmetic = COSMETIC_COMMITS.has(sha);
      currentDate = iso;
    } else if (line.startsWith("data/countries/") && line.endsWith(".json")) {
      if (cosmetic) continue;
      const iso3 = line.slice("data/countries/".length, -".json".length);
      if (!(iso3 in countryLastUpdated) && currentDate) {
        countryLastUpdated[iso3] = currentDate.slice(0, 10);
      }
    }
  }
} catch {
  // not a git checkout (shouldn't happen for this project) - callers fall
  // back to meta.lastUpdated when a country is missing from this map.
}

// ---- sitemap safety invariant ------------------------------------------------
// That fallback is safe for one or two countries and catastrophic in bulk: a
// country with no date is stamped with the BUILD date, so if history is missing
// wholesale the sitemap tells Google every URL changed today. That is exactly
// the 2026-07-20 failure (91.7% of URLs re-dated -> impressions -97.7%), except
// at 100% instead of 91.7%.
//
// The realistic way to hit this is a shallow clone: `git clone --depth=1` is the
// default on most CI, Vercel included, and it truncates the log this map is
// built from. Refuse to emit a dataset that would poison the sitemap - the fix
// is to run `npm run data` on a full checkout and commit src/data/dataset.json.
// Counting dated countries is NOT sufficient, and the obvious version of this
// check gives false confidence: `git clone --depth=1` still carries every
// country file inside its single commit, so all 199 get a date - the SAME date.
// Every corridor then shares one lastmod that moves on every commit, which is
// the 2026-07-20 failure made permanent rather than a one-off. Date DIVERSITY is
// what actually distinguishes real history from a truncated one: a full checkout
// currently yields 10 distinct dates, a depth=1 clone exactly 1.
const datedCountries = Object.keys(countryLastUpdated).length;
const distinctDates = new Set(Object.values(countryLastUpdated)).size;
if (datedCountries < 150 || distinctDates < 3) {
  let shallow = "unknown";
  try {
    shallow = execSync("git rev-parse --is-shallow-repository", { cwd: ROOT }).toString().trim();
  } catch { /* not a git checkout at all */ }
  console.error(`\n  x SITEMAP SAFETY: per-country dates look untrustworthy.`);
  console.error(`    ${datedCountries} of ${masterList.length} countries dated (need >= 150).`);
  console.error(`    ${distinctDates} distinct date(s) across them (need >= 3).`);
  console.error(`    Shallow repository: ${shallow}.`);
  console.error(`    These dates become the sitemap's per-URL lastModified. Collapsed or missing`);
  console.error(`    history stamps all ~40k URLs as changed together and triggers a full-site`);
  console.error(`    recrawl - the failure that cost 97.7% of impressions on 2026-07-20.`);
  console.error(`    Fix: run 'npm run data' on a full (non-shallow) checkout and commit src/data/dataset.json.\n`);
  process.exit(1);
}

const dataset = {
  meta: {
    note: "Official-source-first dataset. Visa-free reach is derived by inverting each country's own official visa-policy pages; gaps remain where governments don't publish enumerated lists.",
    lastUpdated: new Date().toISOString().slice(0, 10),
    totalCountries: masterList.length,
    countriesWithData: countries.length,
    destinationsWithVisaPolicy,
    unresolvedNationalityLabels: topUnresolved,
  },
  groups: GROUPS,
  groupLabels: GROUP_LABELS,
  allCountries: masterList.map((c) => ({ iso2: c.iso2, iso3: c.iso3, name: c.name, region: c.region })).sort((a, b) => a.name.localeCompare(b.name)),
  countries: countries.sort((a, b) => a.name.localeCompare(b.name)),
  passportAccess,
  credentials,
  credentialAccess,
  diplomaticAccess,
  diplomaticAny,
  cbi: cbi.sort((a, b) => a.name.localeCompare(b.name)),
  rbi: rbi.sort((a, b) => a.name.localeCompare(b.name)),
  fastTrack: fastTrack.sort((a, b) => a.name.localeCompare(b.name)),
  destinationVisaTypes,
  vfsCorridors,
  advanceVisaNotes,
  acceptanceRates,
  countryLastUpdated,
};

// ---- coverage invariants -----------------------------------------------------
// Destinations whose universal-eTA policies were hand-corrected (SYC 2026-07,
// KEN 2026-07, KNA 2026-07) previously regressed silently when a blanket label
// tripped the negation gate and inbound coverage collapsed. If a re-crawl
// reintroduces an unexpandable label, fail LOUDLY here instead.
const MIN_INBOUND = { SYC: 190, KEN: 190, KNA: 190 };
const inboundCount = {};
for (const edges of Object.values(passportAccess)) {
  for (const e of edges) inboundCount[e.dest] = (inboundCount[e.dest] ?? 0) + 1;
}
for (const [dest, min] of Object.entries(MIN_INBOUND)) {
  const got = inboundCount[dest] ?? 0;
  if (got < min) {
    console.error(`\n  ✗ COVERAGE INVARIANT VIOLATED: ${dest} has ${got} inbound edges (expected >= ${min}).`);
    console.error(`    A re-crawl likely reintroduced an unexpandable blanket label - see data/countries/${dest}.json validation_notes.`);
    process.exit(1);
  }
}

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(OUT_PATH, JSON.stringify(dataset) + "\n");
console.log(`Built dataset.json from ${files.length} country files (${countries.length} with data).`);
console.log(`  destinations with official visa policy: ${destinationsWithVisaPolicy}`);
console.log(`  passports with derived reach: ${Object.keys(passportAccess).length}`);
console.log(`  CBI programs: ${cbi.length} | RBI: ${rbi.length} | fast-track: ${fastTrack.length}`);
console.log(`  credential exemptions: ${credentials.map((c) => `${c.id}=${credentialAccess[c.id].length}`).join(", ") || "none"}`);
console.log(`  diplomatic/service waivers: ${Object.values(diplomaticAccess).reduce((s, l) => s + l.length, 0)} nationality-specific edges + ${diplomaticAny.length} any-nationality`);
if (negationGaps.length) {
  console.log(`  ⚠ unresolved "all-except" negations (${negationGaps.length}) - NOT expanded to avoid false-positives:`);
  negationGaps.forEach((g) => console.log(`      ${g}`));
}
console.log(`  top unresolved nationality labels: ${topUnresolved.slice(0, 8).join(", ") || "none"}`);

// Re-emit the client-explorer slices (public/explorer/) so they always match
// the dataset just written. Also runs standalone via `npm run build` (prebuild).
// Slices are NOT chained here any more. They are a separate pipeline stage.
//
// Why: public/explorer/ is gitignored, so on a fresh CI clone it is always
// missing. While it was an output of this stage, the pipeline saw "missing
// output", rebuilt the dataset, and hit the shallow-clone sitemap guard - which
// broke every Vercel deploy. The dataset needs full git history; the slices only
// need src/data/dataset.json, which is committed. Separating them lets CI skip
// the first and always run the second.
//
// Run them with: node scripts/build-explorer-slices.mjs (or npm run data).
