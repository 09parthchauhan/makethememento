import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Explicitly fake, non-secret values. This file never connects to a service.
// NEVER use this wrapper to deploy or to exercise real integrations.
export const verificationEnv = Object.freeze({
  DATABASE_URL:
    "postgresql://verification:verification@127.0.0.1:1/verification",
  STORAGE_URL: "https://storage.invalid",
  STORAGE_KEY: "verification-only-storage",
  RAZORPAY_KEY_ID: "verification-only-razorpay-id",
  RAZORPAY_KEY_SECRET: "verification-only-razorpay-secret",
  RAZORPAY_WEBHOOK_SECRET: "verification-only-webhook-secret",
  EMAIL_API_KEY: "verification-only-email",
  AUTH_SECRET: "verification-only-auth-not-a-real-secret",
  // Production validation requires HTTPS. This `.invalid` host is never
  // contacted: the verification server itself still listens on loopback.
  APP_URL: "https://store.invalid",
  SENTRY_DSN: "https://verification@monitoring.invalid/1",
  INNGEST_EVENT_KEY: "verification-only-event",
  INNGEST_SIGNING_KEY: "verification-only-signing",
  UPSTASH_REDIS_REST_URL: "https://redis.invalid",
  UPSTASH_REDIS_REST_TOKEN: "verification-only-redis",
  AUTH_GOOGLE_ID: "verification-only-google-id",
  AUTH_GOOGLE_SECRET: "verification-only-google-secret",
  EMAIL_FROM: "Verification <no-reply@email.invalid>",
  // Deterministic non-secret 32-byte base64 key (0x5a repeated) for offline verification only.
  TWO_FACTOR_ENCRYPTION_KEY: "WlpaWlpaWlpaWlpaWlpaWlpaWlpaWlpaWlpaWlpaWlo=",
});

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const [command, ...args] = process.argv.slice(2);
  if (!command) {
    throw new Error(
      "Usage: node scripts/verification-env.mjs <command> [args]",
    );
  }
  const child = spawn(command, args, {
    stdio: "inherit",
    env: { ...process.env, ...verificationEnv, NEXT_TELEMETRY_DISABLED: "1" },
  });
  child.on("error", () => {
    console.error("Could not launch the verification command.");
    process.exitCode = 1;
  });
  child.on("exit", (code, signal) => {
    process.exitCode = signal ? 1 : (code ?? 1);
  });
}
