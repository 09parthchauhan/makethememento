import { z } from "zod";

import {
  adminCategoriesResponseSchema,
  adminCategorySchema,
  adminProductDetailSchema,
  adminProductsResponseSchema,
  adminSizeSchema,
  adminTemplateImageUploadSchema,
  adminTemplateSchema,
  type AdminCategory,
  type AdminCategoryPatch,
  type AdminProductCreate,
  type AdminProductDetail,
  type AdminProductPatch,
  type AdminProductsQuery,
  type AdminSize,
  type AdminSizeCreate,
  type AdminSizePatch,
  type AdminTemplate,
  type AdminTemplateCreate,
  type AdminTemplateImageUpload,
  type AdminTemplatePatch,
  type ProductSummary,
} from "@/server/validators/catalog";

const apiErrorCodes = [
  "invalid_input",
  "unauthenticated",
  "forbidden",
  "not_found",
  "slug_taken",
  "label_taken",
  "name_taken",
  "stale_write",
  "rule_violation",
  "payload_too_large",
  "unsupported_media_type",
  "rate_limited",
  "internal_error",
  "service_unavailable",
] as const;

export type AdminApiErrorCode =
  (typeof apiErrorCodes)[number] | "network_error";

const SAFE_MESSAGES: Record<AdminApiErrorCode, string> = {
  invalid_input: "Please review the entered fields and try again.",
  unauthenticated: "Your session has expired or you are not signed in.",
  forbidden: "You do not have permission to perform this action.",
  not_found: "The requested record could not be found.",
  slug_taken: "That slug is already in use by another product.",
  label_taken: "That label is already in use.",
  name_taken: "That category name is already in use.",
  stale_write:
    "This record was updated elsewhere. Reload the latest version and try again.",
  rule_violation: "This change breaks a catalogue rule.",
  payload_too_large: "The request body is too large.",
  unsupported_media_type: "This content type is not supported.",
  rate_limited: "Too many requests. Please wait a moment and try again.",
  internal_error: "Something went wrong. Please try again.",
  service_unavailable: "This service is temporarily unavailable.",
  network_error: "Network error. Check your connection and try again.",
};

const errorEnvelopeSchema = z.object({
  error: z.object({
    code: z.enum(apiErrorCodes),
    message: z.string().optional(),
  }),
});

const SERVER_MESSAGE_ALLOWED_CODES: ReadonlySet<AdminApiErrorCode> = new Set([
  "rule_violation",
  "label_taken",
  "name_taken",
  "invalid_input",
]);

function hasUnsafeControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (
      code <= 0x1f ||
      code === 0x7f ||
      (code >= 0x80 && code <= 0x9f) ||
      code === 0x2028 ||
      code === 0x2029
    ) {
      return true;
    }
  }
  return false;
}

function sanitizeServerMessage(
  code: AdminApiErrorCode,
  rawMessage: string | undefined,
): string | null {
  if (!SERVER_MESSAGE_ALLOWED_CODES.has(code) || rawMessage === undefined) {
    return null;
  }
  const trimmed = rawMessage.trim();
  if (trimmed.length === 0 || trimmed.length > 240) return null;
  if (hasUnsafeControlChars(trimmed) || /[<>]/.test(trimmed)) return null;
  if (
    /(?:\bat\s+\S+\s+\(|\b(?:Type|Reference|Syntax|Range|SQL)?Error:|\bstack\b)/i.test(
      trimmed,
    )
  ) {
    return null;
  }
  return trimmed;
}

export type AdminApiClientError = {
  code: AdminApiErrorCode;
  status: number;
  message: string;
};

export type AdminApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; aborted: true }
  | { ok: false; aborted: false; error: AdminApiClientError };

export type AdminRequestOptions = {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
};

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}

function fallbackCodeForStatus(status: number): AdminApiErrorCode {
  if (status === 400) return "invalid_input";
  if (status === 401) return "unauthenticated";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 413) return "payload_too_large";
  if (status === 415) return "unsupported_media_type";
  if (status === 429) return "rate_limited";
  if (status === 503) return "service_unavailable";
  return "internal_error";
}

function toSafeError(
  code: AdminApiErrorCode,
  status: number,
  serverMessage?: string,
): AdminApiResult<never> {
  return {
    ok: false,
    aborted: false,
    error: {
      code,
      status,
      message:
        sanitizeServerMessage(code, serverMessage) ?? SAFE_MESSAGES[code],
    },
  };
}

async function requestJson<T>(
  url: string,
  init: RequestInit,
  schema: z.ZodType<T>,
  options: AdminRequestOptions = {},
): Promise<AdminApiResult<T>> {
  const fetchFn = options.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchFn(url, {
      ...init,
      cache: "no-store",
      credentials: "same-origin",
      signal: options.signal,
    });
  } catch (error) {
    if (isAbortError(error)) return { ok: false, aborted: true };
    return toSafeError("network_error", 0);
  }

  let json: unknown;
  try {
    json = await response.json();
  } catch {
    const code = response.ok
      ? "internal_error"
      : fallbackCodeForStatus(response.status);
    return toSafeError(code, response.status);
  }

  if (!response.ok) {
    const parsedError = errorEnvelopeSchema.safeParse(json);
    const code = parsedError.success
      ? parsedError.data.error.code
      : fallbackCodeForStatus(response.status);
    const serverMessage = parsedError.success
      ? parsedError.data.error.message
      : undefined;
    return toSafeError(code, response.status, serverMessage);
  }

  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    return toSafeError("internal_error", response.status);
  }
  return { ok: true, data: parsed.data };
}

function jsonWriteInit(method: "POST" | "PATCH", body: unknown): RequestInit {
  return {
    method,
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  };
}

export async function listAdminCategories(
  options: AdminRequestOptions = {},
): Promise<AdminApiResult<AdminCategory[]>> {
  const result = await requestJson(
    "/api/admin/categories",
    { method: "GET", headers: { Accept: "application/json" } },
    adminCategoriesResponseSchema,
    options,
  );
  return result.ok ? { ok: true, data: result.data.categories } : result;
}

export function updateAdminCategory(
  id: string,
  patch: AdminCategoryPatch,
  options: AdminRequestOptions = {},
): Promise<AdminApiResult<AdminCategory>> {
  return requestJson(
    `/api/admin/categories/${encodeURIComponent(id)}`,
    jsonWriteInit("PATCH", patch),
    adminCategorySchema,
    options,
  );
}

export async function listAdminProducts(
  query: Partial<AdminProductsQuery> = {},
  options: AdminRequestOptions = {},
): Promise<AdminApiResult<ProductSummary[]>> {
  const search = new URLSearchParams();
  if (query.category) search.set("category", query.category);
  if (query.status) search.set("status", query.status);
  const qs = search.toString();
  const url = qs ? `/api/admin/products?${qs}` : "/api/admin/products";
  const result = await requestJson(
    url,
    { method: "GET", headers: { Accept: "application/json" } },
    adminProductsResponseSchema,
    options,
  );
  return result.ok ? { ok: true, data: result.data.products } : result;
}

export function createAdminProduct(
  input: AdminProductCreate,
  options: AdminRequestOptions = {},
): Promise<AdminApiResult<AdminProductDetail>> {
  return requestJson(
    "/api/admin/products",
    jsonWriteInit("POST", input),
    adminProductDetailSchema,
    options,
  );
}

export function getAdminProduct(
  id: string,
  options: AdminRequestOptions = {},
): Promise<AdminApiResult<AdminProductDetail>> {
  return requestJson(
    `/api/admin/products/${encodeURIComponent(id)}`,
    { method: "GET", headers: { Accept: "application/json" } },
    adminProductDetailSchema,
    options,
  );
}

export function updateAdminProduct(
  id: string,
  patch: AdminProductPatch,
  options: AdminRequestOptions = {},
): Promise<AdminApiResult<AdminProductDetail>> {
  return requestJson(
    `/api/admin/products/${encodeURIComponent(id)}`,
    jsonWriteInit("PATCH", patch),
    adminProductDetailSchema,
    options,
  );
}

function buildImageFormData(
  purpose: "gallery" | "template",
  file: File,
): FormData {
  const form = new FormData();
  form.append("purpose", purpose);
  form.append("file", file);
  return form;
}

export function uploadGalleryImage(
  productId: string,
  file: File,
  options: AdminRequestOptions = {},
): Promise<AdminApiResult<AdminProductDetail>> {
  return requestJson(
    `/api/admin/products/${encodeURIComponent(productId)}/images`,
    {
      method: "POST",
      headers: { Accept: "application/json" },
      body: buildImageFormData("gallery", file),
    },
    adminProductDetailSchema,
    options,
  );
}

export function uploadTemplateImage(
  productId: string,
  file: File,
  options: AdminRequestOptions = {},
): Promise<AdminApiResult<AdminTemplateImageUpload>> {
  return requestJson(
    `/api/admin/products/${encodeURIComponent(productId)}/images`,
    {
      method: "POST",
      headers: { Accept: "application/json" },
      body: buildImageFormData("template", file),
    },
    adminTemplateImageUploadSchema,
    options,
  );
}

export function createAdminSize(
  productId: string,
  input: AdminSizeCreate,
  options: AdminRequestOptions = {},
): Promise<AdminApiResult<AdminSize>> {
  return requestJson(
    `/api/admin/products/${encodeURIComponent(productId)}/sizes`,
    jsonWriteInit("POST", input),
    adminSizeSchema,
    options,
  );
}

export function updateAdminSize(
  productId: string,
  sizeId: string,
  patch: AdminSizePatch,
  options: AdminRequestOptions = {},
): Promise<AdminApiResult<AdminSize>> {
  return requestJson(
    `/api/admin/products/${encodeURIComponent(productId)}/sizes/${encodeURIComponent(sizeId)}`,
    jsonWriteInit("PATCH", patch),
    adminSizeSchema,
    options,
  );
}

export function createAdminTemplate(
  productId: string,
  input: AdminTemplateCreate,
  options: AdminRequestOptions = {},
): Promise<AdminApiResult<AdminTemplate>> {
  return requestJson(
    `/api/admin/products/${encodeURIComponent(productId)}/templates`,
    jsonWriteInit("POST", input),
    adminTemplateSchema,
    options,
  );
}

export function updateAdminTemplate(
  productId: string,
  templateId: string,
  patch: AdminTemplatePatch,
  options: AdminRequestOptions = {},
): Promise<AdminApiResult<AdminTemplate>> {
  return requestJson(
    `/api/admin/products/${encodeURIComponent(productId)}/templates/${encodeURIComponent(templateId)}`,
    jsonWriteInit("PATCH", patch),
    adminTemplateSchema,
    options,
  );
}
