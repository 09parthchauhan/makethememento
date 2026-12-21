import { describe, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { activationProblems, mapDbError } = await import("./shared");

describe("activationProblems", () => {
  const active = { active: true };
  test("a buy product needs an active size, an image and an active category", () => {
    expect(
      activationProblems({ purchaseMode: "buy", imageCount: 1 }, active, 1),
    ).toEqual([]);
    expect(
      activationProblems({ purchaseMode: "buy", imageCount: 1 }, active, 0),
    ).toEqual(["no_active_size"]);
    expect(
      activationProblems({ purchaseMode: "buy", imageCount: 0 }, active, 1),
    ).toEqual(["no_image"]);
    expect(
      activationProblems(
        { purchaseMode: "buy", imageCount: 1 },
        { active: false },
        1,
      ),
    ).toEqual(["category_archived"]);
    expect(
      activationProblems(
        { purchaseMode: "buy", imageCount: 0 },
        { active: false },
        0,
      ),
    ).toHaveLength(3);
  });

  test("a quote product needs only an image and an active category", () => {
    expect(
      activationProblems({ purchaseMode: "quote", imageCount: 1 }, active, 0),
    ).toEqual([]);
    expect(
      activationProblems({ purchaseMode: "quote", imageCount: 0 }, active, 0),
    ).toEqual(["no_image"]);
    expect(
      activationProblems(
        { purchaseMode: "quote", imageCount: 1 },
        { active: false },
        0,
      ),
    ).toEqual(["category_archived"]);
  });
});

describe("mapDbError", () => {
  const pg = (code: string, constraint_name: string) =>
    Object.assign(new Error("db"), { code, constraint_name });
  const wrapped = (inner: unknown) =>
    Object.assign(new Error("Failed query"), { cause: inner });

  test.each([
    ["products_slug_unique", "slug_taken"],
    ["categories_name_unique", "name_taken"],
  ])("maps unique violation %s to %s", (constraint, code) => {
    expect(mapDbError(wrapped(pg("23505", constraint)))).toMatchObject({
      code,
    });
  });

  test("maps a missing category (foreign key) to invalid_input", () => {
    expect(
      mapDbError(wrapped(pg("23503", "products_category_id_categories_id_fk"))),
    ).toMatchObject({
      code: "invalid_input",
    });
  });

  test.each([
    "product_sizes_buy_product_only",
    "products_quote_without_active_sizes",
  ])("maps the %s guard (23514) to rule_violation", (guard) => {
    expect(mapDbError(wrapped(pg("23514", guard)))).toMatchObject({
      code: "rule_violation",
    });
  });

  test("leaves other check violations and unknown errors unchanged", () => {
    const check = pg("23514", "products_sort_order_check");
    expect(mapDbError(check)).toBe(check);
    const other = new Error("boom");
    expect(mapDbError(other)).toBe(other);
  });
});
