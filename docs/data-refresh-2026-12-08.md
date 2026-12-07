# Data refresh, 2026-12-08

Two parts: the visa-type facts audit started on 7 Dec, now integrated, and a one-to-three-day delta
(5 to 8 Dec) on top of the [7 Dec refresh](data-refresh-2026-12-07.md). Run logs:
`.data/audit-2026-12-07/` and `.data/refresh-2026-12-08/radar/` (gitignored).

## Visa-type facts audit (7 Dec)

Why: the iOS destination screen showed the UK Standard Visitor Visa as "3650 days valid". The app shows
`visa_types` stay, validity, entries and processing as headline facts, so a scan of all 3,277 types for the
same pattern (a short-stay visa carrying the maximum of a discretionary or tiered product) went to five
regional agents, official sources only.

**254 corrections across 64 destinations, 68 data files.** By field: validity 79, entries 73, processing 58,
fee 27, stay 7, notes 9, new types for official paid tiers (UK long-term visit visas, Vietnam
multiple-entry e-visa, Madagascar eVisa priced by stay). Where validity is decided case by case (Schengen C,
US B-1/B-2, Canada TRV, Australia 600) it is now null with the rule in `notes`, rather than the maximum.

Filing corridors (Indian residents), checked against each official portal:

- **Cambodia** e-Visa fee was USD 36 (pre-2025 30 + 6), is USD 30.
- **Georgia** e-Visa is single entry for Indians, and the mandatory DuVerify step (USD 15 per applicant) is
  now a `mandatory_addons` row. `merge-visa-fees.mjs` and `filing/derive-corridors.mjs` carry add-ons into
  the quoted government fee; before this the corridor under-quoted every applicant by USD 15.
- **Indonesia** e-VOA `fee_usd` 35 corrected to 31 to match IDR 500,000.
- **Vietnam** entries/fee mismatch fixed; multiple-entry tier (USD 50) added.
- **Kenya, Tanzania, Uganda** processing minimums that no official page states are now null.
- **Uzbekistan** processing 3 working days (portal), was 3-5.
- **Oman**: the ROP portal was unreachable, nothing verified or changed.

## Delta, 5 to 8 Dec

Three regional agents (Asia + Oceania, Europe + Middle East, Africa + Americas), the same rules as 7 Dec.
**No official change found; no file edited.** All 19 filing corridors re-checked for Indian ordinary
passports: no change to eligibility, fee, stay or processing.

Leads, not applied (no official text or not in force):

| Destination | Lead |
|---|---|
| Indonesia | VOA fee rise to IDR 750,000 / 1,000,000: announced Aug, no regulation or date |
| Malaysia | Tourism federation asks to extend India's exemption past 1 Jan 2027; no government reply |
| New Zealand | Build to Rent added to Active Investor Plus "in December 2026"; no date, thresholds unchanged |
| Kyrgyzstan | Draft: 18 more visa-free countries, stay 30 to 60 days; consultation only |
| Bangladesh | e-visa and tourism fee plan; press only |
| Cyprus | Commission found it Schengen-ready (1 Dec); Council decision pending |
| Venezuela | "Visit Margarita" card; announcement only |
| Dominican Republic | Passport-validity waiver to 2027; still no government copy |
| South Africa | Legacy eVisa portal closure; still unconfirmed by DHA |

## Audit leads that need a decision or a source

- **China** L visa `fee_usd` 140 is the US-citizen rate; Indians pay INR 2,900 single to 8,800 multiple
  (embassy notice). Needs a nationality-scoped fee row.
- **Thailand** TR `fee_usd` 40 disagrees with the fee file (THB 1,000); the New Delhi embassy revised India
  fees on 27 Apr 2026.
- **Japan** Indians pay INR 500 from 1 Jul 2026; the fee file has no India row.
- **Schengen** main type C `fee_usd` differs by 1 to 8 USD from the fee file's `amount_usd` in 13 states.
- **Madagascar** VOA type still shows a 90-day stay at the 15-day price.
- **Zimbabwe** double-entry USD 45 and per-entry stays are not on any official page reached.

The 7 Dec re-check list (2 Jan 2027) is unchanged.
