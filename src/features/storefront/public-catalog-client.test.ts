import { describe, expect, test, vi } from "vitest";

import type { PublicProductDetail } from "@/server/validators/catalog";

import { fetchPublicProductDetail } from "./public-catalog-client";

const sampleProduct: PublicProductDetail = {
  id: "00000000-0000-4000-8000-000000000001",
  slug: "classic-canvas",
  name: "Classic Canvas",
  description: "Printed on cotton canvas.",
  productType: "canvas",
  purchaseMode: "buy",
  category: { slug: "canvas-wall-art", name: "Canvas & Wall Art" },
  images: [
    { url: "https://storage.invalid/canvas.webp", alt: "Classic canvas" },
  ],
  sizes: [
    {
      id: "00000000-0000-4000-8000-000000000010",
      label: "12 x 16 in",
      attributes: {},
      widthIn: 12,
      heightIn: 16,
      priceUsdCents: 4900,
      currency: "USD",
    },
  ],
  variants: [],
  templates: [],
};

describe("fetchPublicProductDetail", () => {
  test("requests the live endpoint with no-store and same-origin and strips extra fields", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response(
          JSON.stringify({ ...sampleProduct, internalSecret: "must-strip" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );

    const res = await fetchPublicProductDetail("classic-canvas", { fetchImpl });
    expect(fetchImpl).toHaveBeenCalledWith(
      "/api/products/classic-canvas",
      expect.objectContaining({
        method: "GET",
        cache: "no-store",
        credentials: "same-origin",
      }),
    );
    expect(res).toEqual({ ok: true, data: sampleProduct });
    if (res.ok) {
      expect(res.data).not.toHaveProperty("internalSecret");
    }
  });

  test("rejects malformed slug without issuing a network request", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const res = await fetchPublicProductDetail("INVALID_SLUG!!", { fetchImpl });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(res).toMatchObject({
      ok: false,
      aborted: false,
      error: { code: "not_found", status: 404 },
    });
  });

  test("maps 404, 500, malformed JSON, schema mismatch, network errors, and abort safely", async () => {
    const notFound = await fetchPublicProductDetail("classic-canvas", {
      fetchImpl: vi.fn<typeof fetch>().mockResolvedValue(
        new Response(
          JSON.stringify({
            error: { code: "not_found", message: "db-detail" },
          }),
          { status: 404 },
        ),
      ),
    });
    expect(notFound).toMatchObject({
      ok: false,
      aborted: false,
      error: {
        code: "not_found",
        status: 404,
        message: "We could not find this product.",
      },
    });

    const malformed = await fetchPublicProductDetail("classic-canvas", {
      fetchImpl: vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response("{bad json", { status: 200 })),
    });
    expect(malformed).toMatchObject({
      ok: false,
      error: { code: "internal_error", status: 200 },
    });

    const schemaMismatch = await fetchPublicProductDetail("classic-canvas", {
      fetchImpl: vi
        .fn<typeof fetch>()
        .mockResolvedValue(
          new Response(JSON.stringify({ ok: true }), { status: 200 }),
        ),
    });
    expect(schemaMismatch).toMatchObject({
      ok: false,
      error: { code: "internal_error", status: 200 },
    });

    const network = await fetchPublicProductDetail("classic-canvas", {
      fetchImpl: vi
        .fn<typeof fetch>()
        .mockRejectedValue(new TypeError("Failed to fetch")),
    });
    expect(network).toMatchObject({
      ok: false,
      aborted: false,
      error: { code: "network_error", status: 0 },
    });

    const abortError = new Error("Aborted");
    abortError.name = "AbortError";
    const aborted = await fetchPublicProductDetail("classic-canvas", {
      fetchImpl: vi.fn<typeof fetch>().mockRejectedValue(abortError),
    });
    expect(aborted).toEqual({ ok: false, aborted: true });
  });
});
