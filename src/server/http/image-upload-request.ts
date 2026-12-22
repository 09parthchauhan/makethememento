import {
  imageUploadPurposeSchema,
  type ImageUploadPurpose,
} from "@/server/validators/catalog";

import { readCappedBytes, type JsonBodyResult } from "./admin-request";
import { apiError } from "./api-error";

/** Contract limit for one uploaded image file. */
export const MAX_IMAGE_FILE_BYTES = 8 * 1024 * 1024;
/** Whole multipart request: the file plus a fixed allowance for framing. */
export const MAX_IMAGE_REQUEST_BYTES = MAX_IMAGE_FILE_BYTES + 512 * 1024;

export type ImageUpload = { purpose: ImageUploadPurpose; bytes: Uint8Array };

const fail = (code: Parameters<typeof apiError>[0]) =>
  ({ ok: false, response: apiError(code) }) as const;

/**
 * Admin image upload body: Content-Type multipart/form-data (415) before
 * size (413, enforced while streaming), then exactly one `file` part and one
 * `purpose` field (400). The client filename and part Content-Type are
 * ignored; the real type is decided later from the bytes.
 */
export async function readImageUpload(
  request: Request,
): Promise<JsonBodyResult<ImageUpload>> {
  const contentType = request.headers.get("content-type");
  const mediaType = contentType?.split(";")[0]?.trim().toLowerCase();
  if (!contentType || mediaType !== "multipart/form-data") {
    return fail("unsupported_media_type");
  }
  const body = await readCappedBytes(request, MAX_IMAGE_REQUEST_BYTES);
  if (body === null) return fail("payload_too_large");

  let form: FormData;
  try {
    form = await new Response(body, {
      headers: { "content-type": contentType },
    }).formData();
  } catch {
    return fail("invalid_input");
  }

  const names = [...form.keys()].sort();
  if (names.length !== 2 || names[0] !== "file" || names[1] !== "purpose") {
    return fail("invalid_input");
  }
  const file = form.get("file");
  const purpose = imageUploadPurposeSchema.safeParse(form.get("purpose"));
  if (!(file instanceof Blob) || !purpose.success) {
    return fail("invalid_input");
  }
  if (file.size > MAX_IMAGE_FILE_BYTES) return fail("payload_too_large");
  if (file.size === 0) return fail("invalid_input");
  return {
    ok: true,
    data: {
      purpose: purpose.data,
      bytes: new Uint8Array(await file.arrayBuffer()),
    },
  };
}
