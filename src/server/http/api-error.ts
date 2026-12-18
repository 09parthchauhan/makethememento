import { CatalogError } from "@/server/services/catalog-errors";

// The standard error envelope from docs/api-contract.md. Codes are stable and
// messages are fixed, so they are safe to show and never echo user input.
const errors = {
  invalid_input: { status: 400, message: "The request is not valid." },
  not_found: { status: 404, message: "Not found." },
  internal_error: { status: 500, message: "Something went wrong." },
} as const;

export type ApiErrorCode = keyof typeof errors;

export function apiError(code: ApiErrorCode): Response {
  const { status, message } = errors[code];
  return Response.json({ error: { code, message } }, { status });
}

/** Typed catalogue errors to HTTP. Logs a safe event code only, never the error. */
export function catalogErrorResponse(error: unknown): Response {
  if (error instanceof CatalogError && error.code === "not_found") {
    return apiError("not_found");
  }
  console.error(
    JSON.stringify({
      event: "catalog_read_failed",
      errorType: error instanceof Error ? error.name : "unknown",
    }),
  );
  return apiError("internal_error");
}
