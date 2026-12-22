import { env } from "@/lib/env";
import { requireAdmin, requireStaffOrAdmin } from "@/server/auth/guards";
import { readJsonBody } from "@/server/http/admin-request";
import { adminErrorResponse, apiError } from "@/server/http/api-error";
import { isSameOrigin } from "@/server/http/same-origin";
import {
  createAdminProduct,
  listAdminProducts,
} from "@/server/services/admin-catalog/products";
import {
  adminProductCreateSchema,
  adminProductDetailSchema,
  adminProductsQuerySchema,
  adminProductsResponseSchema,
  searchParamsToObject,
} from "@/server/validators/catalog";

// Staff and admins may list; archived products are included.
export async function GET(request: Request) {
  try {
    const auth = await requireStaffOrAdmin();
    const query = adminProductsQuerySchema.safeParse(
      searchParamsToObject(new URL(request.url).searchParams),
    );
    if (!query.success) return apiError("invalid_input");
    const products = await listAdminProducts(auth, query.data);
    return Response.json(adminProductsResponseSchema.parse({ products }));
  } catch (error) {
    return adminErrorResponse(error);
  }
}

// Admin only. Request order: guard, origin, body (docs/api-contract.md).
export async function POST(request: Request) {
  try {
    const auth = await requireAdmin();
    if (!isSameOrigin(request, env.APP_URL)) return apiError("forbidden");
    const body = await readJsonBody(request, adminProductCreateSchema);
    if (!body.ok) return body.response;
    const product = await createAdminProduct(auth, body.data);
    return Response.json(adminProductDetailSchema.parse(product), {
      status: 201,
    });
  } catch (error) {
    return adminErrorResponse(error);
  }
}
