export async function register() {
  if (
    process.env.NEXT_RUNTIME !== "nodejs" ||
    process.env.NODE_ENV !== "production" ||
    process.env.NEXT_PHASE === "phase-production-build"
  ) {
    return;
  }

  const { validateGcpRuntimeConfig } = await import("@/lib/gcp-config");
  const errors = validateGcpRuntimeConfig();
  if (errors.length) {
    throw new Error(`Invalid GCP runtime configuration:\n- ${errors.join("\n- ")}`);
  }
}
