# Data refresh, 2026-11-23

Branch `data/refresh-2026-11-23`, checked out as a git worktree at `../earthvisa-data-refresh`, 8 commits on top of `main` (d4b5e41); the last one adds this report. **Not pushed, not deployed.** Review, then merge when ready.

## Decide before merging

1. **Sitemap re-dating.** 121 of 199 destination files carry a fact change, so their `countryLastUpdated` becomes 2026-11-23. A corridor is dated max(passport, destination), so 33,396 of 39,402 corridor URLs (84.8%) get a new `lastModified`. Every edit is a real fact change, so the commit is deliberately not in `COSMETIC_COMMITS`. It is still the same order of magnitude as the 2026-07-20 wave (91.8% of corridors, impressions down 97.7%; that was a 3-week-old domain).
   - (a) Ship as is.
   - (b) Stage it. Ship the 61 destinations whose access levels changed first (52.0% of corridors re-dated). Ship the 60 notes-only and programme-only ones about two weeks later. This needs the country commit split in two and the derived data rebuilt after each half.
2. **South Africa's ETA is classified as `eta`.** The ETA is issued to visa-required nationals, so in practice it is an online visa. The file already treated China, India, Indonesia and Mexico that way in July. This refresh extended the same treatment to 29 more nationalities (e.g. NGA, PAK, BGD, EGY). If you want it ranked as `e_visa`, move those 33 entries in `data/countries/ZAF.json` to `e_visa`.
3. **24 VFS corridors that VFS no longer publishes were kept**, not deleted: `afg-are aus-inr bfa-dnk blr-aut blr-bgr blr-cze blr-dnk blr-dom blr-fin blr-hrv blr-hun blr-irl blr-ltu blr-lva blr-mes blr-nor blr-svk blr-ukr egy-ita fra-phl gbr-inr sau-phl sgp-phl usa-phl`. They will keep showing checklists for application routes VFS may no longer run.
4. **Merging next to the uncommitted work on `main`.** The `main` working tree still holds two uncommitted `build-dataset.mjs` fixes. They are carried here unchanged as e105de6, so they merge cleanly. Its uncommitted `src/data/dataset.json`, `.build-manifest.json` and `fx-rates.json` are stale regenerations from 2026-09-04. If you merge this branch, drop those or take this branch's versions, then run `npm run data:force`.

## Commits

| commit | what |
|---|---|
| `e105de6` | Stop the dataset build dropping iso3 grants and ignoring Korea's carve-out |
| `cc7a30e` | Refresh the FX snapshot to 22 Nov 2026 |
| `8a6a008` | Refresh UK and Ireland visa refusal rates from their latest releases |
| `7bc66e1` | Re-crawl VFS Global checklists without the dash and whitespace churn |
| `ba1b626` | Re-verify visa fee schedules against official sources (76 destinations changed) |
| `88f667a` | Re-verify all 199 destination records against official sources (121 changed) |
| `5e06bef` | Rebuild derived data from the refreshed sources |

## Destination records: 121 changed, 78 byte-identical

Every one of the 199 destinations was re-checked against its own government sources, and an independent regional news radar listed 433 changes since June 2026. In-force radar leads the first pass had not covered went to targeted follow-up agents, which edited 6 more files. Each changed file then went to an adversarial verifier that re-read the sources and reverted anything permissive it could not confirm on an official page.
Verdicts: 237 confirmed, 27 corrected, 4 reverted (Latvia's fund-investor permit, whose fund does not exist yet; Qatar's Pakistan VoA; Solomon Islands visa-free for Hong Kong; one Philippines note). Each fact change is logged in the file as an `UPDATE (2026-11-23)` or `CORRECTION (2026-11-23)` line in `data_quality.validation_notes`, with its source.

Passport reach, ordinary passports, best level per corridor: 367 edges moved. 88 added, 39 removed, 20 upgraded, 131 downgraded, 89 stay-length changes.

### Access changes (61)

| | destination | change |
|---|---|---|
| AGO | Angola | PHL added to Angola visa free list for tourism from 2025-10-17 under Presidential Decree 193/25, 30 days per entry and 90 days per year. |
| ALB | Albania | IRN nationals can no longer use Schengen, EU, US or UK visas or residence permits for visa-free entry, and credential holders must now leave 3 days before expiry |
| ARE | United Arab Emirates | UAE suspended new visas for COD and SSD nationals from 6 June 2026 over Ebola, still in force; UGA suspension lifted November 2026, entry allowed 21 days after leaving. |
| ARG | Argentina | KWT ordinary passport holders with a valid US visa can enter via AVE e-visa from 2026-10-23; CBI amounts announced (USD 350,000 or 800,000), still unregulated, opening Q4 2026. |
| ARM | Armenia | Residence-permit visa exemption renewed for 111 nationalities, July 1, 2026 to July 1, 2027, SDN and YEM dropped; invitation-only list repealed June 16, 2026, e-visa opened except TGO |
| AUT | Austria | JAM and PHL diplomatic and service passports visa free 90/180 from 11 April 2026, KAZ biometric diplomatic from 1 May 2026, UZB from 1 December 2026, ETIAS delayed to 2027 |
| AZE | Azerbaijan | JOR gains visa free entry, 90 days per 180, from 2026-11-22; BIH and SGP gain unilateral visa free entry, 30 days per entry, 3 entries, 2026-08-01 to 2027-08-01 |
| BGD | Bangladesh | IDN and BRA added to visa on arrival, 30 days single entry, from 2026-09-03; investor NVR threshold cut to USD 100,000; Business visa stay raised to 90 days; Tourist visa multiple entry. |
| BHS | Bahamas | FSM becomes visa free for 90 days from 2026-10-31, HTI, DOM, SAU get 90 days visa free with US/UK/CAN/Schengen visas, BIH now needs a visa |
| BLZ | Belize | ZWE nationals now need a visa for Belize from October 2026, and the official page now lists Nauru as visa free, so the conflicting entry is cleared. |
| BRA | Brazil | Brazil extends visa free stays to 90 days for DNK, FRA, HUN, IRL, JAM, LCA, BHS, TWN now needs a visit visa, CHN gets 30 days from 2026-05-11 to 2026-12-31, FSM added |
| CHL | Chile | Chile now grants TJK diplomatic, official and service passport holders visa free stays up to 90 days from 15 Aug 2026 under Decreto 186, ordinary TJK passports still need visas. |
| CHN | China | KGZ and VNM added to Hainan 30-day visa-free entry (now 61 countries) and 240-hour visa-free transit (now 57), effective 2026-08-20, national visa-free list unchanged. |
| COL | Colombia | ISR added visa free for 90 days from 2026-09-04 under Resolution 12189; NIC removed from visa free, now entry only with a valid US or Schengen visa or residence permit. |
| CPV | Cabo Verde | Visa free entry added mid-2026 for CAN, CHN, USA, MAR, TLS (30 days), KOR, Macau (90), UKR (180); stays cut for BRA (30), RUS, STP (60); CMR, IND, RWA, TWN, TUR need no prior visa from 2026-01-01 |
| DZA | Algeria | FRA diplomatic and service passport holders lost visa free entry to Algeria from 2025-08-07 after Algeria ended the 2013 exemption agreement, notes updated |
| GHA | Ghana | From 2026-05-25, SGP, TTO, MUS, LSO, BWA, MWI, SWZ, TZA, UGA, ZWE, KEN, RWA, BRB, JAM, SYC need a free ETA, EGY ETA replaces VOA, USA eVisa stay 60 days |
| GNQ | Equatorial Guinea | BHS diplomatic and service passport holders now visa free under a reciprocal agreement effective 2026-07-11, stay length unspecified, ordinary BHS passports unchanged. |
| HKG | Hong Kong | NIC and SLB nationals now visa free for Hong Kong for up to 30 days from 2026-08-26, replacing the previous 7 day catch all; validation notes updated. |
| HND | Honduras | GBR nationals visa free for 90 days from 31 October 2026 under Acuerdo 005-SG-2026, reversing the August 2024 visa requirement; coverage of HKG and overseas territories passports is unverified |
| IDN | Indonesia | KAZ and BLR moved from visa on arrival to 30 day visa free entry, Macau added visa free, from 2026-07-09; Second Home Visa now needs USD 130,000 deposit. |
| IND | India | India added UGA to e-Visa eligibility with stays up to 180 days, effective 2026-09-10, after Uganda was declared Ebola-free. |
| IRL | Ireland | Ireland's visa waiver for holders of UK short-stay visas, covering 21 nationalities including IND, CHN, TUR and SAU, now runs to 31 December 2026, extended from 31 October 2026, effective 29 October 2026. |
| ISR | Israel | COL nationals can enter Israel with an ETA-IL for stays of up to 90 days from 2026-09-01, replacing the B/2 visa required since the exemption was suspended in May 2025. |
| KHM | Cambodia | CHN, HKG and MAC ordinary passports lost 14 day visa free entry when the pilot ended 15 October 2026, so from 16 October 2026 they need an e-Visa or visa on arrival. |
| KOR | South Korea | ATG, BWA, DMA, ECU, SLV added to K-ETA list with 90 day stays; Incheon IFEZ real estate residency program extended to December 31, 2027, previously valid until April 30, 2026. |
| KWT | Kuwait | Kuwait adds visa on arrival and e-visa for RUS and MAC, 90 days, removes visa on arrival for SRB (embassy visa now required), eligible list now 54 countries. |
| LBN | Lebanon | Lebanon suspended all work and visit visas for COD and UGA nationals over Ebola; from 2026-09-24, SYR holders of qualifying residence permits get up to 30 days' entry. |
| LBY | Libya | Libya opened 30 day e-visas to AFG, BGD, TCD, EGY, IRN, IRQ, MAR, NGA, PAK, SDN, SYR, YEM, KEN from 2026-07-15, BEN lost visa free status 2026-09-07, TWN, XKX removed. |
| MAR | Morocco | ALB visa free short stays now effective 15 August 2026, not 1 March 2025, which only announced the waiver, per Morocco's embassy notice relayed by Albania's MFA. |
| MMR | Myanmar | BLR ordinary passports visa free from 2026-07-08, 30 days per stay, 90 per year; Hong Kong VOA renewed to 2027-03-10; CHN, IND, JPN, KOR VOA extended to 2027; MYS 14 days now open ended |
| MNE | Montenegro | Visas required for RUS, TUR, BLR, SAU, CHN, NRU from 2026-11-01, APEC card entry ended; KAZ waiver ended 2026-10-01; BHR, QAT removed 2026-04; VUT also dropped. |
| MNG | Mongolia | Mongolia now grants DOM nationals visa free entry for up to 90 days on all passports under a bilateral agreement effective 2026-06-10. |
| MYS | Malaysia | IND visa exemption ends 1 January 2027 (MyVISA applications open 1 December 2026); from 1 September 2026 MEV limited to 31 nationalities, 4 purposes, unavailable to IND, dropped for CHN |
| NIC | Nicaragua | HKSAR passport holders keep visa free entry to Nicaragua, but maximum stay drops from 90 to 30 days from 2026-07-27, per HKSAR Government notice, not an official Nicaraguan source. |
| NRU | Nauru | ARE loses visa free access, RUS gains 14 days visa free from 2015-05-14, JPN and ESP diplomatic passports added, fee exempt list updated 2024-05-07, CBI offer runs to 2026-12-31 |
| NZL | New Zealand | KWT visa waiver suspended from 12 Nov 2026 to 11 Feb 2027, visa now required; NZeTA from Australia scheme for CHN and Pacific Islands Forum nationals extended until further notice |
| OMN | Oman | ESP special passports join diplomatic and service visa waiver from 2026-01-04, free 14 day tourist visa added from 2026-08-03 for unpublished countries, UZB ordinary exemption signed, not in force |
| PAN | Panama | DOM ordinary passports visa free for 90 days from 2026-06-30, LVA added visa free, STP now needs a visa, ECU eligible for Friendly Nations from 2026-09-01, Qualified Investor terms revised. |
| PER | Peru | MAR ordinary passport holders with any valid Schengen or US visa get visa free tourist entry, 183 days per year, from 2026-09-23; BLR, GEO, MKD, VAT added visa free 90 days. |
| PNG | Papua New Guinea | ARE moved from visa on arrival to visa free for 30 days, JPN and IDN visa on arrival now limited to diplomatic and official passports, icsa.gov.pg added as official domain |
| RUS | Russia | VNM gets 30 day visa free entry from 2026-10-15 to 2027-10-15, replacing a wrong 45 day entry; CHN visa free extended to 2027-12-31; MNE needs visas from 2026-12-30. |
| SAU | Saudi Arabia | Saudi Arabia adds e-visa for XKX, GUY from 2026-10-04 and MEX, BIH, SRB, MKD from 2026-11-05; UZB, TJK restored, MAC added; package e-visa from 2026-07-06. |
| SGP | Singapore | CHN holders of PRC Travel Document, HK SAR DOI or Macau SAR Travel Permit get 96 hour visa free transit with only an onward air, ferry or cruise ticket, from 2026-10-28 |
| SLB | Solomon Islands | From 2026-09-06 visa on arrival ends, most visitors need a USD 100 e-visa for 3 months; FJI, PNG, VUT get a free MSG e-visa; IND, ARE, IDN ordinary passports lose exemption. |
| SUR | Suriname | From 1 Sep 2026, DOM holders of a valid U.S. or Schengen visa can enter Suriname by paying the entry fee, staying up to 90 days. |
| TCD | Chad | Chad made BFA and MRT visa free and moved GMB, HTI, MUS and MYS to e-visa. Visa-free entry for all African nationals is planned from 2027-01-01. |
| THA | Thailand | From 2026-09-15 Thailand cuts visa free stays from 60 to 30 days for 58 nationalities incl USA, GBR, IND, removes 21 incl MEX, LKA, and drops 10 from VoA |
| TJK | Tajikistan | IRN visa free 30 days within 90 days from first entry at all border crossings from 2026-10-05, no longer air only; MDA stay capped at 90 days per 180 from 2026-04-01. |
| TLS | Timor-Leste | USA no longer visa-free, now needs a USD 30 visa on arrival, which is offered at all official air, land and sea posts and can be extended once for 30 days at USD 40 |
| TUR | Turkey | IRN visa-free extended to 90 days, DZA visa-free now under 15 or over 50 from 2026-07, e-visa removed for BTN, SLB, VUT, KHM, DMA, HTI, EGY age-exempt now e-visa |
| TWN | Taiwan | KHM loses TAC and group eVisa from 2026-08-01, LKA eVisa suspended 2026-08-12, RUS gains eVisa 2026-07-07, THA/BRN/PHL visa free extended to 2027-07-31, PHL and VNM TAC trimmed. |
| TZA | Tanzania | NGA moved from referral visa to visa on arrival, 90 days, effective 2026-09-25 under Gazette 246 of 2026; notes now say the older guidelines page is outdated. |
| UKR | Ukraine | SRB citizens now get visa free entry to Ukraine for up to 90 days within 180 days, up from 30 days within 60, which corrects an earlier data error. |
| URY | Uruguay | ALB ordinary passport holders removed from visa free list, now need a prior consular visa; the 2026-06-29 visa free entry was a mistake, diplomatic and service passports stay exempt. |
| UZB | Uzbekistan | IND ordinary passport holders with a valid multiple-entry AUS, USA, GBR, CAN, KOR, Schengen, NZL or JPN visa get 30 days visa-free from 2026-09-01, OMN agreement signed, not yet in force |
| VEN | Venezuela | SRB ordinary passports now visa free for 90 days in 180 under a reciprocal agreement, KGZ diplomatic and service passports get a 90 day stay limit. |
| VNM | Vietnam | IDN visa free stay cut from 30 to 14 days from 2026-07-15, TLS ordinary passports lose visa free entry, CHN tour groups to Khanh Hoa visa free from 2026-10-12 |
| VUT | Vanuatu | MAC removed from Vanuatu visa free list (120 days), now needs e visa like other non exempt nationalities, because the June 2026 grant came from Wikipedia, not an official source. |
| XKX | Kosovo | Belize (BLZ) loses visa-free entry and now needs a visa, per Government decision of 2026-11-16; Fiji (FJI) visa-free access ended earlier, effective 2025-12-19. |
| ZAF | South Africa | ETA access, 90 days, opened for 29 visa nationalities phased 2026-08-17 to 2026-09-25; stays cut CYP, MOZ, POL, THA to 30, PRY to 90; LSO, MUS raised to 90 |

### Programme / visa-catalogue changes only (20)

| | destination | change |
|---|---|---|
| ATG | Antigua and Barbuda | CBI residency rule corrected, ECCIRA 30-day requirement not yet in force, CIU still states 5 days in five years; 30-day Amendment Bill tabled 14 July 2026 (PM claims administratively implemented) |
| AUS | Australia | Condition 8503 No Further Stay mandatory on ETA 601, eVisitor 651, all Subclass 600 visas applied from 28 November 2026; Business Innovation visas get 20 places from 1 July 2026. |
| CUB | Cuba | Cuba residency and visa type notes now cite Law 171 (Migration Act, art. 49) and Law 173 (Aliens Act), in force since 1 November 2026, published 5 May 2026. |
| EGY | Egypt | Egypt visa on arrival fee rises to USD 36 (USD 30 plus USD 6 QR fee), digital QR code replaces sticker at all airports from 2026-09-01, eligibility and 30 day stay unchanged. |
| ERI | Eritrea | Eritrea's Melbourne consulate raised visa fees, Tourist now AUD 120 adults and AUD 80 under 18, Family Visit now AUD 150 adults and AUD 100 under 18. |
| ETH | Ethiopia | Ethiopia Golden Visa minimum corrected from USD 10,000 (the processing fee) to USD 10 million, or USD 5 million with substantial job creation, not yet issuing, unofficial sources. |
| GEO | Georgia | New D6 visa for minors coming to study, from 2026-09-01, also open to parents and siblings; D3 limited to adults and international-programme students; D1 to D4 capped at 90 days; transit 10 days |
| GIN | Guinea | Guinea raised visa fees from 1 August 2026, Tourist/Entry USD 80 to 100 with reciprocity fees for TUR USD 250, GBR USD 150, USA USD 185, VLS to USD 500 yearly. |
| ISL | Iceland | Iceland repealed its Long Term Visa for Remote Workers effective 2026-05-12, the replacement permit covers only family visits and artists, scientists, athletes, ETIAS launch now planned for 2027. |
| JAM | Jamaica | From 12 October 2026, HTI ordinary passport holders transiting Jamaica need a visa before arrival, per updated Transit Visa notes; existing visa requirement for HTI visiting Jamaica unchanged. |
| JOR | Jordan | From 2026-07-15, the CBI stock route rises to JOD 1.5M with a 5-year lock, Amra City JOD 1.5M is added as a new CBI route, and RBI property now starts at JOD 150K. |
| JPN | Japan | Japan discontinued its Transit Visa from 2026-07-01, so transit travellers now need a single or double entry Temporary Visitor Visa, and existing transit visas stay valid until expiry. |
| KNA | Saint Kitts and Nevis | CBI wind-down announced 13 Nov 2026 to preserve Schengen visa-free travel, applications still accepted until a final date is agreed with the EU, existing citizens unaffected |
| LUX | Luxembourg | Four investor residence permits marked pending abolition under Bill 8586, adopted 14 October 2026, not yet published; existing permits stay valid. ETIAS launch moved to 2027, no fixed date. |
| LVA | Latvia | Latvia abolished its real estate, subordinated liabilities and government bonds residence permits from 15 Sep 2026, and share capital permits now last up to 2 years, not 5. |
| MUS | Mauritius | Mauritius dropped its USD 50,000 investor permit; the only one left is the USD 100,000 Investor Occupation Permit, with turnover of MUR 5M from year 3 and MUR 8M for renewal, effective 2026-08-17. |
| PRT | Portugal | Portugal Golden Visa and D7 citizenship path rises from 5 to 10 years from 19 May 2026, 7 for CPLP and EU nationals, ETIAS launch slips to 2027 |
| TKM | Turkmenistan | Turkmenistan e-Visa portal operational since 2026-10-01 at evisa.migration.gov.tm, tourist, business up to 30 days, humanitarian categories, 1 to 7 working days, no eligible nationalities listed. |
| UGA | Uganda | Uganda Tourist Visa (Single Entry) note updated, yellow fever vaccination certificate no longer mandatory for entry, effective 2026-10-02 per official notice. |
| USA | United States | Added Trump Gold Card residency program, $1M gift plus $15,000 fee via Form I-140G, $2M corporate variant, LPR as EB-1/EB-2, open since Dec 2025, litigation pending |

### Notes only (40)

ETIAS launch moved from "Q4 2026" to "2027, no fixed date" (Polish MFA, 17 Nov 2026), in 28 Schengen files: BEL, BGR, CHE, CYP, CZE, DEU, DNK, ESP, EST, FIN, FRA, GRC, HRV, HUN, ITA, LIE, LTU, MCO, MLT, NLD, NOR, POL, ROU, SMR, SVK, SVN, SWE, VAT.

| | destination | change |
|---|---|---|
| AFG | Afghanistan | Residents of UZB can no longer get an Afghanistan e-Visa, making 20 barred residence countries. Tourist e-Visa processing now takes up to 28 days, USA fee USD 200, Express +USD 50. |
| BDI | Burundi | Burundi visa on arrival notes corrected, airport single entry visa costs 90 USD or euro equivalent, valid 1 month; $70 is the Washington DC embassy fee. |
| CAN | Canada | Ebola suspension of TRV, eTA and PR visas for residents of COD, UGA, SSD extended to Nov 27, 2026; DRC 21 day boarding ban since Jul 20, 2026; quarantine also extended. |
| COG | Republic of the Congo | Visa exemption bill for all African nationals approved by Council of Ministers 14 Oct 2026, ETA required, awaits Parliament, planned effective 2027-01-01, not yet in force. |
| KAZ | Kazakhstan | Notes now describe QazETA, a free authorisation for 85 visa free nationalities, phased in from 2026-11-01, voluntary until 2027-06-30, mandatory from 2027-07-01; entry levels unchanged. |
| KEN | Kenya | Since 5 Oct 2026, non-Kenyan visitors staying under 3 months must buy Kenya Inbound Travel Health Insurance, up to USD 44, including eTA-exempt non-EAC nationals; access levels unchanged. |
| MAC | Macau | AGO stays visa on arrival for 30 days, note added on the visa exemption agreement signed 4 Sep 2026, entry into force date not yet announced, source now gov.mo |
| MDA | Moldova | TJK stays visa free for 90 days in any 180, since Moldova and Tajikistan agreed to keep visa free travel for all passport types from 2026-04-01. |
| NPL | Nepal | Nepal e-visa now described as a fully online DoI ETA Visa, USD 30/50/125 for 15/30/90 days, live from 2026-08-17, visa on arrival still available |
| PRK | North Korea | USA ordinary passports stay invalid for travel to North Korea, with the restriction extended from September 1, 2026 through August 31, 2027 under Federal Register 2026 14601. |
| SYC | Seychelles | Added visa waiver agreement with TJK for all passport types, signed 2026-09-23, not yet in force, 30 days per visit, 90 days yearly; travel authorisation still required. |
| TGO | Togo | Notes only, official Togo portal now confirms all African nationals are visa exempt for up to 30 days with a 24h travel declaration, so the outdated gaps were removed |

## Other sources

- **Visa fees:** 76 of 199 destination files changed, 240 row edits, each with an official source and a verbatim quote. Examples: UAE tourist visa AED 252/352 to 200/300, ESTA USD 40.27 to 40.62, Guinea e-visa USD 80 to 100, Morocco e-visa published (MAD 770 / 1,100), Nepal online e-visa tiers, Solomon Islands USD 50 + 50 lodgement, El Salvador's USD 12 tourist card abolished. `amount_usd` is recomputed from the new FX snapshot.
- **VFS checklists:** full re-crawl. 612 corridors changed and 34 are new; the 24 VFS dropped are listed above. Text that differed only by en/em dashes or whitespace kept its committed form, which avoided about 380 no-op file rewrites. `vfs-crawl.mjs` now ends files with a newline so future crawls do not churn every file.
- **Refusal rates:** UK moved to year ending June 2026 (2025 Q3 to 2026 Q2). Ireland was republished 30 Sep 2026. US is unchanged: FY2026 is not published yet.
- **FX:** 22 Nov 2026 snapshot. The previous one was from 28 Jul, 118 days old.

## Verification

- `npm run data:check`: clean. Sitemap guard: 199 countries dated, 10 distinct dates.
- `scripts/lib` tests 11/11 pass. `npm run mobile:verify`: the bundle is compute-equivalent to the dataset (1,461 cases).
- Every country and fee file parses. Edited entries were checked for valid iso3 codes, numeric stays, boolean `source_official` and known levels; none of these problems are new.
- Churn check: at most 3 format-only changed lines per file. Each is the trailing comma needed to append a log line.
- `next build` (Turbopack) compiles and prerenders all 3,432 static pages from the refreshed data. Built after `npm ci` against this branch's lockfile.

## Watch list: re-check around 2 Jan 2027

| date | destination | scheduled change |
|---|---|---|
| 2026-11-28 | AUS | Condition 8503 (no further stay) mandatory on visitor 600, ETA 601 and eVisitor 651 grants |
| 2026-12-01 | ZAF | Legacy e-Visa portal switched off; short-stay applications move to the ETA platform |
| 2026-12-30 | RUS | Visas required for Montenegrin citizens (reciprocity) |
| 2026-12-31 | CHN | Unilateral 30-day visa-free entry for 48 countries expires unless extended (MFA 'studying' it) |
| 2026-12-31 | KOR | Temporary K-ETA exemption for 22 countries expires; no extension announced |
| 2026-12-31 | BLR | Unilateral visa-free entry for 38 European countries expires; no extension announced |
| 2026-12-31 | BRA | Brazil-China reciprocal 30-day exemption expires unless extended |
| 2026-12-31 | ALB / MNG | Temporary seasonal waivers (ALB: SAU, QAT; MNG: 34 countries) lapse |
| 2027-01-01 | MYS | India visa exemption ends (Immigration Dept notice, 17 Nov 2026); already noted in the file |
| 2027-01-01 | TCD / COG | Visa abolition for all African nationals announced (COG with an ETA) |
| 2027-01-01 | HUN | Guest Investor Programme abolition bill |
| 2027-01-15 | PHL | 14-day visa-free entry for mainland Chinese nationals ends or is renewed |
| 2027 | EU | ETIAS launch (no date yet); Cyprus Schengen entry targeted for 1 Jul 2027 |

## Pipeline notes

- **The dataset dates lag one commit when derived data is committed alongside its source.** The `dataset` stage hashes its inputs but not git history, so `npm run data` before the commit bakes in the previous dates. 3589090 shows it: CYP, EGY and JAM changed on 2026-08-22, but the committed dataset still dated them 07-17/07-11. This branch commits sources first, then runs `npm run data:force` and commits the derived files. Hashing git history into the stage would fix it properly, but that would also make shallow CI clones rebuild the dataset and trip the sitemap guard, so it needs a design decision.
- `data/vfs/_index.json` is not written by any script and is stale (1,206 corridors; 1,240 files now).
- Run artefacts (per-destination reports with verbatim evidence quotes, adversary verdicts, radar, fee reports) are in `.data/refresh-2026-11-23/` in the main checkout, which is gitignored.
