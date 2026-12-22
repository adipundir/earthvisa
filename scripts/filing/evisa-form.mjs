// The universal e-visa form: one JSON Schema (draft 2020-12) + UI schema v2
// (docs/app-api-v1.md section 8), parameterized by a corridor's document list.
//
// Why one form for every online corridor: an e-visa, an eTA and an e-VOA all
// ask the same core questions (who you are as your passport prints it, when you
// travel, where you stay, how to reach you) plus a photo and a passport scan.
// The country-specific extras live in the corridor's document list. A
// hand-authored form per country would be 40 forms to keep correct; this is
// one, and an operator who finds a portal asking for something else uses the
// "blocked" request to ask the applicant for it.
//
// Every answer path is a WELL-KNOWN path from the contract, so the app can scan
// the passport into `applicant.*`, prefill `contact.email` from the account,
// and copy the `scope: "trip"` step to every traveller in a group.

const SCAN_TYPES = ["image/jpeg", "image/png", "application/pdf"];
const PHOTO_TYPES = ["image/jpeg", "image/png"];

const isoDate = { type: "string", format: "date" };
const iso3 = { type: "string", pattern: "^[A-Z]{3}$" };
// Brackets are refused by most portals and by the passport's own MRZ rules;
// other characters are left alone rather than guessed at.
const passportName = {
  type: "string",
  minLength: 1,
  maxLength: 64,
  not: { pattern: "[()\\[\\]{}<>]" },
  "x-patternMessage": "Type it as printed in your passport, without brackets.",
};

function documentRef() {
  return {
    type: "object",
    required: ["document_id"],
    properties: {
      document_id: { type: "string", format: "uuid" },
      filename: { type: "string", maxLength: 200 },
      content_type: { type: "string", maxLength: 100 },
    },
  };
}

/**
 * @param {object} corridor
 * @param {string} corridor.destination_name
 * @param {string} corridor.display_name
 * @param {string} corridor.visa_product_id
 * @param {number|null} corridor.max_stay_days
 * @param {{kind: string, label: string, required: boolean, help: string|null}[]} corridor.documents
 * @param {object} [options]
 * @param {boolean} [options.hasBusinessVisa] the destination also sells a business visa
 */
export function buildEvisaForm(corridor, { hasBusinessVisa = false } = {}) {
  const docs = corridor.documents;
  // The purposes a visa is actually for: a tourist visa covers a holiday or
  // seeing people; a business visa covers meetings and events. Offering
  // "business" on a tourist visa invites a refusal, so it is never an option
  // there; the tourist form points to the business visa instead.
  const business = /-biz-/.test(corridor.visa_product_id);
  const purposes = business
    ? [
        { value: "business_meetings", label: "Meetings with a company" },
        { value: "conference", label: "Conference or trade fair" },
      ]
    : [
        { value: "tourism", label: "Holiday" },
        { value: "visiting_family_or_friends", label: "Visiting family or friends" },
      ];
  const extraDocs = docs.filter((d) => d.kind !== "passport_bio_page" && d.kind !== "photograph");

  const jsonSchema = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: `https://earthvisa.in/schemas/evisa/${corridor.visa_product_id}/v1.json`,
    title: corridor.display_name,
    type: "object",
    required: ["travel", "stay", "applicant", "contact", "documents"],
    properties: {
      travel: {
        type: "object",
        required: ["arrival_date", "departure_date", "purpose"],
        properties: {
          arrival_date: isoDate,
          departure_date: isoDate,
          purpose: { type: "string", enum: purposes.map((p) => p.value) },
        },
      },
      stay: {
        type: "object",
        required: ["type", "address", "city"],
        properties: {
          type: { type: "string", enum: ["hotel", "private"] },
          name: { type: "string", maxLength: 200 },
          address: { type: "string", minLength: 3, maxLength: 300 },
          city: { type: "string", minLength: 1, maxLength: 100 },
        },
      },
      applicant: {
        type: "object",
        required: [
          "surname",
          "given_names",
          "sex",
          "date_of_birth",
          "place_of_birth",
          "nationality_iso3",
          "passport_number",
          "passport_issue_date",
          "passport_expiry_date",
        ],
        properties: {
          surname: passportName,
          given_names: passportName,
          sex: { type: "string", enum: ["M", "F", "X"] },
          date_of_birth: isoDate,
          place_of_birth: { type: "string", minLength: 1, maxLength: 100 },
          nationality_iso3: iso3,
          country_of_residence_iso3: iso3,
          passport_number: { type: "string", pattern: "^[A-Z0-9]{6,12}$", "x-patternMessage": "Capital letters and digits, 6 to 12, as printed." },
          passport_issue_date: isoDate,
          passport_expiry_date: isoDate,
          passport_place_of_issue: { type: "string", maxLength: 100 },
        },
      },
      contact: {
        type: "object",
        required: ["email", "phone_e164"],
        properties: {
          email: { type: "string", format: "email", maxLength: 254 },
          phone_e164: { type: "string", pattern: "^\\+[1-9][0-9]{6,14}$" },
        },
      },
      documents: {
        type: "object",
        required: docs.filter((d) => d.required).map((d) => d.kind),
        properties: Object.fromEntries(docs.map((d) => [d.kind, documentRef()])),
      },
    },
  };

  const field = (doc, accept) => ({
    path: `documents.${doc.kind}`,
    label: doc.label,
    widget: "document",
    optional: !doc.required,
    ...(doc.help ? { help: doc.help } : {}),
    document: { kind: doc.kind, accept },
  });
  const bio = docs.find((d) => d.kind === "passport_bio_page");
  const photo = docs.find((d) => d.kind === "photograph");

  const steps = [
    {
      id: "trip",
      title: "Your trip",
      subtitle: "Asked once for everyone travelling together.",
      scope: "trip",
      blocks: [
        ...(corridor.max_stay_days
          ? [{ kind: "notice", tone: "info", text: `This visa allows a stay of up to ${corridor.max_stay_days} days.` }]
          : []),
        {
          kind: "fields",
          fields: [
            { path: "travel.arrival_date", label: `Date you arrive in ${corridor.destination_name}`, widget: "date" },
            { path: "travel.departure_date", label: "Date you leave", widget: "date" },
            {
              path: "travel.purpose",
              label: "Purpose of the trip",
              widget: "choice",
              options: purposes,
              ...(!business && hasBusinessVisa ? { help: "Going for work? Pick the business visa." } : {}),
            },
            {
              path: "stay.type",
              label: "Where you will stay",
              widget: "choice",
              options: [
                { value: "hotel", label: "Hotel or rental" },
                { value: "private", label: "With family or friends" },
              ],
            },
            {
              path: "stay.name",
              label: "Hotel name",
              widget: "text",
              optional: true,
              visibleWhen: { path: "stay.type", equals: "hotel" },
            },
            { path: "stay.address", label: "Address", widget: "text", help: "The first place you will stay is enough." },
            { path: "stay.city", label: "City", widget: "text" },
          ],
        },
      ],
    },
    {
      id: "passport",
      title: "Your passport",
      subtitle: "Type these exactly as printed. A mismatch is the most common reason a file comes back.",
      scope: "traveller",
      blocks: [
        {
          kind: "notice",
          tone: "warn",
          text: "Most countries ask for a passport valid for at least 6 months after you arrive.",
        },
        {
          kind: "fields",
          fields: [
            ...(bio ? [field(bio, SCAN_TYPES)] : []),
            { path: "applicant.surname", label: "Surname", widget: "name" },
            { path: "applicant.given_names", label: "Given names", widget: "name", help: "All of them, in the order printed." },
            {
              path: "applicant.sex",
              label: "Sex",
              widget: "choice",
              options: [
                { value: "M", label: "Male" },
                { value: "F", label: "Female" },
                { value: "X", label: "Unspecified" },
              ],
            },
            { path: "applicant.date_of_birth", label: "Date of birth", widget: "date" },
            { path: "applicant.place_of_birth", label: "Place of birth", widget: "text" },
            { path: "applicant.nationality_iso3", label: "Nationality", widget: "country" },
            { path: "applicant.country_of_residence_iso3", label: "Where you live", widget: "country", optional: true },
            { path: "applicant.passport_number", label: "Passport number", widget: "text" },
            { path: "applicant.passport_issue_date", label: "Date of issue", widget: "date" },
            { path: "applicant.passport_expiry_date", label: "Date of expiry", widget: "date" },
            { path: "applicant.passport_place_of_issue", label: "Place of issue", widget: "text", optional: true },
          ],
        },
      ],
    },
    ...(photo
      ? [
          {
            id: "photo",
            title: "Your photo",
            subtitle: "Face the camera, plain white background, no glasses.",
            scope: "traveller",
            blocks: [{ kind: "fields", fields: [field(photo, PHOTO_TYPES)] }],
          },
        ]
      : []),
    {
      id: "contact",
      title: "How we reach you",
      subtitle: "Only to tell you about this application.",
      scope: "traveller",
      blocks: [
        {
          kind: "fields",
          fields: [
            { path: "contact.email", label: "Email", widget: "text", prefill: "account.email" },
            { path: "contact.phone_e164", label: "Mobile number", widget: "text", placeholder: "+919876543210" },
          ],
        },
      ],
    },
    ...(extraDocs.length
      ? [
          {
            id: "documents",
            title: "Supporting documents",
            scope: "traveller",
            blocks: [{ kind: "fields", fields: extraDocs.map((d) => field(d, SCAN_TYPES)) }],
          },
        ]
      : []),
  ];

  const uiSchema = { version: 2, submit_label: "Review and pay", steps };
  return { jsonSchema, uiSchema };
}
