# Data refresh, 2026-12-07

A two-week delta on top of the [2026-11-23 full re-verification](data-refresh-2026-11-23.md), which this branch
also merges. Nine regional agents searched for changes announced or in force between 20 Nov and 7 Dec and
resolved the 23 Nov watch list. Permissive edits needed an official page; restrictive ones followed the same
rules as 23 Nov. Run logs with verbatim evidence: `.data/refresh-2026-12-07/radar/` (gitignored).

**18 destination files and 2 fee files changed; 181 destinations untouched.** FX snapshot: 7 Dec 2026.
Sitemap guard: 199 countries dated, 11 distinct dates; 18 destinations dated 2026-12-07.

## Changes

| Destination | Change |
|---|---|
| China | 30-day visa-free entry for 49 countries extended to 31 Dec 2028 (MFA consular notice, 1 Dec) |
| South Korea | Temporary K-ETA exemption extended to 31 Dec 2027 (Ministry of Justice, 23 Nov) |
| Belarus | 38-country European visa-free scheme extended to 31 Dec 2027 |
| Brazil | Brazil-China 30-day exemption extended to 31 Dec 2028 (Itamaraty, 1 Dec) |
| Türkiye | Montenegrin ordinary passports need a visa from 7 Dec |
| Jordan | Azerbaijan visa-free, 90 days in 180, since 22 Nov |
| Venezuela | Panama visa-free from 28 Nov; no stay length published |
| Uzbekistan | Bahrain, Kuwait and Oman get 30 days, not 10 (correction) |
| Luxembourg | Investor residence permits abolished from 5 Dec |
| St Kitts & Nevis, Dominica | CBI closes to new applications 31 Jan 2029, ends 1 Jan 2030 |
| Malaysia | DE Rantau up to 4 years; tech income floor USD 36,000 |
| Australia | Condition 8503 in force since 28 Nov; AUD 1,500 onshore application charge |
| Solomon Islands | 30-day VOA for Solomon Islanders on foreign passports, 17 Nov to 31 Jan |
| India (fees) | e-Tourist visa free for Brunei, Cambodia, Laos, Singapore, Vietnam |
| Maldives (fees) | VOA now issued electronically |
| Canada, Austria, Albania, Kazakhstan | Dated notes only |

## Needs your decision

1. **Egypt visa on arrival.** A tourism-ministry circular (seen only as an image) says the QR-code VOA (USD 36)
   runs at Cairo only, other airports from March 2027. The Washington embassy page the file cites says all
   airports since 1 Sep. Kept as is.
2. **Ghana ETA stay.** Official pages say 30, 60 and 90 days. Kept 60.
3. **South Africa e-visa scope.** The `e_visa` entry covers "all visa-required nationalities"; the live portal
   accepts 38. Tied to the pending eta/e_visa call from 23 Nov.
4. **Uzbekistan → Jordan visa-free** rests on a news source; the MFA page lists Jordan only as e-visa.
5. **Qatar VOA for Pakistanis** reportedly restored on 1 Nov, but travellers were refused on 5 Dec. Not applied.
6. **Antigua CBI closure (2030)** reported by the state broadcaster only. Not applied.

## Re-check around 2 Jan 2027

| Date | Destination | What |
|---|---|---|
| 2026-12-30 | RUS | Visas for Montenegrin citizens |
| 2026-12-31 | MNG, ALB, MKD, IRL | Temporary waivers lapse unless extended (MNG 34 countries; ALB SAU/QAT; MKD visa holders; IRL UK-visa waiver) |
| 2027-01-01 | MYS | India visa exemption ends |
| 2027-01-01 | TCD, COG | Visa abolition for African nationals (COG bill still in Parliament) |
| 2027-01-01 | HUN | Guest Investor abolition, if Bill T/1123 passes |
| 2027-01-01 | EGY, MEX | Fee rises (EGY USD 30 → 33; MEX ~18%) |
| 2027-01-17 | ALB / KAZ | Albania ends visa-free for Kazakhstan; KAZ's reply unknown |
| 2027-01-31 | SLB | Diaspora VOA ends |
| 2027-02-11 | NZL | Kuwait waiver suspension ends |
| 2027 | EU | ETIAS launch, no date |

The January rebuild also rolls every page title to 2027 (`SEO_YEAR`).
