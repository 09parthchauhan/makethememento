import { apiError, catalogErrorResponse } from "@/server/http/api-error";
import { publicCatalog } from "@/server/services/public-catalog";
import {
  productSlugParamsSchema,
  publicProductDetailSchema,
} from "@/server/validators/catalog";

// Public: no authentication or authorization guard, by design.
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  void request;
  const params = productSlugParamsSchema.safeParse(await context.params);
  if (!params.success) return apiError("invalid_input");
  try {
    const product = await publicCatalog().getProduct(params.data.slug);
    return Response.json(publicProductDetailSchema.parse(product));
  } catch (error) {
    return catalogErrorResponse(error);
  }
}
