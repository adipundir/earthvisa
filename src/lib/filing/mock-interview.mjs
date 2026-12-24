// The US visa mock interview: a 45 minute practice interview with a human
// expert over Google Meet, for Indian residents, Rs 2,999.
//
// It is sold as a corridor (product_kind 'mock_interview', channel 'interview')
// so it rides the same draft, checkout, payment, refund and ops pipeline as a
// visa. Nothing is filed with a government: ops confirms a time, pastes a
// Google Meet link (applications.appearance_at / meeting_url), and marks it
// done afterwards. This file is the one definition of the product: the seed
// (scripts/seed-mock-interview.mjs), the catalog API, ops and the copy all read
// it.
//
// Copy rules: short, plain, no em or en dashes.

export const MOCK_INTERVIEW = Object.freeze({
  residence_iso3: "IND",
  destination_iso3: "USA",
  destination_name: "United States",
  visa_product_id: "usa-mock-interview",
  visa_type: "US visa mock interview",
  display_name: "US visa mock interview, 45 minutes",
  channel: "interview",
  product_kind: "mock_interview",
  govt_fee_minor: 0,
  service_fee_minor: 299900,
  currency: "INR",
  govt_fee_paid_by: "applicant",
  minutes: 45,
});

export const isMockInterview = (kind) => kind === "mock_interview";

/** What the app shows on the product page, as {icon, title} steps. */
export const MOCK_INTERVIEW_JOURNEY = Object.freeze([
  { icon: "card", title: "Book and pay" },
  { icon: "clock", title: "Pick times that suit you" },
  { icon: "mail", title: "We confirm and send a Google Meet link" },
  { icon: "shield", title: "45 minute mock interview" },
  { icon: "form", title: "Feedback on every answer" },
]);

export const VISA_TYPES = [
  { value: "b1b2", label: "Tourist or business (B1/B2)" },
  { value: "f1", label: "Student (F1)" },
  { value: "h1b", label: "Work (H1B)" },
  { value: "other", label: "Other" },
];

export const CONSULATES = [
  { value: "mumbai", label: "Mumbai" },
  { value: "new_delhi", label: "New Delhi" },
  { value: "chennai", label: "Chennai" },
  { value: "hyderabad", label: "Hyderabad" },
  { value: "kolkata", label: "Kolkata" },
];

export const TIME_SLOTS = [
  { value: "morning", label: "Morning, 9 to 12" },
  { value: "afternoon", label: "Afternoon, 12 to 4" },
  { value: "evening", label: "Evening, 4 to 8" },
];

const isoDate = { type: "string", format: "date" };
const name = { type: "string", minLength: 1, maxLength: 64 };
const choice = (options) => ({ type: "string", enum: options.map((o) => o.value) });

/** The booking form: JSON Schema (draft 2020-12) + UI schema v2, one traveller.
 *  No passport, photo or documents: nothing is filed anywhere. */
export function buildMockInterviewForm() {
  const jsonSchema = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: `https://earthvisa.in/schemas/interview/${MOCK_INTERVIEW.visa_product_id}/v1.json`,
    title: MOCK_INTERVIEW.display_name,
    type: "object",
    required: ["interview", "applicant", "contact"],
    properties: {
      interview: {
        type: "object",
        required: ["visa_type", "consulate", "ds160_done", "preferred_date", "preferred_time"],
        properties: {
          visa_type: choice(VISA_TYPES),
          consulate: choice(CONSULATES),
          consulate_date: isoDate,
          ds160_done: choice([{ value: "yes" }, { value: "no" }]),
          preferred_date: isoDate,
          preferred_time: choice(TIME_SLOTS),
          alternate_date: isoDate,
        },
      },
      applicant: {
        type: "object",
        required: ["given_names", "surname"],
        properties: { given_names: name, surname: name },
      },
      contact: {
        type: "object",
        required: ["email", "phone_e164"],
        properties: {
          email: { type: "string", format: "email", maxLength: 254 },
          phone_e164: { type: "string", pattern: "^\\+[1-9][0-9]{6,14}$" },
        },
      },
    },
  };

  const steps = [
    {
      id: "interview",
      title: "Your interview",
      subtitle: "So the expert can play your consular officer.",
      scope: "traveller",
      blocks: [
        {
          kind: "fields",
          fields: [
            { path: "interview.visa_type", label: "Which US visa?", widget: "choice", options: VISA_TYPES },
            { path: "interview.consulate", label: "Your consulate", widget: "choice", options: CONSULATES },
            { path: "interview.consulate_date", label: "Your consulate interview date", widget: "date", optional: true },
            {
              path: "interview.ds160_done",
              label: "Have you filled the DS-160?",
              widget: "choice",
              options: [
                { value: "yes", label: "Yes" },
                { value: "no", label: "No" },
              ],
            },
          ],
        },
      ],
    },
    {
      id: "times",
      title: "When suits you",
      subtitle: "We confirm a time and send a Google Meet link.",
      scope: "traveller",
      blocks: [
        { kind: "notice", tone: "info", text: "45 minutes with an expert, on Google Meet." },
        {
          kind: "fields",
          fields: [
            { path: "interview.preferred_date", label: "Best day for the mock", widget: "date" },
            { path: "interview.preferred_time", label: "Best time", widget: "choice", options: TIME_SLOTS, help: "India time" },
            { path: "interview.alternate_date", label: "Another day that works", widget: "date", optional: true },
          ],
        },
      ],
    },
    {
      id: "contact",
      title: "How we reach you",
      subtitle: "Your Meet link comes here.",
      scope: "traveller",
      blocks: [
        {
          kind: "fields",
          fields: [
            { path: "applicant.given_names", label: "First name", widget: "name" },
            { path: "applicant.surname", label: "Last name", widget: "name" },
            { path: "contact.email", label: "Email", widget: "text", prefill: "account.email" },
            { path: "contact.phone_e164", label: "Mobile number", widget: "text", placeholder: "+919876543210" },
          ],
        },
      ],
    },
  ];

  return { jsonSchema, uiSchema: { version: 2, submit_label: "Review and pay", steps } };
}

// ── Scheduling (ops) ─────────────────────────────────────────────────────────

export const MEET_PREFIX = "https://meet.google.com/";
export const IST = "Asia/Kolkata";

/** Parses the ops schedule form: a datetime-local in India time and a Meet
 *  link.
 *  @param {unknown} when
 *  @param {unknown} url
 *  @param {Date} [now]
 *  @returns {{ error: string } | { at: Date, tz: string, url: string }} */
export function parseSchedule(when, url, now = new Date()) {
  const w = typeof when === "string" ? when.trim() : "";
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(w);
  if (!m) return { error: "Pick the date and time of the interview." };
  // India has no daylight saving: IST is always UTC+5:30.
  const at = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 5, +m[5] - 30));
  if (Number.isNaN(at.getTime())) return { error: "That date is not valid." };
  if (at.getTime() < now.getTime()) return { error: "That time has already passed." };
  const u = typeof url === "string" ? url.trim() : "";
  if (!u.startsWith(MEET_PREFIX) || u.length <= MEET_PREFIX.length || u.length > 200 || /\s/.test(u)) {
    return { error: `Paste the Google Meet link, starting ${MEET_PREFIX}` };
  }
  return { at, tz: IST, url: u };
}

/** "Mon 5 Jan, 6:30 pm IST". */
export function formatIst(at) {
  const d = at instanceof Date ? at : new Date(at);
  const text = new Intl.DateTimeFormat("en-IN", {
    timeZone: IST,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(d);
  return `${text.replace(/\s+/g, " ").replace(/\b(am|pm)\b/i, (x) => x.toLowerCase())} IST`;
}
