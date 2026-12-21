// Development-only seed: synthetic sample products in every category, with
// sizes and templates, plus one quote-only product, safe to rerun. Refuses any database that is not on localhost.
// Run with: DATABASE_URL=... node scripts/seed-dev.ts
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import postgres from "postgres";

import { assertOperatorModeDisabled } from "./operator-mode.mjs";

function localDatabaseUrl(value: string | undefined): string {
  if (!value?.trim()) {
    throw new Error(
      "DATABASE_URL is not set. Point it at your local development database.",
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("DATABASE_URL is not a valid URL.");
  }
  if (!/^postgres(?:ql)?:$/.test(parsed.protocol)) {
    throw new Error("DATABASE_URL must be a Postgres URL.");
  }
  const host = parsed.hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
    throw new Error(
      "DATABASE_URL must point to a local (localhost) development database.",
    );
  }
  return value;
}

// Deterministic ids make reruns a no-op through ON CONFLICT DO NOTHING.
// Categories come from migration 0004 and are looked up by their fixed slug.
const canvas = {
  id: "c0a00000-0000-4000-8000-000000000001",
  categorySlug: "canvas-wall-art",
  slug: "classic-canvas",
  name: "Classic Canvas Print",
  description: "Synthetic development product: a photo printed on canvas.",
  productType: "canvas",
  templateId: "c0a00000-0000-4000-8000-000000000011",
};
const acrylic = {
  id: "c0a00000-0000-4000-8000-000000000002",
  categorySlug: "canvas-wall-art",
  slug: "clear-acrylic",
  name: "Clear Acrylic Print",
  description: "Synthetic development product: a photo printed behind acrylic.",
  productType: "acrylic",
  templateId: "c0a00000-0000-4000-8000-000000000012",
};
const poster = {
  id: "c0a00000-0000-4000-8000-000000000003",
  categorySlug: "posters-framed-prints",
  slug: "sample-poster",
  name: "Sample Poster Print",
  description: "Synthetic development product: a photo printed as a poster.",
  productType: "poster",
};
const mug = {
  id: "c0a00000-0000-4000-8000-000000000004",
  categorySlug: "home-lifestyle",
  slug: "sample-mug",
  name: "Sample Photo Mug",
  description: "Synthetic development product: a photo printed on a mug.",
  productType: "mug",
};
const puzzle = {
  id: "c0a00000-0000-4000-8000-000000000005",
  categorySlug: "personalized-gifts",
  slug: "sample-puzzle",
  name: "Sample Photo Puzzle",
  description: "Synthetic development product: a photo printed as a puzzle.",
  productType: "puzzle",
};
// Quote-only: no sizes and no price; customers request a quote instead. The
// image key follows the products/{productId}/{uuid}.webp layout.
const statue = {
  id: "c0a00000-0000-4000-8000-000000000006",
  categorySlug: "personalized-gifts",
  slug: "sample-statue",
  name: "Sample Custom Statue",
  description:
    "Synthetic development product: a custom statue made to a customer's requirements.",
  productType: "statue",
  imageKey:
    "products/c0a00000-0000-4000-8000-000000000006/c0a00000-0000-4000-8000-000000000601.webp",
};
export async function seedDevelopmentDatabase(
  environment: Record<string, string | undefined> = process.env,
): Promise<void> {
  assertOperatorModeDisabled(environment);
  const sql = postgres(localDatabaseUrl(environment.DATABASE_URL), {
    max: 1,
    prepare: false,
    onnotice: () => {},
  });

  try {
    await sql.begin(async (tx) => {
      // Seeds go through the same least-privilege path as the application.
      await tx.unsafe(`set local role mm_app`);
      await tx.unsafe(`select set_config('app.actor', 'admin', true)`);

      for (const product of [canvas, acrylic, poster, mug, puzzle]) {
        await tx`
          insert into products (id, category_id, slug, name, description, product_type)
          values (
            ${product.id},
            (select id from categories where slug = ${product.categorySlug}),
            ${product.slug}, ${product.name}, ${product.description}, ${product.productType}
          )
          on conflict do nothing
        `;
      }
      await tx`
        insert into products (id, category_id, slug, name, description, product_type, purchase_mode, image_keys)
        values (
          ${statue.id},
          (select id from categories where slug = ${statue.categorySlug}),
          ${statue.slug}, ${statue.name}, ${statue.description}, ${statue.productType},
          'quote', ${[statue.imageKey]}
        )
        on conflict do nothing
      `;
      await tx`
        insert into product_sizes (id, product_id, label, width_in, height_in, price_usd_cents, attributes)
        values
          ('c0a00000-0000-4000-8000-000000000101', ${canvas.id}, '12 x 16 in', 12, 16, 4900, '{}'),
          ('c0a00000-0000-4000-8000-000000000102', ${canvas.id}, '16 x 20 in', 16, 20, 6900, '{}'),
          ('c0a00000-0000-4000-8000-000000000103', ${acrylic.id}, '8 x 8 in', 8, 8, 2900, '{}'),
          ('c0a00000-0000-4000-8000-000000000104', ${poster.id}, '18 x 24 in', 18, 24, 2500, '{}'),
          ('c0a00000-0000-4000-8000-000000000105', ${mug.id}, '11 oz', 8.5, 3.5, 1900, '{}'),
          ('c0a00000-0000-4000-8000-000000000106', ${puzzle.id}, '10 x 8 in, 252 pieces', 10, 8, 3400,
           ${tx.json({ pieces: "252" })})
        on conflict do nothing
      `;
      await tx`
        insert into product_templates
          (id, product_id, variant_label, template_image_key, print_area, bleed_px, edge_mode, thickness_mm, material)
        values
          (${canvas.templateId}, ${canvas.id}, 'Wall canvas', 'templates/classic-canvas.png',
           ${tx.json({ x: 0, y: 0, width: 1200, height: 1600 })}, 30, 'wrap', 38, 'canvas'),
          (${acrylic.templateId}, ${acrylic.id}, 'Standard', 'templates/clear-acrylic.png',
           ${tx.json({ x: 0, y: 0, width: 800, height: 800 })}, 20, 'none', 3, 'acrylic')
        on conflict do nothing
      `;
    });
    console.log(
      "Development seed complete: 6 synthetic sample products (5 buy, 1 quote), at least one in each of the 4 categories.",
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("mm_app")) {
      throw new Error(
        "the mm_app role is missing. Apply the migrations to this database first.",
      );
    }
    throw new Error(
      "the seed transaction failed. Check that the migrations were applied.",
    );
  } finally {
    await sql.end();
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  seedDevelopmentDatabase().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "seed failed";
    console.error(`Seed refused: ${message}`);
    process.exitCode = 1;
  });
}
