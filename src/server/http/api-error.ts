import {
  ForbiddenError,
  MfaRequiredError,
  UnauthenticatedError,
} from "@/server/auth/errors";
import { AdminCatalogError } from "@/server/services/admin-catalog-errors";
import { CatalogError } from "@/server/services/catalog-errors";

// The standard error envelope from docs/api-contract.md. Codes are stable and
// messages are fixed, so they are safe to show and never echo user input.
const errors = {
  invalid_input: { status: 400, message: "The request is not valid." },
  unauthenticated: { status: 401, message: "Sign in to continue." },
  forbidden: { status: 403, message: "You do not have access to this." },
  mfa_required: {
    status: 403,
    message: "Multi-factor authentication verification is required.",
  },
  mfa_invalid_code: {
    status: 403,
    message: "The verification code is invalid or expired.",
  },
  mfa_already_enabled: {
    status: 409,
    message: "Multi-factor authentication is already enabled.",
  },
  mfa_not_enrolled: {
    status: 409,
    message: "Multi-factor authentication is not enrolled yet.",
  },
  mfa_enrollment_expired: {
    status: 409,
    message: "The enrollment setup expired. Start enrollment again.",
  },
  not_found: { status: 404, message: "Not found." },
  slug_taken: { status: 409, message: "That slug is already in use." },
  label_taken: { status: 409, message: "That label is already in use." },
  name_taken: { status: 409, message: "That name is already in use." },
  stale_write: {
    status: 409,
    message: "This record was changed by someone else. Reload and try again.",
  },
  rule_violation: {
    status: 409,
    message: "This change breaks a catalogue rule.",
  },
  payload_too_large: { status: 413, message: "The request body is too large." },
  unsupported_media_type: {
    status: 415,
    message: "This Content-Type is not supported here.",
  },
  rate_limited: {
    status: 429,
    message: "Too many requests. Try again later.",
  },
  internal_error: { status: 500, message: "Something went wrong." },
  service_unavailable: {
    status: 503,
    message: "This service is unavailable. Try again later.",
  },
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

/** Guard and typed admin errors to HTTP. Logs a safe event code only. */
export function adminErrorResponse(error: unknown): Response {
  if (error instanceof UnauthenticatedError) return apiError("unauthenticated");
  if (error instanceof MfaRequiredError) return apiError("mfa_required");
  if (error instanceof ForbiddenError) return apiError("forbidden");
  if (error instanceof AdminCatalogError) return apiError(error.code);
  console.error(
    JSON.stringify({
      event: "admin_catalog_failed",
      errorType: error instanceof Error ? error.name : "unknown",
    }),
  );
  return apiError("internal_error");
}
