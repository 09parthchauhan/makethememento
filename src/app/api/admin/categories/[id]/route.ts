import { env } from "@/lib/env";
import { requireAdmin } from "@/server/auth/guards";
import { parseId, readJsonBody } from "@/server/http/admin-request";
import { adminErrorResponse, apiError } from "@/server/http/api-error";
import { isSameOrigin } from "@/server/http/same-origin";
import { updateAdminCategory } from "@/server/services/admin-catalog/categories";
import {
  adminCategoryPatchSchema,
  adminCategorySchema,
} from "@/server/validators/catalog";

// Admin only. Request order: guard, origin, path id, body (docs/api-contract.md).
export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requireAdmin();
    if (!isSameOrigin(request, env.APP_URL)) return apiError("forbidden");
    const id = parseId((await context.params).id);
    const body = await readJsonBody(request, adminCategoryPatchSchema);
    if (!body.ok) return body.response;
    const { expectedUpdatedAt, ...changes } = body.data;
    const category = await updateAdminCategory(
      auth,
      id,
      changes,
      expectedUpdatedAt,
    );
    return Response.json(adminCategorySchema.parse(category));
  } catch (error) {
    return adminErrorResponse(error);
  }
}
