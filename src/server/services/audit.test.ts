import { describe, expect, test, vi } from "vitest";

// Next.js enforces this marker at bundle time; Vitest runs outside that bundler.
vi.mock("server-only", () => ({}));

const {
  auditAction,
  auditChanges,
  createAuditChanges,
  fitAuditChanges,
  writeAudit,
} = await import("./audit");

const adminId = "a0000000-0000-4000-8000-000000000001";
const entityId = "e0000000-0000-4000-8000-000000000001";

describe("auditChanges", () => {
  test("records only the fields that changed, as from and to", () => {
    expect(
      auditChanges(
        { name: "Old", sortOrder: 1, active: true },
        { name: "New", sortOrder: 1, active: true },
      ),
    ).toEqual({ name: { from: "Old", to: "New" } });
  });

  test("records every changed field", () => {
    expect(auditChanges({ a: 1, b: "x" }, { a: 2, b: null })).toEqual({
      a: { from: 1, to: 2 },
      b: { from: "x", to: null },
    });
  });

  test("gives nothing for equal arrays and equal objects", () => {
    expect(
      auditChanges(
        { imageKeys: ["a", "b"], attributes: { x: "1", y: "2" } },
        { imageKeys: ["a", "b"], attributes: { y: "2", x: "1" } },
      ),
    ).toEqual({});
  });

  test("treats reordered imageKeys as a change", () => {
    expect(
      auditChanges({ imageKeys: ["a", "b"] }, { imageKeys: ["b", "a"] }),
    ).toEqual({ imageKeys: { from: ["a", "b"], to: ["b", "a"] } });
  });

  test("detects a change inside nested json", () => {
    expect(
      auditChanges(
        { printArea: { x: 0, y: 0, width: 10, height: 10 } },
        { printArea: { x: 0, y: 0, width: 11, height: 10 } },
      ),
    ).toEqual({
      printArea: {
        from: { x: 0, y: 0, width: 10, height: 10 },
        to: { x: 0, y: 0, width: 11, height: 10 },
      },
    });
  });

  test("does not confuse null, empty string, zero and false", () => {
    expect(
      Object.keys(
        auditChanges(
          { a: null, b: "", c: 0, d: false },
          { a: "", b: 0, c: false, d: null },
        ),
      ),
    ).toEqual(["a", "b", "c", "d"]);
  });

  test("only looks at the fields of the after-state", () => {
    expect(auditChanges({ a: 1, ignored: 5 }, { a: 1 })).toEqual({});
  });
});

describe("createAuditChanges", () => {
  test("wraps the created fields under after", () => {
    expect(createAuditChanges({ name: "N" })).toEqual({ after: { name: "N" } });
  });
});

describe("auditAction", () => {
  test("active true to false is an archive", () => {
    expect(
      auditAction(
        "category",
        { active: true, name: "a" },
        { active: false, name: "a" },
      ),
    ).toBe("category.archive");
  });

  test("active false to true is a restore", () => {
    expect(auditAction("product", { active: false }, { active: true })).toBe(
      "product.restore",
    );
  });

  test("only imageKeys changing on a product is images_update", () => {
    expect(
      auditAction(
        "product",
        { active: true, imageKeys: ["a", "b"], name: "n" },
        { active: true, imageKeys: ["b"], name: "n" },
      ),
    ).toBe("product.images_update");
  });

  test("imageKeys plus another field changing is a plain update", () => {
    expect(
      auditAction(
        "product",
        { imageKeys: ["a"], name: "n" },
        { imageKeys: [], name: "m" },
      ),
    ).toBe("product.update");
  });

  test("any other change is an update", () => {
    expect(auditAction("size", { label: "a" }, { label: "b" })).toBe(
      "size.update",
    );
    expect(auditAction("template", { bleedPx: 1 }, { bleedPx: 2 })).toBe(
      "template.update",
    );
  });

  test("active changing together with other fields still archives", () => {
    expect(
      auditAction(
        "size",
        { active: true, label: "a" },
        { active: false, label: "b" },
      ),
    ).toBe("size.archive");
  });
});

describe("fitAuditChanges", () => {
  test("returns a normal entry unchanged", () => {
    const changes = { name: { from: "a", to: "b" } };
    expect(fitAuditChanges(changes)).toBe(changes);
  });

  test("replaces long text by length and sha256 when the entry is too large", () => {
    const long = "\u{1F600}".repeat(2000);
    const fitted = fitAuditChanges({
      description: { from: long, to: long + "x" },
      name: { from: "a", to: "b" },
      imageKeys: { from: ["k".repeat(300)], to: [] },
    });
    expect(fitted).toEqual({
      description: {
        from: { length: 2000, sha256: expect.stringMatching(/^[0-9a-f]{64}$/) },
        to: { length: 2001, sha256: expect.stringMatching(/^[0-9a-f]{64}$/) },
      },
      name: { from: "a", to: "b" },
      imageKeys: {
        from: [{ length: 300, sha256: expect.any(String) }],
        to: [],
      },
    });
  });
});

describe("writeAudit", () => {
  const auth = { adminUserId: adminId, role: "admin" as const };

  test("skips the insert when there are no changes", async () => {
    const tx = { execute: vi.fn() };
    const written = await writeAudit(tx, auth, {
      action: "category.update",
      entity: "category",
      entityId,
      changes: {},
    });
    expect(written).toBe(false);
    expect(tx.execute).not.toHaveBeenCalled();
  });

  test("inserts exactly one row when there are changes", async () => {
    const tx = { execute: vi.fn().mockResolvedValue([]) };
    const written = await writeAudit(tx, auth, {
      action: "category.update",
      entity: "category",
      entityId,
      changes: { name: { from: "a", to: "b" } },
    });
    expect(written).toBe(true);
    expect(tx.execute).toHaveBeenCalledOnce();
  });

  test("refuses an action outside the allowed list before touching the database", async () => {
    const tx = { execute: vi.fn() };
    await expect(
      writeAudit(tx, auth, {
        action: "category.delete" as never,
        entity: "category",
        entityId,
        changes: { a: 1 },
      }),
    ).rejects.toThrow();
    expect(tx.execute).not.toHaveBeenCalled();
  });
});
