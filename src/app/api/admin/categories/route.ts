import { requireStaffOrAdmin } from "@/server/auth/guards";
import { adminErrorResponse } from "@/server/http/api-error";
import { listAdminCategories } from "@/server/services/admin-catalog/categories";
import { adminCategoriesResponseSchema } from "@/server/validators/catalog";

// Staff and admins may read; archived categories are included.
export async function GET(request: Request) {
  void request;
  try {
    const auth = await requireStaffOrAdmin();
    const categories = await listAdminCategories(auth);
    return Response.json(adminCategoriesResponseSchema.parse({ categories }));
  } catch (error) {
    return adminErrorResponse(error);
  }
}
