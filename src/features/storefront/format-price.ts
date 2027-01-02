/**
 * Display-only formatter for server-returned integer USD cent amounts.
 * Never calculates totals, subtotals, or discount percentages.
 */
const USD_FORMATTER = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

export function formatUsdCents(cents: number, currency: "USD" = "USD"): string {
  if (!Number.isInteger(cents) || cents < 0) {
    throw new RangeError("Expected a non-negative integer cent amount.");
  }
  if (currency !== "USD") {
    throw new RangeError("Only USD display formatting is supported.");
  }
  return USD_FORMATTER.format(cents / 100);
}
