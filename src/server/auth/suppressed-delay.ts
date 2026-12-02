import { randomInt } from "node:crypto";

/** Inclusive bounds, in milliseconds, of the suppressed-request delay. */
export const SUPPRESSED_EMAIL_DELAY_MS = { min: 250, max: 750 } as const;

/**
 * Waits a random, bounded time before answering an email-link request that
 * was suppressed (staff, admin or deleted-customer email), so it does not
 * return obviously faster than a request that really sends an email. This
 * narrows the timing difference; it is not a constant-time guarantee.
 * `pick` returns an integer in [min, maxExclusive); a bad draw is clamped.
 */
export function suppressedEmailDelay(
  pick: (min: number, maxExclusive: number) => number = randomInt,
): Promise<void> {
  const { min, max } = SUPPRESSED_EMAIL_DELAY_MS;
  const drawn = pick(min, max + 1);
  const ms = Number.isInteger(drawn)
    ? Math.min(max, Math.max(min, drawn))
    : min;
  return new Promise((resolve) => setTimeout(resolve, ms));
}
