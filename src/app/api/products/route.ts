import { apiError, catalogErrorResponse } from "@/server/http/api-error";
import { publicCatalog } from "@/server/services/public-catalog";
import {
  productsQuerySchema,
  publicProductsResponseSchema,
  searchParamsToObject,
} from "@/server/validators/catalog";

// Public: no authentication or authorization guard, by design.
export async function GET(request: Request) {
  const query = productsQuerySchema.safeParse(
    searchParamsToObject(new URL(request.url).searchParams),
  );
  if (!query.success) return apiError("invalid_input");
  try {
    const products = await publicCatalog().listProducts(query.data.category);
    return Response.json(publicProductsResponseSchema.parse({ products }));
  } catch (error) {
    return catalogErrorResponse(error);
  }
}
