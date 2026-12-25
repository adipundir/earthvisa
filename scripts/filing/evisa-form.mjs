// The universal e-visa form: one JSON Schema (draft 2020-12) + UI schema v2
// (docs/app-api-v1.md section 8), parameterized by a corridor's document list.
//
// One core for every online corridor: an e-visa, an eTA and an e-VOA all ask
// the same core questions (who you are as your passport prints it, when you
// travel, where you stay, how to reach you). What a destination's portal asks
// on top (entry port, home address, occupation, background questions) and the
// documents it really wants come from src/lib/filing/visa-specs.mjs, which was
// read off each official portal. An operator who still finds a question this
// form does not cover uses the "blocked" request to ask the applicant.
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

/** Puts one UI field into the JSON Schema at its dotted path. */
function addToSchema(schema, field) {
  const parts = field.path.split(".");
  const required = !field.optional && !field.visibleWhen;
  let node = schema;
  for (const key of parts.slice(0, -1)) {
    node.properties ??= {};
    node.properties[key] ??= { type: "object", properties: {} };
    if (required) {
      node.required ??= [];
      if (!node.required.includes(key)) node.required.push(key);
    }
    node = node.properties[key];
  }
  const leaf = parts[parts.length - 1];
  node.properties ??= {};
  node.properties[leaf] =
    field.widget === "choice"
      ? { type: "string", enum: field.options.map((o) => o.value) }
      : field.widget === "integer"
        ? { type: "integer", minimum: 0, maximum: 10000000 }
        : { type: "string", minLength: 1, maxLength: 300 };
  if (required) {
    node.required ??= [];
    if (!node.required.includes(leaf)) node.required.push(leaf);
  }
}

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
 * @param {ReturnType<import("../../src/lib/filing/visa-specs.mjs").visaSpec>} [options.spec]
 *   what this destination's portal asks beyond the core (src/lib/filing/visa-specs.mjs)
 */
export function buildEvisaForm(corridor, { hasBusinessVisa = false, spec = null } = {}) {
  const docs = spec?.documents ?? corridor.documents;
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
          type: { type: "string", enum: spec && !spec.stayPrivate ? ["hotel"] : ["hotel", "private"] },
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

  // Background questions the portal asks one by one, asked here once: almost
  // everyone answers No to all of them, and a Yes is for an operator to talk
  // through, not for a form to judge.
  const aboutFields = [
    ...(spec?.about ?? []),
    ...(spec?.checks?.length
      ? [
          {
            path: "background.any_apply",
            label: "Has any of this happened to you?",
            widget: "choice",
            help: spec.checks.join(". ") + ".",
            options: [
              { value: "no", label: "No, none of these" },
              { value: "yes", label: "Yes, one of these" },
            ],
          },
        ]
      : []),
  ];

  const isHome = (f) => f.path.startsWith("home.");
  const isWork = (f) => /^(applicant\.(occupation|employer)|business\.)/.test(f.path);
  const aboutSteps = [
    { id: "about_home", title: "Where you live", fields: aboutFields.filter(isHome) },
    { id: "about_work", title: "Your work", fields: aboutFields.filter(isWork) },
    { id: "about_more", title: "A few more questions", fields: aboutFields.filter((f) => !isHome(f) && !isWork(f)) },
  ]
    .filter((g) => g.fields.length)
    .map((g) => ({ id: g.id, title: g.title, scope: "traveller", blocks: [{ kind: "fields", fields: g.fields }] }));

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

  // Small pages, a few questions each: a long form at once is where people
  // give up. The app shows one step per screen.
  const stayFields = [
    {
      path: "stay.type",
      label: "Where you will stay",
      widget: "choice",
      options: [
        { value: "hotel", label: "Hotel or rental" },
        ...(spec && !spec.stayPrivate ? [] : [{ value: "private", label: "With family or friends" }]),
      ],
    },
    {
      path: "stay.name",
      label: "Hotel name",
      widget: "text",
      optional: true,
      visibleWhen: { path: "stay.type", equals: "hotel" },
    },
    { path: "stay.address", label: "Address", widget: "text", help: "The first place you stay is enough." },
    { path: "stay.city", label: "City", widget: "text" },
  ];
  const steps = [
    {
      id: "trip_dates",
      title: "When you travel",
      scope: "trip",
      blocks: [
        ...(corridor.max_stay_days
          ? [{ kind: "notice", tone: "info", text: `Stay up to ${corridor.max_stay_days} days.` }]
          : []),
        ...(spec?.notices ?? []).map((n) => ({ kind: "notice", tone: n.tone, text: n.text })),
        {
          kind: "fields",
          fields: [
            { path: "travel.arrival_date", label: `Date you arrive in ${corridor.destination_name}`, widget: "date" },
            { path: "travel.departure_date", label: "Date you leave", widget: "date" },
          ],
        },
      ],
    },
    {
      id: "trip_purpose",
      title: "Why you are going",
      scope: "trip",
      blocks: [
        {
          kind: "fields",
          fields: [
            {
              path: "travel.purpose",
              label: "Purpose of the trip",
              widget: "choice",
              options: purposes,
              ...(!business && hasBusinessVisa ? { help: "Going for work? Pick the business visa." } : {}),
            },
          ],
        },
      ],
    },
    {
      id: "trip_stay",
      title: "Where you stay",
      scope: "trip",
      blocks: [{ kind: "fields", fields: stayFields }],
    },
    ...(spec?.trip?.length
      ? [{ id: "trip_travel", title: "Getting there", scope: "trip", blocks: [{ kind: "fields", fields: spec.trip }] }]
      : []),
    {
      id: "passport",
      title: "Your passport",
      subtitle: "Exactly as printed.",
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
    ...aboutSteps,
    ...(photo
      ? [
          {
            id: "photo",
            title: "Your photo",
            scope: "traveller",
            blocks: [{ kind: "fields", fields: [field(photo, PHOTO_TYPES)] }],
          },
        ]
      : []),
    {
      id: "contact",
      title: "How we reach you",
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

  // The destination's own questions join the schema at their paths, typed by
  // widget, required unless the field says optional.
  for (const f of [...(spec?.trip ?? []), ...aboutFields]) addToSchema(jsonSchema, f);

  const uiSchema = { version: 2, submit_label: "Review and pay", steps };
  return { jsonSchema, uiSchema };
}
