import { catalogErrorResponse } from "@/server/http/api-error";
import { publicCatalog } from "@/server/services/public-catalog";
import { publicCategoriesResponseSchema } from "@/server/validators/catalog";

// Public: no authentication or authorization guard, by design.
export async function GET(request: Request) {
  void request;
  try {
    const categories = await publicCatalog().listCategories();
    return Response.json(publicCategoriesResponseSchema.parse({ categories }));
  } catch (error) {
    return catalogErrorResponse(error);
  }
}
