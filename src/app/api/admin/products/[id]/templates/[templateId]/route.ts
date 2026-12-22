import { env } from "@/lib/env";
import { requireAdmin } from "@/server/auth/guards";
import { parseId, readJsonBody } from "@/server/http/admin-request";
import { adminErrorResponse, apiError } from "@/server/http/api-error";
import { isSameOrigin } from "@/server/http/same-origin";
import { updateAdminTemplate } from "@/server/services/admin-catalog/templates";
import {
  adminTemplatePatchSchema,
  adminTemplateSchema,
} from "@/server/validators/catalog";

type Context = { params: Promise<{ id: string; templateId: string }> };

// Admin only. Request order: guard, origin, path ids, body (docs/api-contract.md).
export async function PATCH(request: Request, context: Context) {
  try {
    const auth = await requireAdmin();
    if (!isSameOrigin(request, env.APP_URL)) return apiError("forbidden");
    const params = await context.params;
    const productId = parseId(params.id);
    const templateId = parseId(params.templateId);
    const body = await readJsonBody(
      request,
      adminTemplatePatchSchema(productId),
    );
    if (!body.ok) return body.response;
    const { expectedUpdatedAt, ...changes } = body.data;
    const template = await updateAdminTemplate(
      auth,
      productId,
      templateId,
      changes,
      expectedUpdatedAt,
    );
    return Response.json(adminTemplateSchema.parse(template));
  } catch (error) {
    return adminErrorResponse(error);
  }
}
