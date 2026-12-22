import { afterEach, describe, expect, test, vi } from "vitest";

import { ForbiddenError, UnauthenticatedError } from "@/server/auth/errors";
import { AdminCatalogError } from "@/server/services/admin-catalog-errors";
import { CatalogError } from "@/server/services/catalog-errors";

import {
  adminErrorResponse,
  apiError,
  catalogErrorResponse,
} from "./api-error";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("apiError", () => {
  test.each([
    ["invalid_input", 400],
    ["not_found", 404],
    ["unauthenticated", 401],
    ["forbidden", 403],
    ["slug_taken", 409],
    ["label_taken", 409],
    ["name_taken", 409],
    ["stale_write", 409],
    ["rule_violation", 409],
    ["payload_too_large", 413],
    ["unsupported_media_type", 415],
    ["rate_limited", 429],
    ["internal_error", 500],
    ["service_unavailable", 503],
  ] as const)(
    "%s answers HTTP %i in the standard envelope",
    async (code, status) => {
      const response = apiError(code);
      expect(response.status).toBe(status);
      const body: unknown = await response.json();
      expect(body).toEqual({
        error: { code, message: expect.any(String) },
      });
    },
  );
});

describe("catalogErrorResponse", () => {
  test("maps not_found to 404", async () => {
    const response = catalogErrorResponse(new CatalogError("not_found"));
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({
      error: { code: "not_found" },
    });
  });

  test("maps data failures and unknown errors to a safe 500 and logs only a code", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const unsafe = new Error("select * from products where email = a@b.test");
    for (const error of [new CatalogError("data_failure"), unsafe]) {
      const response = catalogErrorResponse(error);
      expect(response.status).toBe(500);
      const text = JSON.stringify(await response.json());
      expect(text).toContain("internal_error");
      expect(text).not.toContain("select");
      expect(text).not.toContain("a@b.test");
    }
    expect(log).toHaveBeenCalledTimes(2);
    for (const call of log.mock.calls) {
      expect(JSON.stringify(call)).not.toContain("a@b.test");
      expect(JSON.stringify(call)).not.toContain("select");
    }
  });
});

describe("adminErrorResponse", () => {
  test("maps guard errors to 401 and 403", async () => {
    const unauthenticated = adminErrorResponse(new UnauthenticatedError());
    expect(unauthenticated.status).toBe(401);
    expect(await unauthenticated.json()).toMatchObject({
      error: { code: "unauthenticated" },
    });
    const forbidden = adminErrorResponse(new ForbiddenError());
    expect(forbidden.status).toBe(403);
    expect(await forbidden.json()).toMatchObject({
      error: { code: "forbidden" },
    });
  });

  test.each([
    ["not_found", 404],
    ["invalid_input", 400],
    ["slug_taken", 409],
    ["label_taken", 409],
    ["name_taken", 409],
    ["stale_write", 409],
    ["rule_violation", 409],
    ["unsupported_media_type", 415],
  ] as const)("maps AdminCatalogError %s to HTTP %i", async (code, status) => {
    const response = adminErrorResponse(new AdminCatalogError(code));
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ error: { code } });
  });

  test("answers a safe 500 for anything else and logs only the event code", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = adminErrorResponse(
      new Error("insert into categories values ('a@b.test')"),
    );
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: { code: "internal_error", message: "Something went wrong." },
    });
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]?.[0]).toBe(
      JSON.stringify({ event: "admin_catalog_failed", errorType: "Error" }),
    );
  });

  test("never echoes AdminCatalogError internals", async () => {
    const response = adminErrorResponse(new AdminCatalogError("stale_write"));
    const text = JSON.stringify(await response.json());
    expect(text).not.toMatch(/updated_at|select|categories/);
  });
});
