import { CATEGORY_SLUGS, type CategorySlug } from "@/server/validators/catalog";

export type StorefrontNavItem = {
  label: string;
  href: string;
  current?: boolean;
};

export type StorefrontUtilityItem =
  | {
      kind: "link";
      label: string;
      href: string;
      ariaLabel?: string;
      current?: boolean;
    }
  | {
      kind: "status";
      label: string;
      ariaLabel?: string;
    };

export type StorefrontFooterGroup = {
  heading: string;
  links: StorefrontNavItem[];
};

/**
 * Display labels mapped strictly to the four launch CATEGORY_SLUGS defined in
 * src/server/validators/catalog.ts. Does not invent product data or routes.
 */
export const STOREFRONT_CATEGORY_LABELS: Readonly<
  Record<CategorySlug, string>
> = {
  "canvas-wall-art": "Canvas Wall Art",
  "posters-framed-prints": "Posters & Framed Prints",
  "home-lifestyle": "Home & Lifestyle",
  "personalized-gifts": "Personalized Gifts",
};

export function buildCategoryLinks(
  basePath = "/categories",
): StorefrontNavItem[] {
  return CATEGORY_SLUGS.map((slug) => ({
    label: STOREFRONT_CATEGORY_LABELS[slug],
    href: `${basePath}/${slug}`,
  }));
}
