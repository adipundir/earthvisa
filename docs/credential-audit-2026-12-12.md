# Credential-entry audit, 12 Dec 2026

Every destination's conditional_access re-checked against its own official sources (8 regional passes). Per-country change logs below.

---

# G1 credential-entry audit (Africa A–G), 2026-12-12

Note: Firecrawl had 0 credits; all pages fetched with WebFetch / curl.

## DZA Algeria
- scoped: Hungary residence_permit, visa_on_arrival (regularization visa via accredited agency, southern provinces only) -> scope entry; conditions clarified (citizens + RP holders, agency boarding authorisation). Source: https://embbudapest.mfa.gov.dz/news-and-press-releases/algerian-great-south-tourist-destination-new-visa-issuance-measures
- scoped: Slovenia residence_permit, visa_on_arrival -> scope entry; same source.

## CPV Cabo Verde
Source for all: https://boe.incv.cv/Bulletins/DownloadAct?id=89461 (Extrato do Despacho 244/GMAI/2026, BO II Série 14, 23 Jan 2026, rectifying 244/GMAI/2025; in force 1 Jan 2026). Old source (id=88471, original 2025 despacho) only exempted EU residence permits.
- fixed + scoped: EU residence_permit, visa_free -> source moved to rectified act, conditions rewritten (verbatim clause III.3.b), scope entry.
- fixed + scoped: UK residence_permit, visa_free (same).
- fixed + scoped: US residence_permit, visa_free (same).
- fixed + scoped: Canada residence_permit, visa_free (same).
- fixed + scoped: Brazil residence_permit, visa_free (same).
- added: Iceland residence_permit, visa_free, entry (was wrongly folded into the "EU" entry).
- added: Liechtenstein residence_permit, visa_free, entry.
- added: Switzerland residence_permit, visa_free, entry.
- added: San Marino residence_permit, visa_free, entry.
- added: Vatican City residence_permit, visa_free, entry.

## CIV Côte d'Ivoire
- REMOVED: issuer "any" residence_permit, visa_free (any nationality, any country's residence permit -> no visa). The cited SNEDAI FAQ (https://snedai.com/faq-visa-biometrique/) only says "Est-il nécessaire de solliciter un visa lorsqu'on est en possession d'un titre de séjour ? Non." In context this means an Ivorian titre de séjour; reading it as "any foreign residence permit grants visa-free entry" is implausible and false-permissive. Issuer "any" also breaks schema.

## EGY Egypt
- fixed + scoped: US / UK / Schengen / Canada / Australia / Japan / New Zealand visa (7 entries), visa_on_arrival, 30 days, entry. Old source (egyptembassy.net) no longer states the used-visa rule; re-sourced to Egyptian Embassy Rabat consular FAQ https://cs.mfa.gov.eg/en/MOR/faq?page=2 ("Citizens holding a valid and previously used visa for those countries may obtain a visa on arrival at Egyptian airports"; 30-day stay). Subtype now "valid ... visa that has already been used"; unused visa -> apply at embassy. Exclusions updated to current pre-approval list (added Palestine, Syria, Bangladesh; Iraq kept). Note: page is written for Moroccan citizens; general applicability rests on the Dec 2020 decree.
- fixed + scoped: US permanent_resident (Green Card valid 6+ months), visa_on_arrival, entry. Source https://egyptembassy.net/consular-services/visas-travel/visa-requirements/ ; added QR e-VOA note (since 1 Sep 2026), updated exclusions.
- fixed + scoped: UK residence_permit, visa_on_arrival, entry. The cited page (https://egyptconsulate.co.uk/visas/) only requires a UK RP for visa applications AT the consulate, not VOA. Conditions corrected, flagged UNVERIFIED via `notes`.
- scoped + flagged: Schengen residence_permit, Canada permanent_resident, Australia / Japan / New Zealand residence_permit (VOA) -> scope entry, `notes` = UNVERIFIED (no official Egyptian page found), exclusions updated.

## No credential rules found / nothing to change (no credential entries in file)
AGO, BEN, BWA, BFA, BDI, CMR, CAF, TCD, COM, COG, COD, DJI, GNQ, ERI, SWZ, ETH, GAB, GMB, GHA, GIN, GNB.
- ETH: Wikipedia claims VOA for residence-permit holders of listed countries; checked the official page (https://www.evisa.gov.et/information/touristOnArrivalVisa, JS bundle) - current VOA is nationality-based only, no residence-permit route. Not added.
- BWA, AGO, GAB, DJI, GHA, DZA: Wikipedia leads checked, no credential rules.

## Could not verify
- EGY: visa on arrival for holders of UK, Schengen, Australia, Japan, NZ residence permits and Canada PR (kept, flagged in `notes`).
- EGY: visa on arrival for GCC-residence-permit holders (reported by Wikipedia for Indians) - no official Egyptian source found; NOT added.
- EGY: whether the used-visa VOA route survives the new electronic VOA system (visaonarrival.gov.eg is a JS app with no readable eligibility text).
- DZA: the Budapest notice is undated (footer 2023); still on the official site.

---

# G2 credential-entry audit (Africa: KEN to TGO)

Totals: 0 added, 1 fixed, 2 removed, 30 scoped (all `entry`; no transit-only credential rules exist in G2 files).
Files were edited by replacing only the `conditional_access` array, using each file's existing indent (1 or 2 spaces) and array style, so the rest of each file is byte-identical. All 25 files parse.

## SOM Somalia
- REMOVED: issuer `any`, type `visa` ("multiple-entry visa"), visa_free, eligible "any". False-permissive. AIC A 10/2025 (https://aip.scaa.gov.so/eAIC/HC-eAIC-2025-10-A-en-GB.html, fetched) only says travellers holding "multiple-entry visas, residence permits, or UNLP" are exempt from the **eTA** requirement. In a Somali immigration notice these are Somali-issued multiple-entry visas and residence permits (news leads say existing multiple-entry visa holders keep using them until expiry). The notice grants no visa-free entry to holders of any country's visa. With issuer `any`, every user who entered any visa (for example a Japan visa) was shown Somalia as visa-free.
- REMOVED: issuer `any`, type `residence_permit`, visa_free. Same reasoning and source.
- SCOPED entry: United Nations laissez-passer (eTA-exempt per the same AIC).

## MAR Morocco
- SCOPED entry: all 18 e-visa credential rules (residence permits: EU, US, Canada, UK, Japan, Norway, Switzerland, New Zealand, Israel, Australia, UAE; visas: US, Australia, Canada, UK, Ireland, New Zealand, Schengen). All are level e_visa. Source in file: https://diplomatie.ma/en/launch-electronic-visa-evisa.
- Not changed: diplomatie.ma, in.diplomatie.ma, consulat.ma and acces-maroc.ma all rejected fetches this session ("Request Rejected" WAF / JS template), so no add or fix could be backed.

## STP São Tomé and Príncipe
- SCOPED entry: Schengen visa, visa_free 15d; US visa, visa_free 15d. Source in file: https://www.smf.st/noticiaSingle.php?loock=noticiasSingle&idnews=20. That URL failed this session with an expired TLS certificate, so it is not re-verified.

## MWI Malawi
- SCOPED entry: SADC, COMESA, UN, AU and ADB laissez-passer (type `other`), visa_free. Source: https://mec.org.mw/wp-content/uploads/2025/07/Immigration-Amendment-Regs-2024-2.pdf

## SDN Sudan
- FIXED: eligible_nationalities `["SAU"]` changed to `["Saudi Arabia"]`, because the schema requires English names and the ISO3 code would never match.
- SCOPED entry: Sudan Ministry of Investment letter (business visa_free). Still Wikipedia/Timatic-sourced (`source_official: false`).

## KEN Kenya
- No credential rules. Checked https://evisa.go.ke/general-information (fetched): the eTA exemptions cover Kenyan permits, EAC and other listed nationals, airside transit on the same aircraft, laissez-passers, some diplomatic passports and British military. There is no foreign-visa or foreign-residence-permit rule. Nothing to change.

## MUS Mauritius
- No credential rules. Checked https://passport.govmu.org/passport/?page_id=605 (fetched): exemptions are EU passports, diplomatic passports and UN/COMESA/SADC/INTERPOL/AfDB documents. The only transit rule is a 24h transit visa. There is no foreign-visa rule. A lead claiming Mauritius waives visas for US/UK/Schengen visa holders is not supported by the official page, so nothing was added.

## No credential rules found (leads checked, nothing to add or scope)
LSO, LBR, LBY, MDG, MLI, MRT, MOZ, NAM, NER, NGA, RWA, SEN, SYC, SLE, ZAF, SSD, TZA, TGO. Each was checked against its Wikipedia visa-policy article as a lead, and none lists any rule based on a foreign visa or residence permit. Their files have no credential entries, so nothing changed.

## Could not verify
- MAR UAE residence-permit e-visa entry: still sourced from Wikipedia (`source_official: false`). It is plausible (Moroccan embassy Abu Dhabi launch, March 2024, per news and Fragomen leads), but no official page could be fetched. Kept.
- MAR possibly missing rules: a Japan **visa** (Wikipedia lists Japan for visas and permanent residence; the file has only a Japan residence permit) and an Ireland residence permit. Not added because no official page was fetchable. Also not checked against official text: whether the "minimum 90/180 days validity" and "non-electronic visa only" conditions are still current.
- MAR all 18 entries: the official source (diplomatie.ma) blocks automated fetching, so the entries were not re-verified this session.
- STP Schengen/US visa entries: smf.st has an expired TLS certificate and could not be re-read. The existing subtype says "visa or resident permit", but the quoted official text mentions only visas ("visto Schengen válido ou um visto válido dos Estados Unidos"). The residence-permit part rests on Wikipedia.
- SOM UNLP entry: level visa_free is an interpretation of "exempt from eTA".
- SDN Saudi business-letter entry: Timatic 2018 via Wikipedia only. No official Sudanese source was found.
- Expired-visa acceptance: no G2 destination's official text says expired visas count, so `accepts_expired` was added nowhere.

---

# G3 credential audit report (2026-12-12)

Files: data/countries/{TUN,UGA,ZMB,ZWE,AFG,ARM,AZE,BHR,BGD,BTN,BRN,KHM,CHN,CYP,GEO,IND,IDN,IRN,IRQ,ISR,JPN,JOR,KAZ,KWT,KGZ}.json
Only `conditional_access` was changed; every other key was checked to be identical to the original. All 25 files parse. 111 credential entries now carry `scope`, and all are `"entry"`. No transit-only credential rules exist in this group. No source in this group says expired or previously issued visas count, so `accepts_expired` was not added anywhere.
Note: Firecrawl had no credits left, so pages were read with WebFetch and curl.

## Per destination

### GEO Georgia
- removed: 2 entries with issuer "any of 50 qualifying states" (visa and residence permit). The build cannot resolve that issuer, so it ended up as an OTHER_CRED chip. Source: https://matsne.gov.ge/en/document/view/2867377
- added: 34 entries, visa_free, 90 days in any 180, scope entry, eligible "any". For each of these issuers there is one visa entry and one residence-permit entry (the US one is permanent_resident): US, Canada, UK (incl. overseas territories and Crown Dependencies), Ireland, Schengen (all 29 Schengen states are named individually in the Ordinance), Cyprus, Australia, New Zealand, Japan, South Korea, Israel, UAE, Bahrain, Qatar, Saudi Arabia, Kuwait, Oman. Source: https://matsne.gov.ge/en/document/view/2867377 (Ordinance 256, list plus note that the visa or permit must be valid on the day of entry)
- condition on the 12 Gulf entries: from 16 May 2025, nationals of 17 states need a Gulf credential that is multiple-entry and valid for at least 1 year on the day of entry. The 17 states are Afghanistan, Bangladesh, Ghana, Ethiopia, Eritrea, Yemen, Cameroon, Côte d'Ivoire, DR Congo, Morocco, Nigeria, Pakistan, Somalia, Syria, Sudan, Tanzania and Uganda. Source: https://matsne.gov.ge/ka/document/view/6478000 (Ordinance 122, read in Georgian)
- fixed: 16 e-visa entries, one per nationality, with issuer "Schengen|OECD" were merged into 12 entries, one per issuer, covering the same 16 nationalities. Issuers: Schengen, Mexico, Chile, Colombia, Costa Rica and Turkey, each as visa and as residence_permit. Level e_visa. Source: https://www.evisa.gov.ge/geovisa/countries/index.html (re-verified: a Schengen visa, any OECD visa, or a Schengen/OECD residence permit counts as the supporting document)
- 4 passport_type entries left untouched.

### ARM Armenia
- fixed: the combined issuer "US | EU Member States | Schengen | UAE | Bahrain | Qatar | Saudi Arabia | Kuwait | Oman" was being turned into US Green Card only by credId's regex. It is now split into 9 residence_permit entries: US, EU, Schengen, UAE, Bahrain, Qatar, Saudi Arabia, Kuwait, Oman. Level visa_free, 180 days, same 111 nationalities. This is a temporary exemption from 1 Jul 2026 to 1 Jul 2027, and the permit must be valid for at least 6 months and be a physical card or sticker. Source: https://www.mfa.am/en/visa/ (re-verified)

### JOR Jordan
- fixed (false-permissive): 9 VoA residence-permit entries (EU, GCC, US Green Card, Australia, Canada, UK, Japan, South Korea, EFTA) had `eligible_nationalities: "any_restricted_except"`. resolveNatList turns that into ANY, so Afghanistan, Bangladesh, Iran and Nigeria were wrongly shown VoA. Changed to `"any"` plus `excluded_nationalities: [Afghanistan, Bangladesh, Iran, Nigeria]`.
- removed: 5 visa_free entries for Syria and Yemen (EU, GCC, EFTA, Canada residence permits and US Green Card). Their only source was Wikipedia, and visa-free entry for Syrians and Yemenis is implausible. Syrians and Yemenis holding these permits are still covered by the VoA entries above.
- fixed: 3 entries for Iraqi nationals holding a Schengen, UK or US visa (VoA). Nationality changed from "IRQ" to "Iraq" and source_official set to false (Wikipedia source, could not verify).
- EFTA residence permit entry: source_official set to false (Wikipedia).
- scoped: all 12 remaining credential entries.

### KWT Kuwait
- fixed: GCC residence entry, visa_on_arrival or e-visa, stay up to 3 months. Source changed from a wego blog to the official MOI portal, https://kuwaitvisa.moi.gov.kw/. I read the portal's own tourist-visa instructions (assets/i18n/en.json). Conditions now state: GCC residence valid 6 months, the portal's list of eligible professions, visa valid 1 month, stay up to 3 months. Added `excluded_nationalities` Afghanistan, Bangladesh, Iran, Iraq, Pakistan and Yemen as a conservative step, because media report these exclusions.
- fixed: 6 US/UK/Schengen visa and residence e-visa entries. Kept, with source_official still false. Added the same 6-country exclusion as a conservative step.

### KGZ Kyrgyzstan
- fixed: eligible_nationalities changed from ISO3 codes to English names (10 entries). Content unchanged. Scoped entry.

### TUN Tunisia
- fixed: issuer string normalised to "GCC". Added a caveat that no official source was found and that the facility may have been withdrawn. Level visa_on_arrival, 15 days, scope entry. Source is still non-official: gulfnews.

### AZE Azerbaijan
- fixed and re-verified: UAE resident visa holders get an airport visa, visa_on_arrival, 30 days. Source: https://migration.gov.az/en/page/49. Conditions now note that the old extras (6-month validity, Syria/Iraq/Afghanistan exclusions) are not on the official page.

### IDN Indonesia
- re-verified and scoped: Singapore PR holders get visa-free entry, 30 days, only via certain checkpoints. Source: https://www.imigrasi.go.id/wna/daftar-negara-voa-bvk-calling-visa/daftar-negara-bebas-visa-kunjungan

### CYP Cyprus
- scoped and re-verified (gov.cy page read via curl): all 13 credential entries. These cover Schengen visa and residence permit, Bulgaria, Croatia and Romania national visas and permits, refugee and stateless travel documents, UN/CoE laissez-passer, and Cyprus permits. The Turkey and Azerbaijan exclusions are present. No content changes.

### Scope only, no content change
- UGA: Uganda residence (1), laissez-passer and UK military (2).
- AFG: arrival visa on invitation letter (1).
- BHR: GCC residence and GCC visit visa e-visa (2). The eligibility form was re-checked on evisa.gov.bh.
- BTN: SAARC sticker (1).
- CHN: APEC card (1).
- IND: OCI and the UAE prior-visa VoA (2).
- JPN: UN laissez-passer (1).

### No credential rules found or present
ZMB, ZWE, BGD, BRN, KHM, IRN, IRQ, ISR, KAZ. I searched IRQ for rules based on holding a US/UK/Schengen/GCC credential and found none from official sources.

## Could not verify (kept, flagged)
- KGZ: all 10 entries. mfa.gov.kg returned 502 for the whole session, mfa.kg did not resolve, and the invest.gov.kg pages returned 404.
- JOR: the 8 embassy-sourced VoA entries. The jordanembassy.org.au site has closed, and moi.gov.jo timed out. The reported change from 6 to 4 months validity is not applied.
- JOR: the EFTA residence entry and the Iraq + Schengen/UK/US visa entries (Wikipedia only).
- KWT: US/UK/Schengen e-visa entries. They are not in the portal text, though widely reported in Aug 2025. The portal still lists a profession restriction for GCC residents.
- TUN: GCC residence VoA. No official page was found, and a 2023 report says it was withdrawn. It is a removal candidate if this can't be confirmed.
- AZE: the extra conditions described above.
- Lead not added: Bahrain VoA/eVisa for holders of US/UK/Schengen visas (no official text found).

---

# G4 credential-entry audit (2026-12-12)

Legend: added / fixed / removed / scoped. Format: change | issuer | level | source

## LAO, MDV, MNG, MMR, NPL, PRK, PAK, LKA, TJK, THA, TLS
- No credential entries in these files, and I found no official third-country-credential rules for them. Not edited.

## LBN
- scoped entry | GCC residence_permit (businessmen, directors, CEOs, doctors, engineers, lawyers; 11-month visa) | visa_on_arrival | https://www.general-security.gov.lb/en/posts/38 (re-verified, Fifth Article)
- scoped entry | "other" residence_permit, Syrians only | visa_on_arrival | https://www.general-security.gov.lb/uploads/syrian-entrance2026.pdf (re-verified, row 1 of the 24/09/2026 table)

## MYS
- added x4 | Singapore, Thailand, Indonesia, Brunei visa (India + China nationals arriving from that country) | visa_on_arrival, 15 days, RM200, listed ports only | https://www.kln.gov.my/web/ind_new-delhi/post/visa-on-arrival-for-indian-nationals (this matters for Indians after visa-free entry ends 31 Dec 2026)

## OMN
- scoped entry x14 (US/Canada/UK/Schengen/Australia/Japan visa + residence permit, GCC residence; Group 2 nationals; 14 days visa-free) | https://www.fm.gov.om/en/visitors/entry-visas/ (re-verified; country list unchanged)
- fixed | Group 2 list: "Maldive Islands" -> "Maldives" (the canonical name)
- fixed | GCC residence (any nationality, Type 29A): visa_on_arrival/28d -> e_visa/null. The official page describes an online OMR 5 service and gives no stay length. | https://gov.om/en/w/get-a-gcc-resident-visa

## PHL
- fixed | issuer "USA" -> "US" (India entry)
- scoped entry | all 14 existing credential entries (China AJACS 7d; India AJACSSUK visas 30d; SEVUA; MECO ETA)
- added x7 | India + residence_permit from Australia, Japan, US, Canada, Schengen, Singapore, UK | visa_free 30d | https://evisa.gov.ph/page/policy?l1=Non-Immigrant+Visas&l2=Free+to+enter+the+Philippines+without+Visa (the page says "visas or residence permits")

## QAT
- scoped entry x7 (GCC A2; US/UK/Canada/Schengen/Australia/NZ A3)
- fixed x6 | A3 entries: level eta -> e_visa (paid QAR 100 application) | source left as hayya.qa/en/faq (see could-not-verify)

## SAU
- scoped entry x7 (US/UK/Schengen tourist or business visa used at least once; US/UK/EU PR; GCC residence) | VOA | Tourist Visa Regulations PDF, Art. 6(2)(b-d), re-verified

## SGP
- fixed/split | 1 combined entry (issuer "Australia, Canada, Germany, ... USA", type visa_or_long_term_pass) -> 7 entries: Australia, Canada, Schengen (good for entry into Germany/Switzerland), Japan, New Zealand, UK, US | visa_free_transit, 96h, scope transit, India only | https://www.ica.gov.sg/enter-transit-depart/entering-singapore/visa-free-transit-facility (updated 25 Nov 2026)

## KOR
- fixed (false-permissive) | all 5 entries were level visa_free with no transit marking. They are the B-2 "Tourist in Transit" programme, which only applies when travelling between the issuing country and home or a third country, so they are now level visa_free_transit, scope transit.
- fixed | the `ineligible_nationalities` key is now `excluded_nationalities` (same 23 countries)
- fixed/split | the "Schengen" entry included the UK and Ireland. It is now split into Schengen, UK, Ireland and Cyprus visa entries.
- added | permanent_resident entries for US, Canada, Australia, UK, EU ("valid visa (including permanent residency)")
- Total: 13 entries | https://overseas.mofa.go.kr/us-newyork-en/brd/m_25545/view.do?seq=12&page=1

## SYR
- removed | basis "held_credential", Lebanese nationals with "valid residence permit in any foreign country" -> VOA. The source was inyourpocket (unofficial) and the claim was vague ("possibly"). Reporting on Syria's 2025 rule says it required a SYRIAN residency, a Syrian spouse/child, or General Security approval, not a foreign residence permit. That makes the entry likely wrong and false-permissive.

## TKM
- scoped entry | the LOI-based visa on arrival (not a third-country credential; left as is)

## TUR
- fixed/rebuilt x8 | Schengen, US, UK, Ireland x (visa, residence_permit) | e_visa 30d | https://www.mfa.gov.tr/visa-information-for-foreigners.en.mfa (the old evisa.gov.tr source is JS-only and returned no content)
- removed nationality | Taiwan. The MFA row only says "provided that they meet certain conditions" and does not state the visa/residence-permit condition.
- added nationalities | Bhutan, Solomon Islands, Vanuatu (the MFA rows state the Schengen/US/UK/Ireland visa or residence permit condition)
- not added | Algeria: the conditional e-Visa covers only ages 15-18 and 35-50, and the engine cannot model age, so adding it would be false-permissive for ages 19-34.

## ARE
- scoped entry | 10 India entries
- added | India + UK visa, India + Schengen (EU member-state) visa | visa_on_arrival | https://www.uae-embassy.org/visas-services/visas-for-non-us-citizens ("valid visa or residence permit ... from the United States, a European Union member state, or the United Kingdom", valid 6+ months)
- fixed/split | 1 combined entry (issuer "US, EU member states, UK, Singapore, ...") -> 9 residence_permit entries (US, EU, UK, Singapore, Japan, South Korea, Australia, New Zealand, Canada) for Indonesia, Vietnam, Thailand, Philippines, Kenya, South Africa | VOA 60d | https://icp.gov.ae/en/media-center/icp-expands-eligibility-for-uae-entry-visa-for-nationals-of-certain-countries/

## UZB
- fixed/split | 1 combined entry (issuer "Australia, USA, UK, ...") -> 8 entries: Australia, US, UK, Canada, South Korea, Schengen, New Zealand, Japan; India only; multiple-entry business/tourist visas only | visa_free 30d | https://lex.uz/ru/docs/8450765 (Decree UP-180)

## VNM
- scoped entry | APEC ABTC entry (not a third-country visa rule; left as is)

## Expired credentials
- No source in G4 says that expired or previously issued visas are accepted, so no `accepts_expired` was set. The one exception: Singapore's VFTF accepts a used Single Journey Visa on the direct trip home. That is noted in conditions only.

## Could not verify (kept, noted)
- QAT A3 "Visa with ETA" (US/UK/Canada/Schengen/Australia/NZ visa or residency) and A2 details. hayya.qa/en/faq no longer shows these rules, the visitqatar.com visa pages are JS widgets, and london.embassy.qa timed out. The rules are real per many secondary sources, so I kept them with a note in conditions.
- OMN Type 29A stay length / on-arrival availability (page gives neither).
- TUR: the claim on the old evisa.gov.tr source that "previously used or unused single-entry visas accepted" could not be re-read, so I dropped it from conditions.
- LBN Syrian transit row (24h transit with destination visa) was not modelled because it has no specific issuer.
- Formatting: several files (LAO, LBN, MDV, MNG, OMN, PAK, PHL, LKA, SYR, TLS, UZB) mix styles (inline scalar arrays and inline dicts inside conditional_access). I rewrote only the conditional_access array text, kept unchanged entries byte-for-byte, and checked that all other keys are identical.

---

# G5 credential-entry audit (2026-12-12)

Files: `~/Documents/Projects/earthvisa-launch/data/countries/<ISO3>.json`. I changed only `conditional_access`, and kept each file's existing formatting (indent, inline arrays, trailing newline) by splicing in the new array.
Backups of the original files are in `/private/tmp/evb/audit/g5backup/`.

## Per destination

### YEM
- No credential rules found. No change.

### ALB
- Removed EU visa entry ("multiple-entry visa used in issuing EU state"). Source: VKM 858/2021 (consolidated) point II.A.3, which covers only Schengen, US, UK and UAE credentials, not Cyprus or Ireland. https://asp.gov.al/wp-content/uploads/2024/11/2-vendim-2021-12-29-858-iperditesuar-LEJE-QENDRIMI-DOKUMENTACION-1.docx
- Removed EU residence_permit entry for the same reason.
- Fixed (stay changed from null to 90/180, conditions rewritten, Iran exclusion applied to all including UAE, scope set to entry):
  - Schengen visa (visa_free)
  - Schengen residence_permit
  - US visa
  - US permanent_resident
  - UK visa
  - UK residence_permit
  - UAE 10-year residence_permit

  The unsupported "leave 3 days before visa expiry" clause was dropped. New source: https://punetejashtme.gov.al/wp-content/uploads/2024/09/II-NR.3-REGJIMI-I-VIZAVE-PER-TE-HUAJT-INFO-PER-TE-HUAJT.pdf (MFA), with the VKM docx above as the legal basis.
- Scoped the EU refugee/stateless travel-document entry as entry and moved its source to the MFA PDF.

### AND
- Fixed Schengen visa, visa_free. The old source (outbound visa search for Andorrans) did not support the rule. New source is https://www.govern.ad/en/travel-to-andorra, which requires a double- or multiple-entry Schengen visa. Stay changed to null because the page states none. Scope: entry.

### AUT (bmi.gv.at list of visa-required countries, footnote 3 = Visum A exemptions)
- Fixed Schengen Type C visa: transit, changed to a real entry rule (visa_free, 90/180). Source: https://www.oesterreich.gv.at/en/themen/menschen_aus_anderen_staaten/visum_fuer_oesterreich/Seite.3550020
- Fixed Schengen Type D visa: transit, changed to entry (visa_free, 90/180). Same source.
- Scoped as transit (`visa_free_transit`, "AIRPORT TRANSIT ONLY" added to conditions). These were FALSE-PERMISSIVE: they were stored as `visa_free` with no scope.
  - Schengen residence_permit
  - Ireland residence_permit
  - Cyprus residence_permit
  - Andorra, Canada, Japan, San Marino, UK and US residence_permit
  - Ireland, Cyprus, Canada, **Japan** and **US** visas
  - Bulgaria and Romania visas: now limited to national visas issued before 31 Mar 2024
  - Croatia visa: now limited to national visas issued before 1 Jan 2023

  The routing condition was also corrected to "to the issuing country or any other third country, or returning". Source: https://www.bmi.gv.at/202/Fremdenpolizei_und_Grenzkontrolle/Visumpflichtige_Laender/start.aspx

### BLR
- Removed 11 entries that were outbound rules for Belarusian travellers, taken from the left column ("Belarusian citizens ... to") of the MFA table. They are not entry rules for Belarus:
  - El Salvador × 4: Russia residence_permit, US visa, Canada visa, Schengen visa
  - Mexico × 6: US, Canada, Japan, UK and Schengen visas, plus US/other permanent residence
  - North Macedonia × 1: Schengen C visa, 15 days

  All were FALSE-PERMISSIVE. Source: https://mfa.gov.by/en/visa/freemove/general/ (checked in the HTML: these items are the first `<td>` in their rows and carry the `***` "for reference, confirm with the destination's mission" marker).
- Scoped as entry: the Schengen/EU used multiple-entry visa rule for 12 nationalities (30 days, via airports only). Verified at https://mfa.gov.by/en/visa/freemove/airport/
- Scoped as entry: the Russia visa and Russia residence_permit rules (Union State visa-recognition agreement). Verified at https://mfa.gov.by/en/visa/viezd_vyezd/agreement/

### BEL
- Scoped 4 entries as entry. The dofi.ibz.be source now blocks automated fetching (JS check), so I could not re-verify it.

### BIH
- Scoped 6 entries as entry (Schengen, EU and US multiple-entry visas and residence permits, 30 days). Source: the official BiH embassy page (last updated 2019). I could not find a newer page on mvp.gov.ba or sps.gov.ba.

### BGR
- Scoped the Schengen visa entry as entry.
- Added 4 transit rules for **Turkey** nationals, `visa_free_transit`, 5 days, only when travelling between Turkey and the issuing state:
  - Schengen visa
  - EU visa
  - Schengen residence_permit
  - EU residence_permit

  Source: https://www.mfa.bg/upload/161580/02_07_2026_EN_VisaRegime_for_foreigners_ordinary_passports-1.pdf (note 2).

### HRV
- Removed the Schengen LTV visa entry. It claimed any LTV visa admits to Croatia, which is false-permissive: LTV visas are valid only for the states named on them. Also, Decision 565/2014 no longer applies because Croatia has been in Schengen since 2023.
- Fixed Schengen Type C visa: dropped the obsolete pre-Schengen "two/multiple entries" rule and rewrote the conditions.
- Fixed Schengen Type D visa and Schengen residence_permit: conditions rewritten for the post-2023 Schengen rules.
- New source for all three fixes: https://mvep.gov.hr/consular-information-130483/visas-180450/visa-requirements-overview-180451/180451
- Scoped the EU family residence card entry as entry.

### CZE, DNK, EST, FIN, FRA, GRC, HUN, ISL, ITA, LVA, LUX
- Scoped all credential entries as entry. No content changes.
- Re-verified this session: EST (vm.ee), ITA (esteri.it), ISL (island.is), LVA (mfa.gov.lv), HUN Type D (delhi.mfa.gov.hu).
- Not re-verified because the sites blocked fetching or the pages have moved: CZE ipc.gov.cz (timeout), DNK, FIN, FRA, GRC, LUX.

### DEU
- Scoped 3 entries as entry: Schengen residence_permit, Schengen visa C/D, EU family card. Verified at auswaertiges-amt.de FAQ pages 606744 and 606848.
- Scoped 9 entries as transit, changed to `visa_free_transit` with "AIRPORT TRANSIT ONLY" added. These were FALSE-PERMISSIVE (stored as `visa_free`):
  - EU/Schengen visa or permit
  - US, Canada and **Japan** visas
  - US, Canada, Japan, Andorra and San Marino residence_permits

  Source: https://www.auswaertiges-amt.de/en/visa-service/buergerservice/faq/33-transit/606710

### IRL
- Fixed the UK visa SSVWP entry: re-sourced to the official October 2026 programme PDF, which says it "is to continue until 31 December 2026". https://www.irishimmigration.ie/wp-content/uploads/2026/10/Irish-Short-Stay-Visa-Waiver-Programme-October-2026.pdf
  **ACTION: this entry must be removed after 31 Dec 2026 unless the programme is renewed.**
- Scoped all 5 entries as entry. BIVS re-verified at https://www.irishimmigration.ie/coming-to-visit-ireland/british-irish-visa-scheme/

### LIE
- No credential entries. Nothing added: llv.li sits behind a CAPTCHA.

### LTU
- Added Schengen visa, visa_free, 90 days.
- Added Schengen residence_permit, visa_free, 90 days.
- Source for both: https://home-affairs.ec.europa.eu/policies/migration-and-asylum/eu-immigration-portal/international-service-provider-lithuania_en ("With the visa or residence permit issued by another Schengen State, you are allowed to stay in Lithuania for up to 90 days within a 180-day period"). The Lithuanian national sites (urm.lt, migracija.lt, *.mfa.lt) block fetching.

### MLT
- Fixed the subtype of the Schengen residence_permit entry: it wrongly read "Type C short-stay or Type D" and now reads "valid residence permit issued by another Schengen state". Scope: entry.

## Expired-visa acceptance
- No destination in G5 accepts expired visas, so no `accepts_expired` was added.

## Could not verify / follow-ups
- **BGR:** mfa.bg HTML is behind Radware. The existing Schengen-visa entry was kept; only the 2026 PDF was readable.
- **ALB:** punetejashtme.gov.al English HTML is behind Incapsula. I used the official MFA PDF and the State Police copy of VKM 858 instead.
- **BIH:** the only official source is the 2019 embassy page.
- **BEL, CZE, DNK, FIN, FRA, GRC, LUX, MLT:** national sites blocked fetching, so the existing entries were kept as they were and only scoped. FIN's third entry cites https://home-affairs.ec.europa.eu/policies/schengen/visa-policy_en, which now returns 404 and needs a new source.
- **Missing coverage (not added because I could not fetch a source):**
  - AUT: entry for holders of residence permits from other Schengen states
  - Several Schengen states: Type C / D / residence-permit entries (e.g. BEL, CZE, DNK, EST, FRA, GRC, HUN, ITA, LUX, MLT lack some of them)
  - LIE: all of them
- **IRL:** the "Ireland visa (BIVS)" entry is really a rule for entering the UK; it is harmless in IRL.json but redundant.
- **AND:** stay length is not stated officially, so `max_stay_days` was set to null.

---

# G6 credential audit (2026-12-12)

Only `conditional_access` was changed, and only in the G6 files. Every remaining credential entry now has a `scope`. No `accepts_expired` flags were added: none of the official sources in this group say expired visas count.

## MDA Moldova
- scoped: all 5 credential entries (EU residence permit, Schengen, UK, US, Canada visas) set to entry.
- fixed: Oman added to `eligible_nationalities` on all 5 entries. The MFA page marks "Sultanat of Oman [2]". Source: https://mfa.gov.md/en/content/visa-regime-foreigners
- note: Japan is not an accepted issuer. The MFA page says the stay runs "during validity" of the visa or permit; the file's 90 days was kept.

## MCO Monaco
- added: Schengen visa, visa_free, 90 days, entry. Source: https://monservicepublic.gouv.mc/en/thematiques/transports-et-mobilite/voyages/visiter-monaco/sejourner-a-monaco

## MNE Montenegro
- verified: Japan IS on the official list, for both visas and residence permits. The visa list is Schengen, Australia, Bulgaria, Japan, Canada, New Zealand, Ireland, Romania, US and UK; residence permits from the same set count too. Stay is 30 days, capped at the visa's expiry. Source: https://www.gov.me/en/article/visas
- scoped: all 18 existing entries set to entry, including the refugee travel document and UN laissez-passer entries.
- added: APEC Business Travel Card, visa_free, 30 days, entry (same gov.me page).

## NLD Netherlands
- removed: entries 7-17, 11 Caribbean-Netherlands rules. They apply only to Aruba, Curaçao, Sint Maarten and the BES islands, but they sat in NLD.json and would have shown as visa-free entry to the European Netherlands via US, Canada, UK or Ireland visas or permits. That is false-permissive. There is no ABW, CUW, SXM or BES file to move them to. Source of the original rules: https://www.netherlandsworldwide.nl/caribbean-visa/visa-needed-caribbean
- removed: entries 3-6, MVV exemptions from ind.nl/en/mvv-exemptions for EU long-term residents, Blue Card holders, researchers and intra-corporate transferees. They only waive the long-stay MVV when applying for Dutch residence; they are not visitor entry rules. They would have shown permits from non-Schengen states (Cyprus, Ireland) as visa-free entry.
- fixed: entry 2, Schengen residence permit, rewritten as a short-stay rule (visa_free, 90 days in any 180, entry). Source: https://ind.nl/en/travelling-within-the-schengen-area-with-a-residence-permit-or-visa
- added: Schengen Type C visa, visa_free, 90 days, entry (same ind.nl page).

## MKD North Macedonia
- scoped: 5 entries set to entry.
- fixed: added the end date to the UK, US and Canada visa entries. The decision is temporary and runs 1 Jan 2026 to 31 Dec 2026. Source: https://mfa.gov.mk/en-GB/konzularni-uslugi/informacii-za-vlez-vo-rsm

## NOR Norway
- scoped: 2 entries (Schengen residence permit; Ireland/Cyprus family-member residence card) set to entry.
- added: Schengen Type C visa, visa_free, 90 days, entry. Source: https://home-affairs.ec.europa.eu/policies/schengen/visa-policy/applying-schengen-visa_en

## POL Poland
- scoped: 2 entries (Schengen residence permit, Schengen D visa) set to entry.
- added: Schengen Type C visa, visa_free, 90 days, entry. Source: https://www.gov.pl/web/mswia-en/entry-and-residence-conditions-for-foreign-nationals-in-poland

## PRT Portugal
- fixed / false-permissive: entries 2-10 (Canada, Japan and US visas; Annex V residence permits from Canada, Japan, US, UK, Andorra and San Marino) changed from visa_free entry to scope transit, level visa_free_transit, `max_stay_days` null. They are only AIRPORT TRANSIT visa exemptions.
  - `eligible_nationalities` is now limited to nationals who need an airport transit visa for Portugal: Afghanistan, Bangladesh, Democratic Republic of the Congo, Eritrea, Ethiopia, Ghana, Iran, Iraq, Nigeria, Pakistan, Somalia and Sri Lanka, plus Portugal's own list of Guinea, Senegal and Uzbekistan.
  - Source: https://vistos.mne.gov.pt/en/short-stay-visas-schengen/general-information/who-needs-a-visa
- fixed: entry 1, Schengen visa, rewritten from an airport-transit-only description to a real short-stay entry rule (visa_free, 90 days). Source: https://home-affairs.ec.europa.eu/policies/schengen/visa-policy/applying-schengen-visa_en

## ROU Romania
- scoped: entries 0-3 (Schengen uniform visa, Schengen D visa, Schengen residence permit, EU long-term resident) set to entry.
- removed: Cyprus visa and Cyprus residence permit entries. They came from the pre-accession transit rules (Decisions 895/2006 and 565/2014) and appear to have lapsed when Romania joined Schengen fully on 1 Jan 2025. The current IGI page lists only Schengen documents and EU long-term residence. The Border Police page that still lists Cyprus is clearly stale: it cites Regulation 562/2006, repealed in 2016, and lists Croatia, which joined Schengen in 2023.
- fixed: Bulgaria visa, Bulgaria residence permit, Switzerland residence permit and Liechtenstein residence permit changed from 5-day transit-only (old toronto.mae.ro source) to entry, 90 days in 180. All four issuers are now Schengen states. Source: https://igi.mai.gov.ro/en/coming-travelling-to-romania/

## RUS Russia
- scoped: 3 entries (Belarus visa, Belarus residence permit, APEC card) set to entry.
- verified: the Russia-Belarus mutual visa recognition agreement has been in force since 11 Jan 2025. E-visas are excluded, and Ukrainian citizens follow a special procedure. Source: https://mfa.gov.by/en/visa/viezd_vyezd/agreement/ (Belarusian MFA; it is a party to the agreement).

## SRB Serbia
- scoped: 7 entries set to entry. Verified: Schengen, UK, EU-member-state and US visas, and Schengen, EU and US residence permits, give 90 days in any 6 months, capped at the document's validity. Source: https://www.mfa.gov.rs/en/citizens/travel-serbia/visa-requirements

## SVK Slovakia
- scoped: 4 entries set to entry.
- added: Schengen Type C visa, visa_free, 90 days, entry. Source: https://home-affairs.ec.europa.eu/policies/schengen/visa-policy/applying-schengen-visa_en

## SVN Slovenia
- scoped: 3 entries set to entry.

## ESP Spain
- scoped: 2 entries set to entry.
- added: Schengen Type C visa, visa_free, 90 days, entry. Source: https://home-affairs.ec.europa.eu/policies/schengen/visa-policy/applying-schengen-visa_en

## SWE Sweden
- added: Schengen Type C visa, visa_free, 90 days, entry. Source: https://home-affairs.ec.europa.eu/policies/schengen/visa-policy/applying-schengen-visa_en
- added: Schengen residence permit, visa_free, 90 days, entry. Source: https://www.migrationsverket.se/English/Private-individuals/Visiting-Sweden/Visit-Sweden-up-to-90-days---apply-for-a-visa.html

## CHE Switzerland
- scoped: 3 entries set to entry.

## GBR United Kingdom
- fixed / false-permissive: all 10 entries (US, Canada, Australia and NZ visas; their permanent residence documents; EEA common-format residence permit; EEA D visa) changed from visa_free to scope transit, level visa_free_transit.
  - They cover only Direct Airside Transit Visa exemptions and the Transit Without Visa scheme. Landside transit must end by 23:59 the day after arrival. They do not allow a visit.
  - `source_url` moved to the readable carriers page: https://www.gov.uk/government/publications/uk-visa-requirements-list-for-carriers/uk-visa-requirements-for-international-carriers
- added: Ireland visa (biometric visa endorsed BC / BC BIVS), transit, visa_free_transit (same carriers page).

## ATG Antigua and Barbuda
- scoped: 8 entries set to entry. Verified: visa on arrival, 30 days, single entry, US$100, for holders of US, Canada, UK or Schengen visas or residence cards. Source: https://immigration.gov.ag/visa-services/visa-on-arrival/

## ARG Argentina
- scoped: 9 entries set to entry.
- fixed: entry 0 (India + US visa) source changed to https://csidn.cancilleria.gob.ar/en/visas-foreign-citizens, which lists B1/B2, B2, J, B1, O, P, E and H-1B.
- verified: the AVE (US$400) is still current on https://esing.cancilleria.gob.ar/en/electronic-travel-authorization-ave-4

## BHS Bahamas
- removed: entries 0-1, US Green Card and Canadian PR for ANY nationality, visa_free 30 days. The current immigration.gov.bs entry pages have no general rule like this. PR alternatives exist only for Dominican Republic and Haiti, and the page tells other visa nationals (for example Cuba) that they "must obtain a visa". Likely false-permissive.
- removed: entries 2-5, India visa on arrival with US, UK, Canada or Schengen visas. This came from a 2020 mofa.gov.bs notice that has been superseded.
- removed: entries 6-9, India visa-free with US, UK, Canada or Schengen PR. The current page says India qualifies only with a visa, and "All other ordinary passport holders must obtain a visa".
- fixed: India added to the US, UK, Canada and Schengen visa entries (visa_free, 3 months, visa needs at least 6 months' remaining validity). Source: https://www.immigration.gov.bs/entry-requirements/before-your-arrival/
- scoped: the remaining 8 entries set to entry.

## BRB Barbados
- scoped: 4 Haiti entries (UK, US, Canada and Schengen permanent residents) set to entry. Verified from the text of the official PDF ("permanent residents of UK, USA, Canada Schengen countries & Green card holders"). Source: https://www.foreign.gov.bb/wp-content/uploads/2025/11/Updated-visa-list-May-09-2025-002.pdf

## BLZ Belize
- scoped: 5 entries set to entry. Verified: multiple-entry US, Canada or Schengen visa, or US/Canada PR, gives a 30-day exemption. Source: https://immigration.gov.bz/visa/visa-who-qualify/

## SMR, UKR, BOL
- No credential rules found; no changes.

## Could not verify
- SMR San Marino: no official San Marino page found saying Schengen visas are accepted, so nothing was added.
- ARG entry 6 (Kuwait + US visa + AVE, argentina.gob.ar normativa 431505): not re-fetched; kept.
- ARG India + US visa: the two consulate pages disagree. esing says only B2 or B1/B2 under Resolution 353/2025; csidn lists more categories, including H-1B. The broader list was kept, citing csidn.
- RUS: no Russian-side official page fetched; the Belarus MFA page was used.
- ROU Cyprus removal: no official text found that explicitly says the Cyprus recognition ended. The removal is based on full Schengen accession plus the current IGI page not listing Cyprus.
- Schengen D-visa entries for SWE and NOR were not added. EUR-Lex (Schengen Borders Code) returned empty pages, and no national page naming D visas was found.
- Airport transit visa exemptions (Visa Code Art. 3(5): US, Canada or Japan visas; Annex V residence permits) were added only where they already existed (PRT). They are not modelled for NLD, NOR, POL, ROU, SVK, SVN, ESP, SWE or CHE.

## Site-code observation (not edited)
- `scripts/build-dataset.mjs` line 309 maps issuers matching `ireland|cyprus|romania|bulgaria|...` to the `SCHENGEN_VISA` / `EU_RESIDENCE` chips. Irish-visa-only rules (MNE Ireland, GBR Ireland) will therefore appear under "Schengen visa".

---

# G7 credential-entry audit (Americas), 2026-12-12

Every credential entry in the G7 files now has `scope`. There are 132 credential entries in total: 130 `entry` and 2 `transit`. Only `conditional_access` was edited in each file. Each file's existing formatting was kept as it was. GUY and KNA had no trailing newline before the edit and still have none. All 25 files parse.

## Per destination

### BRA Brazil
- No credential rules found. Brazil has no visa-or-residence-based exemptions. The file has passport_type entries only and is unchanged.

### CAN Canada
- scoped: US permanent_resident, visa_free (eTA- and visa-exempt): entry. Source: https://www.canada.ca/en/immigration-refugees-citizenship/services/visit-canada/entry-requirements-country.html
- scoped: US visa, eta (eTA program for 17 countries): entry. Source: https://www.canada.ca/en/immigration-refugees-citizenship/services/visit-canada/eta/eligibility/eta-x.html (re-read; the 17-country list including IDN/MYS is confirmed)
- fixed + scoped: Canada visa, eta: entry. Added `accepts_expired: true` and `expired_within_years: 10`, because the page says "held a Canadian visitor visa in the past 10 years". Same URL.
- FIXED + scoped: US visa, Transit Without Visa (TWOV) program for IDN/PHL/THA/TWN. The level was wrong: it was `visa_free` and is now `visa_free_transit`, with scope `transit`. Source: https://www.canada.ca/en/immigration-refugees-citizenship/services/visit-canada/transit/without-visa/eligibility.html
- added: China, US visa, China Transit Program, `visa_free_transit`, scope transit, 24h. Source: https://www.canada.ca/en/immigration-refugees-citizenship/services/visit-canada/transit/without-visa/china-transit-eligibility.html

### CHL Chile
- scoped: 4 existing entries, all entry, re-verified:
  - IND, US visa: https://www.chile.gob.cl/nueva-delhi/visas/visas
  - DOM, US visa: https://www.chile.gob.cl/santo-domingo/informacion-sobre-visas
  - CHN, US visa and Canada visa: https://www.chile.gob.cl/beijing/noticias/visa-de-estados-unidos-o-canada
- added: IND, US permanent_resident (Green Card), visa_free 90. Source: the New Delhi page ("incluyendo Green Card").
- added: CHN, US permanent_resident (Green Card), visa_free 90. Source: the Beijing page.

### COL Colombia
All Colombia entries now cite https://cancilleria.gov.co/normograma/compilacion/docs/resolucion_minrelaciones_5488_2022.htm (Res. 5488/2022, art. 3 C as amended by Res. 3717/2023, arts. 4-5). The old source was an unofficial UN-stats PDF.
- fixed: US visa, 8 nationalities. Requires at least 180 days validity. Removed the unsupported "C1 transit excluded" claim.
- fixed: US residence_permit. The resolution says any valid residence permit, not only permanent residence.
- fixed: Schengen visa (at least 180 days validity).
- added: Schengen residence_permit, same 8 nationalities. It was missing.
- removed: the "Pacific Alliance" and "Andean Community (CAN)" entries, because those are not valid issuers. Replaced them with one permanent_resident entry per issuer: Chile, Mexico, Peru, Bolivia and Ecuador. All are visa_free 90 with scope entry.

### CRI Costa Rica
- scoped: 11 entries, all entry. Issuers: US visa and residence, Canada visa and residence, Schengen C and D, EU/UK/Iceland/Norway/Switzerland residence.
- The source https://migracion.go.cr/visas/ blocks automated fetches (HTTP 411/Cloudflare), so the content could not be re-read. See "could not verify".

### CUB Cuba
- No credential rules found; no change.

### DMA Dominica
- No credential rules on https://dominica.gov.dm/services/passports-and-travel-documents-non-nationals/do-i-need-a-visa-to-enter-into-dominica. The existing `transit` and `vessel_passenger` entries are non-credential and were left alone.

### DOM Dominican Republic
- scoped: all 9 entries, entry. Decree 691-07 was re-verified at https://servicios360.mirex.gob.do/visas/
- FIXED: The Schengen entry was typed `residence_permit` but the decree only covers *residencia permanente*. Changed to `permanent_resident`. Before, a temporary EU residence permit would have matched, which was false-permissive.
- The Cuban + US Green Card entry was re-verified at https://www.godominicanrepublic.com/travel/entry-requirements (official tourism-ministry site).

### ECU Ecuador
- No credential rules found; no change.

### SLV El Salvador
- scoped: US, Canada and Schengen visa entries, all entry. These keep their 40-nationality Category C exclusion list.
- REMOVED: the issuer `"other"` residence_permit entry. It said legal residence in any other country gives visa_free entry. It had an invalid issuer, no country list, and no supporting rule, so it was false-permissive.

### GRD Grenada
- No credential rules found; no change.

### GTM Guatemala
- scoped: 8 entries, all entry:
  - US, Canada, Schengen and Mexico visas
  - US, Canada, EU and Mexico residence permits
- FIXED (false-permissive): all 8 entries had `eligible_nationalities: "any"` with no exclusions. The rule only applies to Category B nationals, so Category C nationals were wrongly shown as visa-free. I added an `excluded_nationalities` list to each entry. It is the CA-4 Category C list already recorded for El Salvador, used as a stand-in because Guatemala's own list (igm.gob.gt/clasificacion-de-paises) blocks fetching. The conditions text says this.
- Visa-holder rule confirmed at https://guatemalainindia.com/visas-category-b/ (Embassy of Guatemala in India): "Nationals of the category B countries with valid visas only from the USA/Canada/Schengen or Mexico would not require a visa".

### GUY Guyana
- scoped: 12 entries, all entry.
- The Guatemala entries (US Green Card and US/Canada/Schengen visas) are re-verified at https://minfor.gov.gy/visa-information
- The Honduras and Mexico entries are kept but unverified. See below.

### HTI Haiti
- No credential rules; no change.

### HND Honduras
- No credential entries.
- The `documentary_condition` entry (Costa Rica with US/Canada visa) is a non-credential basis and was left alone.
- I could not find an official Honduran source for a US/Canada/Schengen visa exemption, so I added nothing.

### JAM Jamaica
- scoped: 9 existing entries, all entry. Re-verified at https://jamaica-brussels.be/entry-into-jamaica/ (Embassy of Jamaica) and https://congenjamaica-ny.org/requirements-for-entry-into-jamaica/ (Consulate General NY).
- added: Dominican Republic with a valid US, UK, Canada or Schengen visa, visa_free 30. That is 4 entries, one per issuer. Source: jamaica-brussels.be.
- fixed: US Green Card entry, `max_stay_days` changed from 90 to null. The source gives no stay length; the immigration officer sets it at the port of entry.

### MEX Mexico
- scoped: 13 entries, all entry.
- fixed: the 8 permanent-resident entries (US, Canada, Japan, UK, Schengen, Chile, Colombia, Peru) now cite the INM traveller guide: https://www.gob.mx/cms/uploads/attachment/file/863649/OCTUBRE_GUIA_DEL_VIAJERO.pdf. Two reasons:
  - The consulmex UK page only states the PR rule for UK ILR.
  - The Peru entry had cited an unrelated SAE page.
- fixed: the 5 visa entries now note that a used single-entry visa is not accepted. Source: the INM guide. The consulmex UK page was re-read through WebFetch.

### NIC Nicaragua
- No credential entries. mint.gob.ni blocks fetching, and I found no official rule. Nothing added.

### PAN Panama
- scoped: 9 existing entries, all entry. Decree 521 and Decree 196/2024 re-verified at https://www.embassyofpanama.org/visas-1
- added: residence_permit for Canada, UK, EU, Australia, Japan, South Korea and Singapore, visa_free 30. These were missing. Decree 521 art. 1 says "valid Visa or Residence" from these issuers.

### PRY Paraguay
- No credential rules found. mre.gov.py blocks fetching; no change.

### PER Peru
- scoped: 25 entries, all entry.
- DS 069-2016-RE (China) re-verified: https://busquedas.elperuano.pe/dispositivo/NL/1423003-3
- DS 033-2026-RE (Morocco) re-verified: https://www.gob.pe/institucion/rree/normas-legales/8433751-033-2026-re
- fixed: Chile, Colombia and Mexico permanent_resident entries, `max_stay_days` changed from 183 to 180. DS 061-2016-RE art. 2 says 180 days within six months: https://busquedas.elperuano.pe/dispositivo/NL/1408499-13

### KNA / LCA / VCT (Saint Kitts and Nevis, Saint Lucia, Saint Vincent and the Grenadines)
- No credential rules found. SVG has no visa requirement at all (foreign.gov.vc). No changes.

### SUR Suriname
- scoped: 2 entries (Dominican Republic with a US or Schengen visa, entry fee paid online), entry, level e_visa kept.
- The source https://suriname.vfsevisa.com/ is Cloudflare-blocked, so the entries are unverified. See below.

## Could not verify (kept, scope added)
- **CRI**: migracion.go.cr/visas blocks fetches. Not re-read:
  - the 11 entries
  - the Group 3/4 eligibility claim
  - whether Japan, Korea or Australia visas also qualify
- **SLV**: rree.gob.sv and transparencia.gob.sv block fetches. The US, Canada and Schengen visa entries and the Category C exclusion list were not re-read.
- **GTM**:
  - igm.gob.gt and minex.gob.gt block fetches.
  - The residence-permit entries (from the IGM-015-2025 PDF, art. 10) are unverified.
  - The Category C exclusion list is a CA-4 stand-in (see above).
- **GUY**: the Honduras and Mexico entries (8) cite eservices.iss.gov.gy/eligible-countries-landing-permit, which now returns 404. The MFA page lists Mexico only for diplomatic, official and service passports, and does not list Honduras. Wikipedia (a lead only) lists both, citing the MFA. I kept them but they are doubtful; consider removing them.
- **SUR**: the Dominican Republic entry-fee rule. vfsevisa.com blocks fetches.
- **PER**: the India decree (DS 006-2017-RE) page only renders a PDF viewer. I kept it unchanged.
- **COL**: the Mercosur residence exemption was not checked. Res. 5488 art. 6 covers treaty-based exemptions; I added nothing for it.
- **PAN**: not modelled. Resolution 16024/24430 lets restricted nationalities, including India, transit Panama if they hold a US, Canada, Australia, Korea, UK, Singapore or EU visa or residence.
- **HND / NIC / PRY / ECU / GRD / KNA / LCA**: no official source reachable that states a credential rule, so nothing added.

---

# G8 credential-access audit (2026-12-12)

## TWN Taiwan (top priority)
Sources: NIA TAC portal notice https://niaspeedy.immigration.gov.tw/nia_southeast/doMessage?language=1 (plus portal front page https://niaspeedy.immigration.gov.tw/nia_southeast/?language=1); BOCA eVisa eligibility https://www.boca.gov.tw/cp-181-8051-69fbd-2.html
- Replaced all 20 previous credential entries with 37 rebuilt ones (the North Korea `activity` entry was not touched).
- FIXED level e_visa -> eta for all TAC entries. The TAC is a free online pre-registration (the official page states no fee).
- FIXED max_stay_days 30 -> 14 for all TAC entries. The current NIA page says 14 days from the day after arrival. The 30-day figure came from a 2017 BOCA page that is now out of date. The TAC itself is valid 90 days, multiple entry, at most 6 TAC entries per calendar year.
- FIXED issuer "Republic of Korea" -> "South Korea".
- ADDED/FIXED TAC entries (scope entry, eta, 14 days) for India, Indonesia, Laos, Myanmar and Vietnam, each issuer x {visa, residence_permit, permanent_resident}:
  - US, Canada, UK, Schengen, EU: accepts_expired=true, expired_within_years=10. The EU issuer is new, because NIA says "any of EU and Schengen countries" (this covers Ireland and Cyprus).
  - Japan, South Korea: accepts_expired=true, 10 years. Vietnam is excluded (since 14 Sep 2023). The traveller must show proof of entering Japan/Korea; the portal also accepts an onward ticket to Japan.
  - Australia, New Zealand: valid only, no accepts_expired. NIA requires an Australian or NZ e-visa to still be valid on entry, and both countries issue visas electronically.
  - Previously several issuers had only some document types, and "expired within 10 years" was only in free text. Now every issuer has all three types with structured accepts_expired.
- ADDED Indonesia + Japan Visa Waiver Registration (issuer Japan) -> TAC eta 14 days.
- FIXED prior-ROC-visa/ARC-within-10-years entry: e_visa -> eta, 14 days, accepts_expired, 10 years. Also added the exclusion for Project Kuan-Hong "P" visas.
- Cambodia stays off every list (TAC ended 1 Aug 2026). The Philippines is off (excluded from TAC since 2013 and now visa-free).
- FIXED eVisa credential rules (e_visa, scope entry). They are now split per issuer/type: Schengen visa, Schengen residence permit, US visa valid for more than 180 days, US resident certificate. Colombia has no end date. Armenia, Kazakhstan and Uzbekistan have the document requirement 31 Mar 2026 - 31 Mar 2027. Stay is null because the page does not state it.

## URY Uruguay — source https://www.gub.uy/ministerio-interior/comunicacion/publicaciones/regimen-visas-admision
- ADDED India (e-passport with chip) + valid US / Canada / UK / Schengen visa -> visa_free, scope entry (note 12; first entry via Carrasco, Colonia or Laguna del Sauce; tourism, business or conferences). This was missing.
- scoped (entry) the 6 existing China (US/Canada/UK/EU) and Dominican Republic (US/UK) entries. Changed nationality codes "CHN"/"DOM" to English names. Re-verified against notes (9) and (10).

## NZL New Zealand
- scoped (entry) the China + Pacific Islands Forum Australian-visa NZeTA scheme. Re-verified: it continues "until further notice". https://www.immigration.govt.nz/visit/what-you-need-to-visit-new-zealand/chinese-and-pacific-island-visitors-travelling-from-australia/
- FIXED "Republic of Marshall Islands" -> "Marshall Islands". The old name did not resolve to an ISO3 code, so Marshallese were silently dropped.
- scoped (entry) the Portugal-PR and Taiwan-PR visa-waiver qualifiers. https://www.immigration.govt.nz/visit/what-you-need-to-visit-new-zealand/visa-waiver-countries-and-territories/
- ADDED issuer Australia, permanent_resident, any nationality -> eta (NZeTA, no visitor levy), resident visa on arrival, indefinite stay, scope entry. https://www.immigration.govt.nz/visas/australian-resident-visa
- ADDED issuer Australia, visa, any nationality travelling TO Australia -> transit at Auckland with an NZeTA instead of a Transit Visa, eta, scope transit, under 24 hours. https://www.immigration.govt.nz/visit/transiting-through-new-zealand/transiting-through-new-zealand-to-another-country/

## XKX Kosovo — https://arkivi.mfa-ks.net/en/sherbimet_konsullore/505/kategorit-e-veanta-t-liruara-nga-viza/505.html
- scoped (entry) the Schengen residence permit and Schengen multi-entry visa entries (visa_free, 15 days). Re-read on the MFA page.
- FIXED (false-permissive) refugee/stateless travel-document entry. Issuer was "EU | Schengen | UK | US | Canada | Australia | Japan", which build-dataset credId maps to US_VISA. That told any US visa holder Kosovo is visa-free. Changed basis to "travel_document" with a string credential (same pattern as MAC.json), so it maps to OTHER_CRED.
- FIXED (false-permissive) Laissez-Passer entry. Issuer "UN | NATO | OSCE | Council of Europe | EU" mapped to SCHENGEN_VISA via `\beu\b`. Changed to basis travel_document in the same way.

## FJI Fiji
- scoped (entry) the Cook Islands / NZ-passport entry. Not otherwise changed. Note: issuer New Zealand with type "passport" maps to the NZ_VISA chip. It is only scoped to Cook Islands nationals, so this is low risk, but it is really a passport rule.

## PNG Papua New Guinea
- scoped (entry) the APEC ABTC and China tour-group VoA entries. These are not visa-held rules, so I left them as they were.

## No credential rules found / nothing to change
TTO, USA, VEN, AUS, KIR, MHL, FSM, NRU, PLW, WSM, SLB, TON, TUV, VUT, VAT, PSE, HKG, MAC: no credential entries existed and none were added. The HKG IMMD visit page has no foreign-visa-based waivers.

## Could not verify / not modelled
- PNG: a third-party lead says holders of AU/NZ visas can transit without a visa (72h airside). ica.gov.pg now redirects to icsa.gov.pg, which blocks automated fetch, so nothing was added.
- HKG / MAC: PRC Mainland residents in transit get 7 days visa-free if they hold an entry facility (visa) for the onward destination. This is not tied to a specific issuer, so it was not modelled.
- TWN eVisa stay length is not stated on the eligibility page, so it was left null.
- TWN TAC for an expired Australian/NZ physical label or resident card: possible, but modelled as valid-only (see above).
- Kosovo source is the MFA "arkivi" (archive) site. I found no newer official page; Wikipedia agrees with it.
- NZL `visa_policy` notes say Australian PRs need no NZeTA. INZ says they DO need one. I did not touch that key.

---

# G9 - Safari re-verification of sites that blocked automated fetching (2026-12-12)

Safari captures: /private/tmp/evb/safari/*.txt ; PDFs: /private/tmp/evb/safari/pdf/

### MAR Morocco
Source: official eVisa terms "GENERAL INFORMATION" PDF, https://www.acces-maroc.ma/assets/docs/Conditions%20utilisation%20eVisa%20-%20An.pdf (linked from acces-maroc.ma footer, read via Safari + curl). Also re-read https://diplomatie.ma/en/launch-electronic-visa-evisa in Safari (2022 launch text, older list).
- verified + fixed (17 kept): residence-permit e-visa (Category B) for EU, US, Canada, UK, Japan, Norway, Switzerland, New Zealand, Australia, UAE; visa-holder e-visa (Category C) for US, Australia, Canada, UK, Ireland, New Zealand, Schengen. All re-sourced to the PDF.
- fixed conditions on all: the old text "E-visa valid 30 days, extendable up to 6 months with multiple entries" was wrong. Official: single entry, valid up to 180 days from issue, stay max 30 days; passport valid 90 days; tourism/business only.
- fixed UAE residence entry: source Wikipedia -> official PDF (UAE is in the Category B list); source_official true.
- REMOVED Israel residence-permit entry: Israel is only in Category A (Israeli NATIONALS get e-visa); it is not in the Category B residence list (nor in the 2022 diplomatie.ma text). False-permissive.
- ADDED Japan visa (Category C) e-visa 30d.
- ADDED Norway visa (Category C) e-visa 30d.
- not added: Ireland residence permit (not in Category B list; Ireland is only listed for visas).

### CRI Costa Rica
Source: Directrices Generales de Visas, Alcance N° 148 a La Gaceta N° 216 (17 Nov 2025), section QUINTO. Link found via Safari on https://migracion.go.cr/visas/ (safari/CRI-2.txt). The migracion.go.cr PDF itself is behind Cloudflare for curl and shows no text in Safari's PDF viewer, so the identical official text was read from the Imprenta Nacional copy: https://www.imprentanacional.go.cr/pub/2025/11/17/ALCA148_17_11_2025.pdf (pp. 104-106). source_url set to the migracion.go.cr PDF.
- verified (11/11): US visa, US residence, Canada visa, Canada residence, Schengen C multiple-entry, Schengen D multiple-entry, EU / UK / Iceland / Norway / Switzerland residence (multiple-entry or 90 days validity, refugee/asylum excluded). Group 3/4 only; visa_free; 30 days.
- fixed conditions: stay "up to 30 days, extendable up to 90, never beyond credential validity"; ICAO-document requirements; US/Canada residence must allow multiple entries (subtype); refugee-status 90-day validity rule.
- confirmed NOT covered: Japan, Korea, Australia visas (not in section QUINTO). Nothing added.

### QAT Qatar
Source: Hayya FAQ tabs read in Safari: https://hayya.qa/en/faq?tab=a3 (safari/QAT-4.txt), https://hayya.qa/en/faq?tab=a2 (safari/QAT-5.txt); tab links found on https://hayya.qa/en (A3 "Tailored for nationals or residents of specific countries only").
- verified (6): A3 "Visa with ETA" for holders of US, UK, Canada, Schengen, Australia, NZ visas. Official text: "your US, UK, Canadian, Schengen, Australian or New Zealand visa or residency must be valid when you receive your E-Visa"; passport 3 months. Removed the "could not re-verify" note; source -> faq?tab=a3. Fee (QAR 100) and 30-day stay for A3 still not visible in the expanded text; kept and flagged in conditions.
- ADDED (6): the same A3 rule as separate residence_permit entries (US, UK, Canada, Schengen, Australia, NZ). The official text says "visa or residency"; before, only visa-typed entries existed.
- verified GCC residence A2 (1): "single-entry visa ... remain in Qatar for up to 30 days"; profession eligibility applies. Source -> faq?tab=a2.
- visitqatar.com visas page: accordion/widget content is hidden from page text even in Safari; nothing usable.

### EGY Egypt
Pages read: visaonarrival.gov.eg (Safari: JS app, landing text only, no eligibility rules - safari/EGY-1.txt); visa2egypt.gov.eg Home + FAQ (Safari: accordions hidden; WebFetch of the FAQ: nationality-based e-visa list only, no visa/residence-holder rule); https://egyptembassy.net/consular-services/visas-travel/visa-requirements/ (Safari, safari/EGY-4.txt); https://cs.mfa.gov.eg/en/MOR/faq?page=2 (Safari shows collapsed headings; answer read via WebFetch).
- verified (7): used-visa VoA for US, UK, Schengen, Canada, Australia, Japan, NZ visas ("valid and previously used visa ... visa on arrival at Egyptian airports", 30 days). Added note: since 1 Sep 2026 airport VoA is an electronic QR-code visa (Washington consulate), so the route still exists in electronic form.
- verified (1): US Green Card VoA ("US Green Card must be valid for more than 6 months", Washington consulate, Visa On Arrival section).
- REMOVED (6): VoA for UK residence permit, Schengen residence permit, Canada PR, Australia, Japan and NZ residence permits. No official Egyptian page supports them (Rabat FAQ covers visas only; Washington page covers only the US Green Card; e-visa FAQ has nothing). False-permissive risk.

### KWT Kuwait - still unconfirmed
- kuwaitvisa.moi.gov.kw read in Safari (safari/KWT-1.txt): Tourism Visa = passport 6 months, entry permit valid 30 days, stay up to 90 days, single entry. FAQ answers collapsed. Portal text file https://kuwaitvisa.moi.gov.kw/assets/i18n/en.json (curl) lists only nationality-based e-visa/VoA countries plus GCC residents (profession list); there is a "Valid Visa Certificate" upload field but NO published US/UK/Schengen visa/residence eligibility rule.
- verified GCC residence entry (added the Safari-read stay/validity facts).
- kept 6 US/UK/Schengen visa+residence e-visa entries (source_official false), conditions note updated. e.gov.kw returned 403 in Safari.

### JOR Jordan - still blocked
- moi.gov.jo (all pages) never loaded in Safari (blank after 45s, twice); jordanembassyus.org also blank; mfa.gov.jo loads but has no visa rules; international.visitjordan.com visa URL now shows an entrance-fees page and links the e-visa to moi.gov.jo. No changes; the 8 VoA residence entries, EFTA entry and Iraq + US/UK/Schengen entries remain unverified.

### KGZ Kyrgyzstan - still blocked
- mfa.gov.kg: 502 Bad Gateway in Safari (home and visa-regime page). evisa.e-gov.kg loads but its "Do I need visa?" tool needs a form selection (not used); info page text has only HK/Macao PR and Maldives rules. No changes to the 10 entries.

### BEL Belgium
- verified (2): Schengen D visa + Schengen residence permit, 90/180 - https://dofi.ibz.be/en/themes/entry/border-control/visa-free-residence-permits/general-principles (Safari). Added conditions: exact identity match, receipts not valid, Cyprus/Irish permits generally no value, UK cards don't replace a Schengen visa.
- ADDED 6 transit (scope transit, visa_free_transit): residence permits of UK, Andorra, Canada, Japan, San Marino, US exempt from the airport transit visa - https://dofi.ibz.be/en/themes/entry/border-control/visa/visa-type-airport-transit-visa. The visa-based exemptions are in an annex PDF that is behind a bot wall for curl, so they were NOT added.
- Not added: a Type C visa entry (no DOFI page states it in so many words).

### CZE Czech Republic
- ipc.gov.cz never loaded in Safari (blank) -> the existing 3 EU-residence entries stay unverified.
- ADDED Schengen C visa entry, visa_free 90/180 - https://mzv.gov.cz/jnp/en/information_for_aliens/short_stay_visa/x90_180_rule/index.html ("short-term stay in the Schengen Area (based on a Schengen visa ...) cannot exceed 90 days within 180 days").
- ADDED 8 transit: US/Canada/Japan visas; US/Canada/Japan/Andorra/San Marino residence permits - https://mzv.gov.cz/jnp/en/information_for_aliens/short_stay_visa/airport_visa.html. NB: the Czech ATV list INCLUDES INDIA (also Algeria, Armenia, Cuba, Egypt, Lebanon, Libya, Russia, Turkey, etc.).

### DNK Denmark
- verified (4): Schengen RP, D visa, re-entry permit, EU residence card - nyidanmark PDF (curl, 25 pp) section IV points 5-6.
- ADDED 13 transit from section VI of the same PDF: visas of Canada, Cyprus, Ireland, Japan, US; residence permits of Cyprus, Ireland, Andorra, Canada, Japan, San Marino, UK, US. Expired visa explicitly does NOT exempt a traveller going home from a third country -> no accepts_expired.

### FIN Finland
- FIXED entry 3 (Schengen C visa): dead source (home-affairs.ec.europa.eu 404) -> https://um.fi/faq-visas-and-residence-permits (Safari).
- FIXED (false-permissive): added excluded_nationalities ["Russia"] to the C-visa entry. um.fi FAQ: entry restrictions on Russian holders of Schengen visas (non-essential travel / transit) remain in force until further notice.
- migri.fi/en/travelling now 404 (site rebuilt); RP and D entries (EUR-Lex sources) unchanged.

### FRA France
- ADDED 12 transit from https://france-visas.gouv.fr/en/visa-de-transit-aeroportuaire (Safari): visas of Canada, US, Japan, EU/EEA; residence permits (right of return) of Monaco, Andorra, Japan, Canada, UK, US, San Marino, EU/EEA. Page also says a used, expired visa still exempts on the return trip from the issuing country - noted in conditions, not modelled as accepts_expired (too narrow).
- Existing 2 entries (legifrance) unchanged. No national page states a general Schengen-visa entry rule (la-france-dans-l-espace-schengen lists states only), so no entry rules added.

### GRC Greece - still unverified
- mfa.gr loads in Safari, but the rebuilt site (https://www.mfa.gr/en/services/schengen-visas/) has only link lists and no entry-rule text. The 2 entries (EUR-Lex sources) are unchanged.

### LUX Luxembourg - source dead
- Both cited guichet.public.lu pages return 404 (Safari and WebFetch). The new "Visiting Luxembourg > Leisure" section covers only EU citizens. Entries kept (standard Art. 21 CISA rules) with a 404 note in conditions. maee.gouvernement.lu not reached.

### MLT Malta - blocked
- identita.gov.mt (home and central-visa-unit) never loaded in Safari (blank). No changes.

### BGR Bulgaria
- verified the Schengen C/D visa entry in Safari: https://www.mfa.bg/en/services-travel/consular-services/travel-bulgaria/visa-bulgaria (no Radware wall in Safari). Conditions note added. The 4 Turkey transit entries were already verified from the 2026 PDF.

### LIE Liechtenstein
- ADDED 3 entry rules (Schengen residence permit, Schengen D visa, Schengen C visa; visa_free, 90/180), copied from the SEM-sourced CHE entries. LLV "Visum" page (https://www.llv.li/de/privatpersonen/migration-und-integration/einwanderung/visum, Safari): "Die Schweiz und Liechtenstein verfuegen in der Regel ueber dieselben Einreisevorschriften", and visa requirements are checked via the Swiss SEM rules. The English LLV visa URL is 404.

### ARG Argentina
- RESOLVED the India + US visa conflict in favour of the broader list (B1/B2, B2, J, B1, O, P1-P3, E, H-1B). Evidence: the Embassy of Argentina in India notice (https://eindi.cancilleria.gob.ar/en/exemption-indian-citizens-us-b1b2-b1-b2-j-o-p-p1-p2-and-p3-e-and-h-1b-visas) and the CG New Delhi page (https://csidn.cancilleria.gob.ar/en/visas-foreign-citizens), both read in Safari. The esing page still describes the earlier Resolution 353/2025 (B2 / B1/B2 only, "not Green Card, H-1B") and is outdated. Entry 0 re-sourced to the India embassy notice.
- verified India Green Card entry (csidn: Green Cards valid for CHN, DOM and IND since 15 Jan 2026).

### SLV El Salvador / GTM Guatemala
- rree.gob.sv: Cloudflare "Sorry, you have been blocked" even in Safari (not bypassed).
- Found the official CA-4 classification via https://www.migracion.gob.sv/servicios/listado-visa/ (Safari). It links a Google Drive PDF, downloaded with curl: "Clasificacion para Fines de Exencion y Obligatoriedad de Visas de El Salvador, Guatemala, Honduras y Nicaragua", 23 Jan 2019.
- FIXED (false-permissive) SLV, 3 entries: added China to excluded_nationalities. China is Category C (consultada) for ordinary passports and was missing. Cuba is C in the list, but El Salvador gives Cuban ordinary passports Category B treatment, so Cuba was not added.
- FIXED (false-permissive) GTM, 8 entries: added China and Cuba to excluded_nationalities. The exclusion list is now backed by the official shared CA-4 list, not just borrowed. igm.gob.gt/clasificacion-de-paises redirects to extranjeria.igm.gob.gt and shows no list text; the IGM-015-2025 visa regulation PDF now 404s (old and new URLs). The residence-permit entries are still not re-verified.
- HND / NIC / PRY: nothing added. The CA-4 list is a nationality classification, not a credential rule.

### SUR Suriname
- verified the 2 Dominican Republic + US/Schengen visa entries in Safari on https://suriname.vfsevisa.com/ ("Effective 1 September 2026 ... provided they hold a valid Schengen visa or U.S. visa at the time of travel").

### STP Sao Tome and Principe
- https://www.smf.st has an invalid certificate in Safari (warning page, not bypassed). The http:// URL served the same notice: "Isencao de Visto para Sao Tome e Principe" (4 Dec 2025).
- verified + FIXED 2 entries: any nationality with a passport valid more than 3 months plus "um visto Schengen valido ou um visto valido dos Estados Unidos" gets 15 days, extendable to 90. Subtype narrowed from "visa or resident permit" to visa only (residence permits are not in the official text).

### SMR San Marino
- ADDED 2 entries (Schengen visa, Schengen residence permit; visa_free, max_stay null). Source: https://www.esteri.sm/pub2/EsteriSM/en/Servizi-per-utenza/Permessi-di-Soggiorno-e-Residenze.html (Safari): "San Marino does not grant entry visas (for nationals of non-EU countries not belonging to the Schengen area)". Access is only via Italy/Schengen, and stays over 30 days need a stay permit. Modelled like AND.

### OMN Oman
- fm.gov.om/en/visitors/entry-visas re-read in Safari: 14-day exemption in two groups still published (group lists collapsed). Type 29A (gov.om/en/w/get-a-gcc-resident-visa): passport 6 months, GCC residency 3 months, must be employed; NO stay length shown. evisa.rop.gov.om visa types need a form selection, so it was not used. No changes; 29A stay length still unknown.

### PNG Papua New Guinea
- icsa.gov.pg loads in Safari. The entry-requirements and visa-on-arrival pages have no AU/NZ-visa transit rule. Nothing added.

### ALB Albania
- punetejashtme.gov.al "Visa regime for foreign citizens" loads in Safari (no Incapsula wall), but it is only a link list to the same PDFs already cited. No changes.

### SDN Sudan
- Not re-checked (no official Sudanese immigration page identified). The Saudi business-letter entry stays Wikipedia-sourced.

## Still blocked / unverifiable even in Safari
- rree.gob.sv (Cloudflare block page); smf.st (invalid TLS certificate; http worked)
- moi.gov.jo, jordanembassyus.org, jordanembassy.org.uk (no load / DNS failure)
- mfa.gov.kg (502 Bad Gateway)
- ipc.gov.cz (never loads), identita.gov.mt (never loads)
- e.gov.kw (403 Azure gateway)
- dofi.ibz.be PDFs and the migracion.go.cr PDF: bot wall for curl. migracion.go.cr text was read from the identical Imprenta Nacional copy.
- guichet.public.lu (LUX source pages now 404), migri.fi/en/travelling (404, site rebuilt), um.fi/visa-free-travel (404), llv.li English visa URL (404)
- Pages with collapsed or interactive content that sfetch cannot expand: visitqatar.com visas, visa2egypt FAQ, cs.mfa.gov.eg FAQ, kuwaitvisa FAQ, evisa.rop.gov.om, evisa.e-gov.kg "Do I need visa". The Egypt FAQ answers were read with WebFetch instead.

## Counts
Added 53 (MAR 2, QAT 6, BEL 6 transit, CZE 1 entry + 8 transit, DNK 13 transit, FRA 12 transit, LIE 3, SMR 2).
Removed 7 (MAR 1, EGY 6).
Fixed 49 (MAR 17, CRI 11, QAT 6 source, FIN 1, ARG 1, SLV 3, GTM 8, STP 2), plus 9 notes-only updates (KWT 7, LUX 2).
Verified unchanged in substance: about 20 (EGY 8, DNK 4, BEL 2, QAT GCC 1, KWT GCC 1, BGR 1, ARG 1, SUR 2).
