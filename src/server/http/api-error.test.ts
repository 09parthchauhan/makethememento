import { afterEach, describe, expect, test, vi } from "vitest";

import { CatalogError } from "@/server/services/catalog-errors";

import { apiError, catalogErrorResponse } from "./api-error";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("apiError", () => {
  test.each([
    ["invalid_input", 400],
    ["not_found", 404],
    ["internal_error", 500],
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
