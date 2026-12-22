import { env } from "@/lib/env";
import { requireAdmin } from "@/server/auth/guards";
import { parseId, readJsonBody } from "@/server/http/admin-request";
import { adminErrorResponse, apiError } from "@/server/http/api-error";
import { isSameOrigin } from "@/server/http/same-origin";
import { updateAdminSize } from "@/server/services/admin-catalog/sizes";
import {
  adminSizePatchSchema,
  adminSizeSchema,
} from "@/server/validators/catalog";

type Context = { params: Promise<{ id: string; sizeId: string }> };

// Admin only. Request order: guard, origin, path ids, body (docs/api-contract.md).
export async function PATCH(request: Request, context: Context) {
  try {
    const auth = await requireAdmin();
    if (!isSameOrigin(request, env.APP_URL)) return apiError("forbidden");
    const params = await context.params;
    const productId = parseId(params.id);
    const sizeId = parseId(params.sizeId);
    const body = await readJsonBody(request, adminSizePatchSchema);
    if (!body.ok) return body.response;
    const { expectedUpdatedAt, ...changes } = body.data;
    const size = await updateAdminSize(
      auth,
      productId,
      sizeId,
      changes,
      expectedUpdatedAt,
    );
    return Response.json(adminSizeSchema.parse(size));
  } catch (error) {
    return adminErrorResponse(error);
  }
}
