import { globSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, test } from "vitest";

const root = process.cwd();
const apiDir = join(root, "src/app/api");
const adminRoutes = globSync("admin/**/route.ts", { cwd: apiDir }).sort();
const allRoutes = globSync("**/route.ts", { cwd: apiDir }).sort();

type Handler = { method: string; body: string };

function handlers(source: string): Handler[] {
  const pattern =
    /export\s+(?:async\s+)?(?:function\s+|const\s+)(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g;
  const found = [...source.matchAll(pattern)];
  return found.map((match, index) => ({
    method: match[1] ?? "",
    body: source.slice(match.index, found[index + 1]?.index ?? source.length),
  }));
}

const read = (file: string) => readFileSync(join(apiDir, file), "utf8");

describe("admin route inventory", () => {
  test("finds the Phase 2a admin routes (the scan is not vacuous)", () => {
    expect(adminRoutes).toEqual([
      "admin/categories/[id]/route.ts",
      "admin/categories/route.ts",
      "admin/products/[id]/route.ts",
      "admin/products/[id]/sizes/[sizeId]/route.ts",
      "admin/products/[id]/sizes/route.ts",
      "admin/products/[id]/templates/[templateId]/route.ts",
      "admin/products/[id]/templates/route.ts",
      "admin/products/route.ts",
    ]);
  });

  test.each(adminRoutes)("%s imports a guard", (file) => {
    expect(read(file)).toMatch(
      /import\s*\{[^}]*\b(requireAdmin|requireStaffOrAdmin)\b[^}]*\}\s*from\s*"@\/server\/auth\/guards"/,
    );
  });

  test.each(adminRoutes)("%s guards every handler correctly", (file) => {
    const found = handlers(read(file));
    expect(found.length).toBeGreaterThan(0);
    for (const { method, body } of found) {
      if (method === "GET") {
        expect(body, `${file} GET`).toMatch(
          /\brequire(StaffOrAdmin|Admin)\(\)/,
        );
      } else {
        expect(["POST", "PATCH"], `${file} exports ${method}`).toContain(
          method,
        );
        expect(body, `${file} ${method} guard`).toMatch(/\brequireAdmin\(\)/);
        expect(body, `${file} ${method} must not allow staff`).not.toMatch(
          /requireStaffOrAdmin/,
        );
        expect(body, `${file} ${method} origin check`).toMatch(
          /isSameOrigin\(/,
        );
      }
    }
  });

  test("no admin route exports DELETE (or PUT)", () => {
    for (const file of adminRoutes) {
      const methods = handlers(read(file)).map((h) => h.method);
      expect(methods, file).not.toContain("DELETE");
      expect(methods, file).not.toContain("PUT");
    }
  });

  test("no API route anywhere exports DELETE", () => {
    const withDelete = allRoutes.filter((file) =>
      handlers(read(file)).some((h) => h.method === "DELETE"),
    );
    expect(withDelete.map((f) => relative(apiDir, join(apiDir, f)))).toEqual(
      [],
    );
  });

  test("the handler scan itself recognises methods and bodies", () => {
    const sample = [
      "export async function GET() { requireStaffOrAdmin(); }",
      "export async function DELETE() { }",
    ].join("\n");
    expect(handlers(sample).map((h) => h.method)).toEqual(["GET", "DELETE"]);
    expect(handlers(sample)[0]?.body).toContain("requireStaffOrAdmin");
    expect(handlers(sample)[0]?.body).not.toContain("DELETE");
  });
});
