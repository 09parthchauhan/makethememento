// Development-only seed: two synthetic sample products with sizes and
// templates, safe to rerun. Refuses any database that is not on localhost.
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
const canvas = {
  id: "c0a00000-0000-4000-8000-000000000001",
  slug: "classic-canvas",
  name: "Classic Canvas Print",
  description: "Synthetic development product: a photo printed on canvas.",
  productType: "canvas",
  templateId: "c0a00000-0000-4000-8000-000000000011",
};
const acrylic = {
  id: "c0a00000-0000-4000-8000-000000000002",
  slug: "clear-acrylic",
  name: "Clear Acrylic Print",
  description: "Synthetic development product: a photo printed behind acrylic.",
  productType: "acrylic",
  templateId: "c0a00000-0000-4000-8000-000000000012",
};

export async function seedDevelopmentDatabase(
  environment: Record<string, string | undefined> = process.env,
): Promise<void> {
  assertOperatorModeDisabled(environment.MOCK_MODE);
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

      for (const product of [canvas, acrylic]) {
        await tx`
          insert into products (id, slug, name, description, product_type)
          values (${product.id}, ${product.slug}, ${product.name}, ${product.description}, ${product.productType})
          on conflict do nothing
        `;
      }
      await tx`
        insert into product_sizes (id, product_id, label, width_in, height_in, price_usd_cents)
        values
          ('c0a00000-0000-4000-8000-000000000101', ${canvas.id}, '12 x 16 in', 12, 16, 4900),
          ('c0a00000-0000-4000-8000-000000000102', ${canvas.id}, '16 x 20 in', 16, 20, 6900),
          ('c0a00000-0000-4000-8000-000000000103', ${acrylic.id}, '8 x 8 in', 8, 8, 2900)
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
      "Development seed complete: 2 synthetic sample products (classic-canvas, clear-acrylic) with sizes and templates.",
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
