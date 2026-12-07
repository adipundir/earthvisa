export async function register() {
  if (
    process.env.NEXT_RUNTIME !== "nodejs" ||
    process.env.NODE_ENV !== "production" ||
    process.env.NEXT_PHASE === "phase-production-build"
  ) {
    return;
  }

  // Dynamic on purpose: register() is also bundled for the edge runtime, where
  // these Node-only modules (node:crypto via edge.ts) cannot load.
  const { disabledCapabilities, validateGcpRuntimeConfig } = await import("@/lib/gcp-config");
  const { edgeTrustMode } = await import("@/lib/edge");
  const errors = validateGcpRuntimeConfig();
  // Ops console: OPS_EMAILS / OPS_API_TOKEN, present means well-formed.
  const { opsConfigErrors } = await import("@/lib/ops/config");
  errors.push(...opsConfigErrors());
  // Document storage: STORAGE_DRIVER present means valid (and never "local").
  const { storageConfigErrors } = await import("@/lib/filing/storage");
  errors.push(...storageConfigErrors());
  // Payments: RAZORPAY_* all or none; PAYMENTS_PROVIDER=test refused here.
  const { paymentsConfigErrors } = await import("@/lib/payments/config");
  errors.push(...paymentsConfigErrors());
  // Accounts: REVIEW_EMAIL/REVIEW_CODE together; APPLE_* token exchange all or none.
  const { authConfigErrors } = await import("@/lib/auth/config");
  errors.push(...authConfigErrors());
  // Notifications: APNS_* all or none; OPS_NOTIFY_EMAIL and CRON_SECRET well-formed.
  const { notifyConfigErrors } = await import("@/lib/notify/config");
  errors.push(...notifyConfigErrors());
  if (errors.length) {
    throw new Error(`Invalid GCP runtime configuration:\n- ${errors.join("\n- ")}`);
  }
  const off = disabledCapabilities();
  if (off.length) {
    console.warn(`[startup] not configured, serving 503 for: ${off.join(", ")}`);
  }
  console.info(`[startup] edge header trust: ${edgeTrustMode()}`);
}
