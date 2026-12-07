// Which payment provider this server talks to, decided once from the
// environment and validated the way gcp-config.ts validates its capabilities:
// absent entirely = payments are off and the routes answer 503
// `payments_unavailable`; present at all = it must be complete and valid, or the
// server refuses to start rather than take money half-configured.
//
// Two providers:
//   razorpay - production. Needs all three RAZORPAY_* values.
//   test     - development only (`PAYMENTS_PROVIDER=test`). A pay page with
//              "Pay (test)" and "Fail (test)" buttons that drive the SAME verify
//              path with a test signature, so the whole flow can be exercised
//              on a laptop or simulator without a Razorpay account. Refused in
//              production, because a provider whose signatures the server
//              mints for itself would mark anything paid.

type Environment = Record<string, string | undefined>;

export type PaymentsProvider =
  | { kind: "razorpay"; keyId: string; keySecret: string; webhookSecret: string }
  | { kind: "test"; keySecret: string; webhookSecret: string };

export class PaymentsConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PaymentsConfigurationError";
  }
}

const RAZORPAY_VARS = ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET"];
const KEY_ID_RE = /^rzp_(test|live)_[A-Za-z0-9]{6,}$/;

/** The secret the test provider signs with. Not a secret at all, which is the
 *  point of refusing the test provider in production. */
const TEST_SECRET = "earthvisa-payments-test-provider";

function read(env: Environment): PaymentsProvider | null {
  const mode = env.PAYMENTS_PROVIDER?.trim() ?? "";
  if (mode && mode !== "razorpay" && mode !== "test") {
    throw new PaymentsConfigurationError("PAYMENTS_PROVIDER must be razorpay or test");
  }
  if (mode === "test") {
    if (env.NODE_ENV === "production") {
      throw new PaymentsConfigurationError("PAYMENTS_PROVIDER=test is refused in production");
    }
    return { kind: "test", keySecret: TEST_SECRET, webhookSecret: TEST_SECRET };
  }

  const present = RAZORPAY_VARS.filter((v) => env[v]?.trim());
  if (present.length === 0) {
    if (mode === "razorpay") {
      throw new PaymentsConfigurationError("PAYMENTS_PROVIDER=razorpay needs RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and RAZORPAY_WEBHOOK_SECRET");
    }
    return null;
  }
  if (present.length !== RAZORPAY_VARS.length) {
    const missing = RAZORPAY_VARS.filter((v) => !env[v]?.trim());
    throw new PaymentsConfigurationError(`Razorpay is partially configured; missing ${missing.join(", ")}`);
  }
  const keyId = env.RAZORPAY_KEY_ID!.trim();
  if (!KEY_ID_RE.test(keyId)) {
    throw new PaymentsConfigurationError("RAZORPAY_KEY_ID must look like rzp_live_... or rzp_test_...");
  }
  if (env.NODE_ENV === "production" && keyId.startsWith("rzp_test_") && env.PAYMENTS_ALLOW_TEST_KEYS !== "1") {
    // A test key in production takes "payments" that never move money, and
    // every application would be marked paid for free.
    throw new PaymentsConfigurationError("RAZORPAY_KEY_ID is a test key in production (set PAYMENTS_ALLOW_TEST_KEYS=1 only for a staging deploy)");
  }
  return {
    kind: "razorpay",
    keyId,
    keySecret: env.RAZORPAY_KEY_SECRET!.trim(),
    webhookSecret: env.RAZORPAY_WEBHOOK_SECRET!.trim(),
  };
}

/** The configured provider, or null when payments are off. A half-configured
 *  environment also reads as off (logged): startup (instrumentation.ts) has
 *  already refused it in production, so this only happens in development,
 *  where answering 503 `payments_unavailable` is the useful behaviour. */
export function configuredProvider(env: Environment = process.env): PaymentsProvider | null {
  try {
    return read(env);
  } catch (error) {
    console.error(`[payments] ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

/** Startup validation, registered in instrumentation.ts. */
export function paymentsConfigErrors(env: Environment = process.env): string[] {
  try {
    read(env);
    return [];
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)];
  }
}

/** Where pay links point. The contract fixes the apex in production; anywhere
 *  else the request's own origin, so a simulator talking to a laptop gets a
 *  link it can open. `PAYMENTS_BASE_URL` overrides both (staging). */
export function payBaseUrl(requestUrl: string, env: Environment = process.env): string {
  const override = env.PAYMENTS_BASE_URL?.trim();
  if (override) return override.replace(/\/+$/, "");
  if (env.NODE_ENV === "production") return "https://earthvisa.in";
  return new URL(requestUrl).origin;
}
