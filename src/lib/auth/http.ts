import { NextResponse } from "next/server";
import type { CodeFailure } from "@/lib/auth/store";

// Response helpers for the token-dependent API. Every response here carries
// `Cache-Control: no-store`, errors included: a cached 401 replayed to the
// right person signs them out, and a cached account body is someone's email
// address in a shared cache.

export function json(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
}

export function noContent(): NextResponse {
  return new NextResponse(null, { status: 204, headers: { "cache-control": "no-store" } });
}

/** `{error, code, ...extras}`, the contract's error shape. */
export function fail(
  status: number,
  code: string,
  error: string,
  extras: Record<string, unknown> = {},
): NextResponse {
  return json({ error, code, ...extras }, status);
}

export const unauthenticated = () => fail(401, "unauthenticated", "Please sign in again.");
export const unavailable = (code = "unavailable") =>
  fail(503, code, "This is briefly unavailable. Please try again shortly.");

/** The code errors, shared by email verify and link. A lock and the per-IP
 *  failure limit are both 429 rate_limited, the code the app already handles
 *  for start. */
export function codeFailureResponse(failure: CodeFailure): NextResponse {
  switch (failure.reason) {
    case "incorrect":
      return fail(400, "code_incorrect", "That code is not right.", {
        attemptsRemaining: failure.attemptsRemaining,
      });
    case "locked":
      return fail(429, "rate_limited", "Too many wrong codes were entered for this email. Please try again later.", {
        retryAfter: failure.retryAfter,
      });
    case "rate_limited":
      return fail(429, "rate_limited", "Too many wrong codes from your network. Please try again later.", {
        retryAfter: failure.retryAfter,
      });
    default:
      return fail(400, "code_expired", "That code has expired or was already used. Ask for a new one.");
  }
}

/** The JSON object body, or null when the body is not a JSON object. */
export async function readObject(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await req.json();
    return body && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Lowercased, trimmed address, or null when it is not one. */
export function normaliseEmail(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const email = input.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[a-z0-9-]{2,}$/.test(email)) return null;
  return email;
}
