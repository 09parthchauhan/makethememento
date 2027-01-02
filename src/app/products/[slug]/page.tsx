import { cache } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { ProductDetailPage } from "@/features/storefront/product-detail-page";
import { CatalogError } from "@/server/services/catalog-errors";
import { publicCatalog } from "@/server/services/public-catalog";
import {
  productSlugParamsSchema,
  publicProductDetailSchema,
  type PublicProductDetail,
} from "@/server/validators/catalog";

type ProductPageProps = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const loadProductBySlug = cache(
  async (slug: string): Promise<PublicProductDetail | null> => {
    const parsedParams = productSlugParamsSchema.safeParse({ slug });
    if (!parsedParams.success) return null;
    try {
      const raw = await publicCatalog().getProduct(parsedParams.data.slug);
      return publicProductDetailSchema.parse(raw);
    } catch (error) {
      if (error instanceof CatalogError && error.code === "not_found") {
        return null;
      }
      throw error;
    }
  },
);

export async function generateMetadata({
  params,
}: Pick<ProductPageProps, "params">): Promise<Metadata> {
  const { slug } = await params;
  const product = await loadProductBySlug(slug);
  if (!product) {
    return { title: "Product not found" };
  }
  const description = product.description.trim();
  return {
    title: product.name,
    ...(description.length > 0 ? { description } : {}),
  };
}

export default async function ProductPage({
  params,
  searchParams,
}: ProductPageProps) {
  const { slug } = await params;
  const product = await loadProductBySlug(slug);
  if (!product) {
    notFound();
  }

  const query = await searchParams;
  const requestedSizeId =
    typeof query.sizeId === "string" ? query.sizeId : undefined;

  return (
    <ProductDetailPage
      key={product.id}
      product={product}
      initialSizeId={requestedSizeId}
    />
  );
}
