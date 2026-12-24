# Portal research brief

Earth Visa (earthvisa.in) files online visas FOR Indian passport holders living in India.
The traveller fills our app form; an Earth Visa operator then files the application on the
destination's OFFICIAL government portal on the traveller's behalf, pays the government fee,
and hands the result back. We need, per destination, the REAL official process so that
(a) our form asks exactly what the portal asks, (b) the traveller sees accurate steps,
(c) an operator has a step-by-step filing playbook.

## Rules
- Official sources only for facts: the government portal itself, its FAQ/terms/instructions PDFs,
  the immigration department, the destination's embassy in India, India's MEA. Third-party
  agencies (ivisa, visahq, atlys etc.) may be used ONLY as hints for what to look for and must be
  marked as such; never as the source of a fact.
- Beware scam lookalike portals (very common for Vietnam, Sri Lanka, Kenya, Cambodia, Egypt...).
  State the official domain and how you know it is official (e.g. linked from the ministry site).
- Where you cannot verify something, put it in "unverified" with what you tried. Do not guess.
- Check whether the portal's terms allow a third party / agent to apply on someone's behalf,
  and what declaration the applicant makes. Quote it.
- Fees: in the portal's currency, plus any portal/bank surcharge. Note which payment methods
  the portal accepts (Indian cards? international only? PayPal?).
- Note what Indian nationals specifically need (some portals have nationality rules).

## Output: one JSON file per destination at
src/data/visa-portals/<ISO3>.json
Valid JSON, this shape (omit nothing; use null / [] when unknown):

{
  "iso3": "VNM",
  "researched_on": "2026-12-24",
  "portal": { "name": "...", "url": "https://...", "official_evidence": "linked from ... (url)",
              "scam_lookalikes": ["..."], "account_required": true, "captcha": true,
              "languages": ["en"] },
  "third_party_filing": { "allowed": "yes|no|unclear", "evidence": "quote + url",
                          "applicant_declaration": "quote" },
  "payment": { "methods": ["Visa/Mastercard ..."], "currency": "USD", "surcharge": "...",
               "indian_cards_work": "yes|no|unknown", "refundable": "quote" },
  "products": [
    { "visa_product_id": "vnm-evisa-90d-single",   // our id, from the list given to you
      "official_name": "...", "fee": "USD 25", "entries": "single", "max_stay_days": 90,
      "validity": "...", "processing": "3 working days (official)", "express": "...",
      "eligibility": "...", "matches_our_product": true, "notes": "..." }
  ],
  "passport_rules": { "validity_months_after_arrival": 6, "blank_pages": 2, "notes": "" },
  "photo_spec": { "size": "4x6 cm", "pixels": "...", "max_kb": 2000, "background": "white",
                  "format": ["jpg"], "other": "no glasses ..." },
  "documents": [
    { "kind": "passport_bio_page|photograph|invitation_letter|hotel_booking|return_ticket|bank_statement|yellow_fever_certificate|...",
      "label": "short plain label", "required": true, "applies_to": ["all"] or [product ids],
      "spec": "format, size, what it must show", "source": "url" }
  ],
  "portal_questions": [
    // EVERY question the portal form asks, in portal order, grouped by the portal's sections.
    { "section": "Personal information", "question": "exact portal wording",
      "type": "text|date|choice|yes_no|country|file|textarea",
      "options": ["..."] or null, "required": true,
      "maps_to": "one of our existing paths if it is the same thing, else null",
      "notes": "e.g. must match MRZ; asks only if yes to previous" }
  ],
  "entry_ports": { "must_choose": true, "list": ["Noi Bai (Hanoi)", "..."], "notes": "" },
  "steps_for_traveller": [
    // What the TRAVELLER experiences end to end, assuming Earth Visa files for them.
    // Short, plain, max ~8 words each, 4 to 7 steps. e.g.
    // "Fill in your details in the app", "We file it on the Vietnam portal",
    // "Vietnam reviews it, about 3 working days", "Your e-visa arrives as a PDF",
    // "Print it and carry it", "Show it at immigration on arrival"
  ],
  "filing_playbook": [
    // Operator steps on the real portal, numbered, concrete, including where each of our
    // fields goes, captcha/OTP/email verification, payment, how to download the result,
    // how to check status, what the result document is called.
  ],
  "after_approval": { "result_document": "e-visa PDF", "delivered_by": "email|portal download",
                      "print_required": true, "on_arrival": "what happens at the border",
                      "also_needed_at_border": ["return ticket", "..."] },
  "refusal_and_changes": "can it be edited after submission? refund policy? reapply?",
  "sources": ["url", "..."],
  "unverified": ["..."]
}

Our existing form paths (use in maps_to): travel.arrival_date, travel.departure_date,
travel.purpose, stay.type (hotel|private), stay.name, stay.address, stay.city,
applicant.surname, applicant.given_names, applicant.sex, applicant.date_of_birth,
applicant.place_of_birth, applicant.nationality_iso3, applicant.country_of_residence_iso3,
applicant.passport_number, applicant.passport_issue_date, applicant.passport_expiry_date,
applicant.passport_place_of_issue, contact.email, contact.phone_e164,
documents.passport_bio_page, documents.photograph, documents.invitation_letter.

Existing per-country data (official URLs, fees, notes) is in
~/Documents/Projects/earthvisa-launch/data/countries/<ISO3>.json - a useful start, but re-verify.

Do NOT submit any application, create accounts with real data, or pay anything. Reading the
public form (opening the start page, reading field labels, reading instructions PDFs) is fine.
Do not edit any other file in the repo.
