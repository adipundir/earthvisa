"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { parseTransition, scheduleInterview, transitionApplication } from "@/lib/ops/applications";
import { parseSchedule } from "@/lib/filing/mock-interview.mjs";
import {
  endOpsSession,
  normalizeEmail,
  OPS_COOKIE,
  opsCookieOptions,
  startOpsSignIn,
  verifyOpsSignIn,
} from "@/lib/ops/auth";
import { isOpsConfigured } from "@/lib/ops/config";
import { parseCorridorPatch, patchCorridor } from "@/lib/ops/corridors";
import { MAX_REPLY_CHARS, replyToEnquiry } from "@/lib/ops/enquiries";
import { kickOutboxAfterResponse } from "@/lib/ops/http";
import { pageAccessMeta, requireOperator } from "@/lib/ops/session";

// Console server actions. Each one authenticates first (requireOperator), then
// calls the same lib function the JSON API calls, then redirects back with a
// short flash in the query string. No client state, so every action also works
// with JavaScript off and from the keyboard alone.

const str = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v : "";
};

const back = (path: string, params: Record<string, string>) =>
  `${path}?${new URLSearchParams(params).toString()}`;

// ── Sign-in ──────────────────────────────────────────────────────────────────

export async function requestCodeAction(fd: FormData) {
  if (!isOpsConfigured()) redirect("/ops/login");
  const email = normalizeEmail(str(fd, "email"));
  // Same answer for every address, like the API.
  await startOpsSignIn(email);
  redirect(back("/ops/login", { email, sent: "1" }));
}

export async function verifyCodeAction(fd: FormData) {
  const email = normalizeEmail(str(fd, "email"));
  const { ip, userAgent } = await pageAccessMeta();
  const result = await verifyOpsSignIn(email, str(fd, "code"), { ip, userAgent });
  if (!result.ok) {
    const error =
      result.code === "code_incorrect"
        ? `That code is not right. ${result.attemptsRemaining} tries left.`
        : result.code === "code_expired"
          ? "That code has expired. Ask for a new one."
          : "The code is 6 digits.";
    redirect(back("/ops/login", { email, sent: "1", error }));
  }
  (await cookies()).set(OPS_COOKIE, result.token, opsCookieOptions());
  redirect("/ops");
}

export async function signOutAction() {
  const store = await cookies();
  await endOpsSession(store.get(OPS_COOKIE)?.value);
  store.set(OPS_COOKIE, "", opsCookieOptions(0));
  redirect("/ops/login");
}

// ── Applications ─────────────────────────────────────────────────────────────

export async function transitionAction(applicationId: string, fd: FormData) {
  const op = await requireOperator();
  const page = `/ops/applications/${applicationId}`;
  const kinds = fd.getAll("documentKinds").filter((v): v is string => typeof v === "string" && v !== "");
  const extra = str(fd, "otherKinds")
    .split(",")
    .map((s) => s.trim().toLowerCase().replace(/\s+/g, "_"))
    .filter(Boolean);
  const input = parseTransition({
    to: str(fd, "to"),
    note: str(fd, "note"),
    governmentReference: str(fd, "governmentReference"),
    message: str(fd, "message"),
    documentKinds: [...kinds, ...extra],
  });
  if ("error" in input) redirect(back(page, { error: input.error }));
  const result = await transitionApplication(op, applicationId, input);
  if (!result.ok) {
    redirect(
      back(page, {
        error: result.reason === "not_found" ? "Not found." : `It is ${result.state} now; that move is not allowed.`,
      }),
    );
  }
  kickOutboxAfterResponse();
  redirect(back(page, { done: input.to }));
}

/** Confirms or moves a mock interview: time in India time + Google Meet link. */
export async function scheduleAction(applicationId: string, fd: FormData) {
  const op = await requireOperator();
  const page = `/ops/applications/${applicationId}`;
  const parsed = parseSchedule(str(fd, "when"), str(fd, "meetingUrl"));
  if ("error" in parsed) redirect(back(page, { error: parsed.error }));
  const result = await scheduleInterview(op, applicationId, parsed);
  if (!result.ok) {
    redirect(
      back(page, {
        error:
          result.reason === "not_found"
            ? "Not found."
            : result.reason === "not_interview"
              ? "Only mock interviews are scheduled here."
              : `It is ${"state" in result ? result.state : "changed"} now; it cannot be scheduled.`,
      }),
    );
  }
  kickOutboxAfterResponse();
  redirect(back(page, { done: "scheduled" }));
}

// ── Enquiries ────────────────────────────────────────────────────────────────

export async function replyAction(enquiryId: string, fd: FormData) {
  const op = await requireOperator();
  const page = `/ops/enquiries/${enquiryId}`;
  const body = str(fd, "body").trim();
  const close = str(fd, "intent") === "close";
  if (!body && !close) redirect(back(page, { error: "Write a reply first." }));
  if (body.length > MAX_REPLY_CHARS) redirect(back(page, { error: `Keep it under ${MAX_REPLY_CHARS} characters.` }));
  if ((await replyToEnquiry(op, enquiryId, { body, close })) === "not_found") {
    redirect(back(page, { error: "Not found." }));
  }
  kickOutboxAfterResponse();
  redirect(back(page, { done: close ? "closed" : "replied" }));
}

// ── Corridors ────────────────────────────────────────────────────────────────

/** Fees are typed in rupees (major units) in the console and stored in paise.
 *  Blank leaves a field unchanged. */
export async function corridorAction(corridorId: string, fd: FormData) {
  await requireOperator();
  const q = str(fd, "q");
  const body: Record<string, unknown> = {};
  const major = (k: string) => {
    const v = str(fd, k).trim();
    if (!v) return;
    const n = Number(v);
    body[`${k}Minor`] = Number.isFinite(n) ? Math.round(n * 100) : NaN;
  };
  major("govtFee");
  major("serviceFee");
  const p50 = str(fd, "processingDaysP50").trim();
  if (p50) body.processingDaysP50 = p50 === "-" ? null : Number(p50);
  const open = str(fd, "isOpen");
  if (open) body.isOpen = open === "true";
  if (fd.has("closedReason")) body.closedReason = str(fd, "closedReason");
  const patch = parseCorridorPatch(body);
  if ("error" in patch) redirect(back("/ops/corridors", { q, error: patch.error }));
  const saved = await patchCorridor(corridorId, patch);
  redirect(back("/ops/corridors", { q, ...(saved ? { done: corridorId } : { error: "Not found." }) }));
}
