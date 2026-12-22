import { env } from "@/lib/env";
import { requireAdmin, requireStaffOrAdmin } from "@/server/auth/guards";
import { parseId, readJsonBody } from "@/server/http/admin-request";
import { adminErrorResponse, apiError } from "@/server/http/api-error";
import { isSameOrigin } from "@/server/http/same-origin";
import {
  getAdminProduct,
  updateAdminProduct,
} from "@/server/services/admin-catalog/products";
import {
  adminProductDetailSchema,
  adminProductPatchSchema,
} from "@/server/validators/catalog";

type Context = { params: Promise<{ id: string }> };

// Staff and admins may read; staff also receive raw storage keys.
export async function GET(request: Request, context: Context) {
  void request;
  try {
    const auth = await requireStaffOrAdmin();
    const id = parseId((await context.params).id);
    const product = await getAdminProduct(auth, id);
    return Response.json(adminProductDetailSchema.parse(product));
  } catch (error) {
    return adminErrorResponse(error);
  }
}

// Admin only. Request order: guard, origin, path id, body (docs/api-contract.md).
export async function PATCH(request: Request, context: Context) {
  try {
    const auth = await requireAdmin();
    if (!isSameOrigin(request, env.APP_URL)) return apiError("forbidden");
    const id = parseId((await context.params).id);
    const body = await readJsonBody(request, adminProductPatchSchema);
    if (!body.ok) return body.response;
    const { expectedUpdatedAt, ...changes } = body.data;
    const product = await updateAdminProduct(
      auth,
      id,
      changes,
      expectedUpdatedAt,
    );
    return Response.json(adminProductDetailSchema.parse(product));
  } catch (error) {
    return adminErrorResponse(error);
  }
}
