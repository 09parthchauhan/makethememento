export async function register() {
  try {
    const { resolveRuntimeMode } = await import("@/lib/mock-mode");
    const mode = resolveRuntimeMode(process.env);

    if (process.env.NEXT_RUNTIME !== "nodejs") return;

    if (mode === "mock") {
      // The public schema is allowlisted and currently requires no values.
      await import("@/lib/env.public");
    } else {
      // All non-mock Node runtimes keep the full server environment validation.
      await import("@/lib/env");
    }
  } catch (error) {
    // Next.js can retain its listening process after a rejected hook.
    // Configuration failure is fatal, not a recoverable request error.
    const message =
      error instanceof Error &&
      (error.message.startsWith("Invalid server environment variables:") ||
        error.message ===
          "MOCK_MODE=true is prohibited when NODE_ENV=production.")
        ? error.message
        : "Server environment initialization failed.";
    console.error(message);
    if (process.env.NEXT_RUNTIME === "nodejs") {
      process.exit(1);
    }
    throw new Error(message);
  }
}
