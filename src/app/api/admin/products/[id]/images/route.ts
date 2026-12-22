import { env } from "@/lib/env";
import { requireAdmin } from "@/server/auth/guards";
import { parseId } from "@/server/http/admin-request";
import { adminErrorResponse, apiError } from "@/server/http/api-error";
import { readImageUpload } from "@/server/http/image-upload-request";
import { isSameOrigin } from "@/server/http/same-origin";
import { checkAdminUploadLimit } from "@/server/services/product-images/limit";
import { uploadProductImage } from "@/server/services/product-images/upload";
import {
  adminProductDetailSchema,
  adminTemplateImageUploadSchema,
} from "@/server/validators/catalog";

type Context = { params: Promise<{ id: string }> };

// Admin only. Request order: guard, origin, path id, rate limit, then the
// multipart body (415, 413, 400) (docs/api-contract.md).
export async function POST(request: Request, context: Context) {
  try {
    const auth = await requireAdmin();
    if (!isSameOrigin(request, env.APP_URL)) return apiError("forbidden");
    const productId = parseId((await context.params).id);
    const limit = await checkAdminUploadLimit(auth.adminUserId);
    if (limit === "limited") return apiError("rate_limited");
    if (limit !== "allowed") return apiError("service_unavailable");
    const body = await readImageUpload(request);
    if (!body.ok) return body.response;
    const result = await uploadProductImage(auth, productId, body.data);
    if (result.purpose === "gallery") {
      return Response.json(adminProductDetailSchema.parse(result.product), {
        status: 201,
      });
    }
    return Response.json(
      adminTemplateImageUploadSchema.parse({
        key: result.key,
        url: result.url,
        width: result.width,
        height: result.height,
        downscaled: result.downscaled,
      }),
      { status: 201 },
    );
  } catch (error) {
    return adminErrorResponse(error);
  }
}
