import { z } from "zod";

import { AdminCatalogError } from "@/server/services/admin-catalog-errors";

import { apiError } from "./api-error";

export const MAX_BODY_BYTES = 65_536;

export type JsonBodyResult<T> =
  { ok: true; data: T } | { ok: false; response: Response };

function isJson(request: Request): boolean {
  const mediaType = request.headers.get("content-type")?.split(";")[0];
  return mediaType?.trim().toLowerCase() === "application/json";
}

/**
 * Reads at most maxBytes of the body; returns null as soon as the declared
 * length or the streamed total crosses the cap, cancelling the stream.
 */
export async function readCappedBytes(
  request: Request,
  maxBytes: number,
): Promise<Uint8Array<ArrayBuffer> | null> {
  const declared = request.headers.get("content-length");
  if (declared !== null && Number(declared) > maxBytes) return null;
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

async function readCapped(request: Request): Promise<string | null> {
  const bytes = await readCappedBytes(request, MAX_BODY_BYTES);
  return bytes === null ? null : new TextDecoder().decode(bytes);
}

/**
 * Steps 4 and 5 of the admin request order: Content-Type (415) before size
 * (413), then JSON parse (400), then the strict schema (400). Failures carry
 * fixed messages and never echo the input.
 */
export async function readJsonBody<S extends z.ZodType>(
  request: Request,
  schema: S,
): Promise<JsonBodyResult<z.output<S>>> {
  if (!isJson(request)) {
    return { ok: false, response: apiError("unsupported_media_type") };
  }
  const text = await readCapped(request);
  if (text === null) {
    return { ok: false, response: apiError("payload_too_large") };
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, response: apiError("invalid_input") };
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    return { ok: false, response: apiError("invalid_input") };
  }
  return { ok: true, data: parsed.data };
}

/** A malformed id in the URL is indistinguishable from a missing record. */
export function parseId(value: string): string {
  const parsed = z.uuid().safeParse(value);
  if (!parsed.success) throw new AdminCatalogError("not_found");
  return parsed.data.toLowerCase();
}
