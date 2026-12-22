import { env } from "@/lib/env";
import { requireAdmin } from "@/server/auth/guards";
import { parseId, readJsonBody } from "@/server/http/admin-request";
import { adminErrorResponse, apiError } from "@/server/http/api-error";
import { isSameOrigin } from "@/server/http/same-origin";
import { createAdminTemplate } from "@/server/services/admin-catalog/templates";
import {
  adminTemplateCreateSchema,
  adminTemplateSchema,
} from "@/server/validators/catalog";

type Context = { params: Promise<{ id: string }> };

// Admin only. Request order: guard, origin, path id, body (docs/api-contract.md).
export async function POST(request: Request, context: Context) {
  try {
    const auth = await requireAdmin();
    if (!isSameOrigin(request, env.APP_URL)) return apiError("forbidden");
    const productId = parseId((await context.params).id);
    const body = await readJsonBody(
      request,
      adminTemplateCreateSchema(productId),
    );
    if (!body.ok) return body.response;
    const template = await createAdminTemplate(auth, productId, body.data);
    return Response.json(adminTemplateSchema.parse(template), { status: 201 });
  } catch (error) {
    return adminErrorResponse(error);
  }
}
