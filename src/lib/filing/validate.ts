// The 2020-12 build, not the default one. Ajv's default export only knows
// draft-07, and the corridor form schemas declare 2020-12 - which fails at
// COMPILE time with "no schema with key or ref", i.e. on the checkout path of a
// completed application rather than anywhere a form author would notice.
import Ajv2020 from "ajv/dist/2020";
import type { ErrorObject, ValidateFunction } from "ajv";
import addFormats from "ajv-formats";
import { getApplication } from "@/lib/filing/store";

// One validation for every caller: POST /validate, the checkout (which refuses
// to charge for an application that would fail here), and the ops console.
// Two copies of these rules would drift, and the drift would surface as a paid
// application that the app had called incomplete.

export interface FieldError {
  /** JSON Pointer to the offending field, e.g. "/applicant/surname". */
  path: string;
  message: string;
  /** The JSON Schema keyword that failed, or "document" for a bad file reference. */
  rule: string;
}

// `strict: false` because form authors put UI hints in the JSON Schema too, and
// strict mode would turn an unrecognised annotation into a server error on a
// perfectly valid form. `allErrors` because the app highlights every bad field
// at once instead of walking someone through a long form one error at a time.
// `addUsedSchema: false` because by default Ajv registers every compiled
// schema under its $id, and form version 2 of a corridor usually keeps
// version 1's $id: the second compile would throw "already exists" on the
// validate path of a live application. The cache below is keyed by form
// version id instead, which is the identity that actually means "same rules".
// `verbose` so each error carries its schema, for `x-patternMessage`.
const ajv = addFormats(new Ajv2020({ allErrors: true, strict: false, addUsedSchema: false, verbose: true }));

/** Compiled validators by form version id. Safe forever: published form rows
 *  are immutable and a change is a new row with a new id. Schemas without an id
 *  are cached by object identity instead. */
const byId = new Map<string, ValidateFunction>();
const bySchema = new WeakMap<object, ValidateFunction>();

function validatorFor(form: { id?: string; jsonSchema: Record<string, unknown> }): ValidateFunction {
  const cached = form.id ? byId.get(form.id) : bySchema.get(form.jsonSchema);
  if (cached) return cached;
  const compiled = ajv.compile(form.jsonSchema);
  if (form.id) byId.set(form.id, compiled);
  else bySchema.set(form.jsonSchema, compiled);
  return compiled;
}

/** Ajv reports `required` against the PARENT with the missing key in params;
 *  passing instancePath through would point at the section, not the field. */
function toFieldErrors(errors: ErrorObject[] | null | undefined): FieldError[] {
  if (!errors) return [];
  const seen = new Set<string>();
  const out: FieldError[] = [];
  for (const e of errors) {
    const missing = e.keyword === "required" ? String(e.params.missingProperty ?? "") : "";
    const path = missing ? `${e.instancePath}/${missing}` : e.instancePath || "/";
    const key = `${path}:${e.keyword}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ path, message: humanMessage(e), rule: e.keyword });
  }
  return out;
}

/** What the app shows under the field and on the review screen. Ajv's own
 *  messages are written for schema authors ("must NOT be valid", "must match
 *  pattern \"^[A-Z0-9]{6,12}$\"") and reached people verbatim. A property can
 *  say it better itself with `x-patternMessage`, the same annotation the app
 *  reads for its client-side check; otherwise each keyword has a plain line.
 *  Needs `verbose: true` on the Ajv instance for `parentSchema`. */
function humanMessage(e: ErrorObject): string {
  const own = (e.parentSchema as Record<string, unknown> | undefined)?.["x-patternMessage"];
  const params = e.params as Record<string, unknown>;
  switch (e.keyword) {
    case "required":
      return "This is required.";
    case "pattern":
    case "not":
      return typeof own === "string" ? own : "Check this against the format asked for.";
    case "minLength":
      return Number(params.limit) <= 1 ? "This is required." : `Use at least ${params.limit} characters.`;
    case "maxLength":
      return `Use at most ${params.limit} characters.`;
    case "enum":
    case "const":
      return "Choose one of the listed answers.";
    case "format":
      if (params.format === "date") return "Enter a date.";
      if (params.format === "email") return "Enter an email address.";
      return "This is not valid.";
    case "minimum":
    case "exclusiveMinimum":
      return `Use ${params.limit} or more.`;
    case "maximum":
    case "exclusiveMaximum":
      return `Use ${params.limit} or less.`;
    default:
      return "This is not valid.";
  }
}

/** Answers against a form's JSON Schema. Pure; no database. */
export function validateAnswers(
  form: { id?: string; jsonSchema: Record<string, unknown> },
  answers: unknown,
): FieldError[] {
  const validate = validatorFor(form);
  return validate(answers) ? [] : toFieldErrors(validate.errors);
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The whole application: the pinned form's schema, then every
 *  `documents.<kind>.document_id` must point at an uploaded applicant document
 *  OF THIS APPLICATION and of that kind. Without the second check an answer can
 *  name another application's document id (or one that was deleted, or never
 *  finished uploading) and the operator files with a file that is not there.
 *
 *  Scoped by account like everything else; an application that is not the
 *  caller's comes back as a single `not_found` error rather than as "valid". */
export async function validateApplication(
  accountId: string,
  applicationId: string,
): Promise<FieldError[]> {
  const application = await getApplication(accountId, applicationId);
  if (!application) return [{ path: "/", message: "Application not found.", rule: "not_found" }];

  const errors = validateAnswers(application.form, application.answers);
  const docs = isObject(application.answers.documents) ? application.answers.documents : {};
  const uploaded = new Map(
    application.documents.filter((d) => d.status === "uploaded").map((d) => [d.id, d.kind]),
  );
  for (const [kind, value] of Object.entries(docs)) {
    if (!isObject(value) || value.document_id == null) continue; // the schema reports these
    const path = `/documents/${kind}/document_id`;
    if (errors.some((e) => e.path === path)) continue;
    const id = String(value.document_id);
    const actualKind = uploaded.get(id);
    if (actualKind === undefined) {
      errors.push({ path, message: "Upload this document again.", rule: "document" });
    } else if (actualKind !== kind) {
      errors.push({ path, message: "This is not the right document.", rule: "document" });
    }
  }
  return errors;
}
