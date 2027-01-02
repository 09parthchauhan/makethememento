import { AdminMfaError } from "@/server/services/admin-mfa";

import { adminErrorResponse, apiError } from "./api-error";

export const MFA_NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
  Pragma: "no-cache",
} as const;

export function mfaJsonResponse(data: unknown, status = 200): Response {
  return Response.json(data, {
    status,
    headers: MFA_NO_STORE_HEADERS,
  });
}

function withNoStore(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-store");
  headers.set("Pragma", "no-cache");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function mfaErrorResponse(error: unknown): Response {
  if (error instanceof AdminMfaError) {
    return withNoStore(apiError(error.code));
  }
  return withNoStore(adminErrorResponse(error));
}
