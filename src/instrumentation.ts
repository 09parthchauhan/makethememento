export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // Both dev and production servers must reject incomplete configuration.
    try {
      await import("@/lib/env");
    } catch (error) {
      // Next.js can retain its listening process after a rejected hook.
      // Configuration failure is fatal, not a recoverable request error.
      console.error(
        error instanceof Error &&
          error.message.startsWith("Invalid server environment variables:")
          ? error.message
          : "Server environment initialization failed.",
      );
      process.exit(1);
    }
  }
}
