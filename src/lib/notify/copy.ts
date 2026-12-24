import type { PushMessage } from "@/lib/notify/apns";
import type { ApplicationContext, EnquiryContext } from "@/lib/notify/store";
import { renderEmail } from "@/lib/email/template";
import { formatIst } from "@/lib/filing/mock-interview.mjs";

// What each outbox topic says, and to whom.
//
// Copy rules (contract section 11): short, plain, honest. Nothing promises an
// outcome or a date; the government decides. No em or en dashes. Every
// message says where to look ("Open Earth Visa ...") and nothing more, so a
// lock screen never shows passport details or a refusal reason.

export interface Rendered {
  /** Push and email to the applicant. */
  applicant?: { push: PushMessage; email: { subject: string; text: string; html: string } };
  /** Email to OPS_NOTIFY_EMAIL. */
  ops?: { subject: string; text: string; html: string };
}

const SITE = (process.env.NEXT_PUBLIC_SITE_URL || "https://earthvisa.in").replace(/\/$/, "");

function applicant(title: string, body: string, ref: string, route: string, threadId: string): Rendered {
  const { html, text } = renderEmail({ heading: title, paragraphs: [body, `Reference: ${ref}`] });
  return {
    applicant: {
      push: { title, body, threadId, route },
      email: { subject: title, text, html },
    },
  };
}

function ops(subject: string, line: string, path: string): Rendered {
  const { html, text } = renderEmail({
    heading: subject,
    paragraphs: [line],
    action: { label: "Open in the console", url: `${SITE}${path}` },
  });
  return { ops: { subject, text, html } };
}

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/** Application topics. `place` is the destination country's name. Returns
 *  null when the topic says nothing to anyone (e.g. the applicant's own
 *  action, or a state with no news in it). */
export function renderApplicationTopic(
  topic: string,
  payload: Record<string, unknown>,
  app: ApplicationContext,
  place: string,
): Rendered | null {
  const ref = app.referenceCode;
  const say = (title: string, body: string) => applicant(title, body, ref, `application:${app.id}`, app.id);

  if (app.productKind === "mock_interview") return renderInterviewTopic(topic, payload, app);

  switch (topic) {
    case "application.paid":
      return say("Payment received", `Your ${place} application is in the queue to be filed.`);
    case "application.ready":
      return ops(`Ready to file: ${ref}`, `${ref} (${app.corridorName}) is paid and ready to file.`, `/ops/applications/${app.id}`);
    case "application.action_required":
      return say("Earth Visa needs something from you", `Open Earth Visa to see what your ${place} application needs.`);
    case "application.outcome_ready": {
      const kind = str(payload.kind);
      if (kind === "visa") return say(`Your ${place} visa is ready`, "Open Earth Visa to download it.");
      if (kind === "refusal_letter") return say(`A decision on your ${place} application`, "Open Earth Visa to read it.");
      return say(`A new document for your ${place} application`, "Open Earth Visa to see it.");
    }
    case "application.transition": {
      // The applicant's own moves (withdraw, respond) need no announcement to
      // the person who just made them.
      if ((str(payload.actor) ?? str(payload.actorType)) === "applicant") return null;
      switch (str(payload.to) ?? str(payload.toState)) {
        case "submitted":
          return say("Filed with the government", `Earth Visa filed your ${place} application. The government decides from here.`);
        case "in_progress":
          return say(`Your ${place} application is in progress`, "Open Earth Visa to see the latest.");
        case "approved":
          return say(`Your ${place} visa is ready`, "Open Earth Visa to download it.");
        case "refused":
          // serviceFeeRefundMinor is set only when the transition queued the
          // refusal refund, so this never promises money that is not moving.
          return Number(payload.serviceFeeRefundMinor) > 0
            ? say(
                `A decision on your ${place} application`,
                "Open Earth Visa to read it. We are refunding your Earth Visa fee to your payment method. It usually takes 5 to 7 working days.",
              )
            : say(`A decision on your ${place} application`, "Open Earth Visa to read it.");
        case "outcome_unknown":
          return say(`An update on your ${place} application`, "Open Earth Visa to see it.");
        case "withdrawn":
          return say(`Your ${place} application was withdrawn`, "Open Earth Visa for details.");
        default:
          // blocked is announced by application.action_required, which
          // carries the request; ready has no news for the applicant.
          return null;
      }
    }
    default:
      return null;
  }
}

/** The US visa mock interview. Nothing here is filed with a government, so
 *  nothing may say filed, approved or refused. */
function renderInterviewTopic(
  topic: string,
  payload: Record<string, unknown>,
  app: ApplicationContext,
): Rendered | null {
  const ref = app.referenceCode;
  const route = `application:${app.id}`;
  const say = (title: string, body: string) => applicant(title, body, ref, route, app.id);

  switch (topic) {
    case "application.paid":
      return say("Mock interview booked", "Payment received. We will confirm your time and send a Google Meet link.");
    case "application.ready":
      return ops(
        `Schedule mock interview: ${ref}`,
        `${ref} (${app.corridorName}) is paid. Confirm a time and add the Google Meet link.`,
        `/ops/applications/${app.id}`,
      );
    case "application.interview_scheduled": {
      const at = str(payload.appearanceAt);
      const url = str(payload.meetingUrl);
      if (!at || !url) return null;
      const when = formatIst(at);
      const title = "Your mock interview is confirmed";
      const body = `${when}, 45 minutes on Google Meet.`;
      const { html, text } = renderEmail({
        heading: title,
        paragraphs: [body, "Have your DS-160 and passport with you, and join from a quiet place.", `Reference: ${ref}`],
        action: { label: "Join Google Meet", url },
      });
      return { applicant: { push: { title, body, threadId: app.id, route }, email: { subject: title, text, html } } };
    }
    case "application.action_required":
      return say("Earth Visa needs something from you", "Open Earth Visa to see what your mock interview booking needs.");
    case "application.outcome_ready":
      return say("Your mock interview notes are ready", "Open Earth Visa to see them.");
    case "application.transition": {
      if ((str(payload.actor) ?? str(payload.actorType)) === "applicant") return null;
      switch (str(payload.to) ?? str(payload.toState)) {
        case "approved":
          return say("Thanks for your mock interview", "Open Earth Visa for your notes. Good luck at the consulate.");
        case "withdrawn":
          return say("Your mock interview was cancelled", "Open Earth Visa for details.");
        default:
          // submitted is announced by application.interview_scheduled, which
          // carries the time and the link.
          return null;
      }
    }
    default:
      return null;
  }
}

export function renderEnquiryTopic(topic: string, enquiry: EnquiryContext): Rendered | null {
  const ref = enquiry.referenceCode;
  const path = `/ops/enquiries/${enquiry.id}`;
  switch (topic) {
    case "enquiry.created":
      return ops(`New enquiry ${ref}`, `A new ${enquiry.kind.replace(/_/g, " ")} enquiry, ${ref}, is waiting.`, path);
    case "enquiry.message":
      return ops(`New message on ${ref}`, `The applicant wrote again on ${ref}.`, path);
    case "enquiry.replied":
      return applicant("Earth Visa replied", "Open Earth Visa to read it.", ref, `enquiry:${enquiry.id}`, enquiry.id);
    default:
      return null;
  }
}

let countryNames: Map<string, string> | null = null;

/** Country name for an ISO3 code, from the site's dataset. Loaded on first
 *  use, because the dataset is large and most processes never notify. */
export async function countryName(iso3: string): Promise<string> {
  if (!countryNames) {
    const data = await import("@/data/dataset.json");
    const all = (data.default ?? data).allCountries as { iso3: string; name: string }[];
    countryNames = new Map(all.map((c) => [c.iso3, c.name]));
  }
  return countryNames.get(iso3) ?? iso3;
}
