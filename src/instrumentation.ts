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
  if (errors.length) {
    throw new Error(`Invalid GCP runtime configuration:\n- ${errors.join("\n- ")}`);
  }
  const off = disabledCapabilities();
  if (off.length) {
    console.warn(`[startup] not configured, serving 503 for: ${off.join(", ")}`);
  }
  console.info(`[startup] edge header trust: ${edgeTrustMode()}`);
}
