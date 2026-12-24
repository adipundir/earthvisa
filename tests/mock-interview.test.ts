import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  MOCK_INTERVIEW,
  buildMockInterviewForm,
  formatIst,
  parseSchedule,
} from "../src/lib/filing/mock-interview.mjs";
import { catalogFor, type Journey } from "../src/lib/filing/catalog";
import type { Corridor } from "../src/lib/filing/store";
import { validateAnswers } from "../src/lib/filing/validate";
import { renderApplicationTopic } from "../src/lib/notify/copy";
import type { ApplicationContext } from "../src/lib/notify/store";
import { allowedFrom } from "../src/lib/ops/applications";

// The US visa mock interview (src/lib/filing/mock-interview.mjs): pure parts,
// no database.

const corridor = (over: Partial<Corridor>): Corridor => ({
  id: "c1",
  residenceIso3: "IND",
  destinationIso3: "VNM",
  visaProductId: "vnm-evisa-90d-single",
  visaType: "e-Visa",
  displayName: "Vietnam e-Visa",
  channel: "e_visa",
  productKind: "visa",
  govtFeePaidBy: "earthvisa",
  govtFeeMinor: 250000,
  serviceFeeMinor: 99900,
  currency: "INR",
  processingDaysMin: 5,
  processingDaysMax: 30,
  processingDaysP50: 18,
  maxStayDays: 90,
  validityDays: null,
  entries: "single",
  refusalRateBp: null,
  documents: [],
  ...over,
});

const interviewCorridor = corridor({
  id: "c2",
  destinationIso3: "USA",
  visaProductId: MOCK_INTERVIEW.visa_product_id,
  displayName: MOCK_INTERVIEW.display_name,
  channel: "interview",
  productKind: "mock_interview",
  govtFeeMinor: 0,
  serviceFeeMinor: 299900,
  govtFeePaidBy: "applicant",
});

const visaJourney = (): Journey => ({ steps: [{ icon: "form", title: "Fill in your details here" }], carry: [], portal: null });

describe("catalog", () => {
  test("old apps never see a mock interview", () => {
    const out = catalogFor([corridor({}), interviewCorridor], { allKinds: false, journeyFor: visaJourney });
    assert.deepEqual(out.map((c) => c.productKind), ["visa"]);
  });

  test("kinds=all returns it with its own journey", () => {
    const out = catalogFor([corridor({}), interviewCorridor], { allKinds: true, journeyFor: visaJourney });
    const mi = out.find((c) => c.productKind === "mock_interview")!;
    assert.equal(mi.serviceFeeMinor, 299900);
    assert.equal(mi.govtFeeMinor, 0);
    assert.ok(mi.journey.steps.some((s) => /Google Meet/.test(s.title)));
    assert.equal(mi.journey.portal, null);
  });
});

describe("booking form", () => {
  const form = buildMockInterviewForm();
  const fields = (form.uiSchema.steps as { blocks: { kind: string; fields?: { path: string; widget: string; optional?: boolean }[] }[] }[])
    .flatMap((s) => s.blocks)
    .flatMap((b) => b.fields ?? []);

  test("every UI field exists in the JSON Schema, with widgets the app draws", () => {
    for (const f of fields) {
      const parts = f.path.split(".");
      let node = form.jsonSchema as Record<string, unknown>;
      for (const p of parts) node = (node.properties as Record<string, Record<string, unknown>>)[p];
      assert.ok(node, `${f.path} missing from schema`);
      assert.ok(["choice", "date", "name", "text"].includes(f.widget), `${f.path}: ${f.widget}`);
    }
  });

  test("asks no passport, photo or documents", () => {
    assert.ok(!fields.some((f) => f.widget === "document" || f.path.startsWith("applicant.passport")));
  });

  const good = {
    interview: { visa_type: "b1b2", consulate: "mumbai", ds160_done: "yes", preferred_date: "2027-01-10", preferred_time: "evening" },
    applicant: { given_names: "Asha", surname: "Rao" },
    contact: { email: "asha@example.com", phone_e164: "+919876543210" },
  };

  test("a complete booking validates", () => {
    assert.deepEqual(validateAnswers({ jsonSchema: form.jsonSchema }, good), []);
  });

  test("the optional dates may be left out, the rest may not", () => {
    const bad = structuredClone(good) as Record<string, Record<string, unknown>>;
    delete bad.interview.preferred_time;
    bad.interview.consulate = "pune";
    const errors = validateAnswers({ jsonSchema: form.jsonSchema }, bad);
    assert.ok(errors.length >= 2);
  });
});

describe("scheduling", () => {
  const now = new Date("2026-12-25T00:00:00Z");

  test("India time and a Meet link", () => {
    const r = parseSchedule("2027-01-05T18:30", "https://meet.google.com/abc-defg-hij", now);
    assert.ok(!("error" in r));
    assert.equal(r.at.toISOString(), "2027-01-05T13:00:00.000Z");
    assert.equal(r.tz, "Asia/Kolkata");
    assert.match(formatIst(r.at), /5 Jan.*6:30 pm IST/);
  });

  test("refuses other links, past times and junk", () => {
    assert.ok("error" in parseSchedule("2027-01-05T18:30", "https://zoom.us/j/1", now));
    assert.ok("error" in parseSchedule("2027-01-05T18:30", "https://meet.google.com/", now));
    assert.ok("error" in parseSchedule("2026-12-01T10:00", "https://meet.google.com/abc", now));
    assert.ok("error" in parseSchedule("tomorrow", "https://meet.google.com/abc", now));
  });

  test("an interview is never filed, refused or left undecided", () => {
    assert.deepEqual(allowedFrom("mock_interview", "submitted"), []);
    assert.deepEqual(allowedFrom("mock_interview", "refused"), []);
    assert.deepEqual(allowedFrom("mock_interview", "outcome_unknown"), []);
    assert.deepEqual(allowedFrom("mock_interview", "approved"), ["submitted"]);
    assert.ok(allowedFrom("mock_interview", "withdrawn").includes("ready"));
    assert.deepEqual(allowedFrom("visa", "submitted"), ["ready"]);
  });
});

describe("copy", () => {
  const app = (kind: ApplicationContext["productKind"]): ApplicationContext => ({
    id: "a1",
    referenceCode: "EV-ABC123",
    state: "ready",
    destinationIso3: "USA",
    corridorName: "US visa mock interview, 45 minutes",
    productKind: kind,
    email: "asha@example.com",
  });
  const text = (r: ReturnType<typeof renderApplicationTopic>) =>
    JSON.stringify(r ?? {}).replace(/\\n/g, " ");

  test("nothing about an interview says filed, approved, refused or visa ready", () => {
    const topics: [string, Record<string, unknown>][] = [
      ["application.paid", {}],
      ["application.ready", {}],
      ["application.transition", { to: "approved", actor: "operator" }],
      ["application.transition", { to: "withdrawn", actor: "operator" }],
      ["application.interview_scheduled", { appearanceAt: "2027-01-05T13:00:00.000Z", meetingUrl: "https://meet.google.com/abc-defg-hij" }],
    ];
    for (const [topic, payload] of topics) {
      const out = text(renderApplicationTopic(topic, payload, app("mock_interview"), "United States"));
      assert.doesNotMatch(out, /filed|approved|refused|visa is ready|Ready to file/i, topic);
      assert.doesNotMatch(out, /[\u2013\u2014]/, `${topic}: no en or em dashes`);
    }
  });

  test("the confirmation email carries the time and a Join Google Meet button", () => {
    const r = renderApplicationTopic(
      "application.interview_scheduled",
      { appearanceAt: "2027-01-05T13:00:00.000Z", meetingUrl: "https://meet.google.com/abc-defg-hij" },
      app("mock_interview"),
      "United States",
    )!;
    assert.match(r.applicant!.email.html, /Join Google Meet/);
    assert.match(r.applicant!.email.html, /https:\/\/meet\.google\.com\/abc-defg-hij/);
    assert.match(r.applicant!.email.text, /6:30 pm IST/);
  });

  test("ops is told to schedule, and visas keep their own wording", () => {
    assert.match(text(renderApplicationTopic("application.ready", {}, app("mock_interview"), "United States")), /Schedule mock interview/);
    assert.match(text(renderApplicationTopic("application.ready", {}, app("visa"), "United States")), /Ready to file/);
    assert.equal(renderApplicationTopic("application.interview_scheduled", {}, app("mock_interview"), "United States"), null);
  });
});
