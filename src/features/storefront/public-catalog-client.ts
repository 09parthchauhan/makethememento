import { z } from "zod";

import {
  productSlugSchema,
  publicProductDetailSchema,
  type PublicProductDetail,
} from "@/server/validators/catalog";

const errorCodes = [
  "invalid_input",
  "not_found",
  "rate_limited",
  "internal_error",
  "service_unavailable",
] as const;

export type PublicCatalogErrorCode =
  (typeof errorCodes)[number] | "network_error";

const SAFE_MESSAGES: Record<PublicCatalogErrorCode, string> = {
  invalid_input: "This product link is invalid.",
  not_found: "We could not find this product.",
  rate_limited: "Too many requests. Please wait a moment and try again.",
  internal_error: "We could not load this product right now. Please try again.",
  service_unavailable: "The catalogue is temporarily unavailable.",
  network_error: "Network error. Check your connection and try again.",
};

const errorEnvelopeSchema = z.object({
  error: z.object({
    code: z.enum(errorCodes),
  }),
});

export type PublicCatalogClientError = {
  code: PublicCatalogErrorCode;
  status: number;
  message: string;
};

export type PublicCatalogResult<T> =
  | { ok: true; data: T }
  | { ok: false; aborted: true }
  | { ok: false; aborted: false; error: PublicCatalogClientError };

export type PublicCatalogRequestOptions = {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
};

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}

function fallbackCodeForStatus(status: number): PublicCatalogErrorCode {
  if (status === 400) return "invalid_input";
  if (status === 404) return "not_found";
  if (status === 429) return "rate_limited";
  if (status === 503) return "service_unavailable";
  return "internal_error";
}

function toError(
  code: PublicCatalogErrorCode,
  status: number,
): PublicCatalogResult<never> {
  return {
    ok: false,
    aborted: false,
    error: { code, status, message: SAFE_MESSAGES[code] },
  };
}

/**
 * Fetches one active product from the live public GET /api/products/[slug]
 * endpoint and validates the response against publicProductDetailSchema.
 */
export async function fetchPublicProductDetail(
  slug: string,
  options: PublicCatalogRequestOptions = {},
): Promise<PublicCatalogResult<PublicProductDetail>> {
  const validSlug = productSlugSchema.safeParse(slug);
  if (!validSlug.success) {
    return toError("not_found", 404);
  }

  const fetchFn = options.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchFn(
      `/api/products/${encodeURIComponent(validSlug.data)}`,
      {
        method: "GET",
        headers: { Accept: "application/json" },
        cache: "no-store",
        credentials: "same-origin",
        signal: options.signal,
      },
    );
  } catch (error) {
    if (isAbortError(error)) return { ok: false, aborted: true };
    return toError("network_error", 0);
  }

  let json: unknown;
  try {
    json = await response.json();
  } catch {
    return toError(
      response.ok ? "internal_error" : fallbackCodeForStatus(response.status),
      response.status,
    );
  }

  if (!response.ok) {
    const parsedErr = errorEnvelopeSchema.safeParse(json);
    const code = parsedErr.success
      ? parsedErr.data.error.code
      : fallbackCodeForStatus(response.status);
    return toError(code, response.status);
  }

  const parsed = publicProductDetailSchema.safeParse(json);
  if (!parsed.success) {
    return toError("internal_error", response.status);
  }
  return { ok: true, data: parsed.data };
}
