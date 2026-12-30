import { globSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, test } from "vitest";

const root = process.cwd();
const apiDir = join(root, "src/app/api");
const posix = (file: string) => file.replaceAll("\\", "/");
const adminRoutes = globSync("admin/**/route.ts", { cwd: apiDir })
  .map(posix)
  .sort();
const allRoutes = globSync("**/route.ts", { cwd: apiDir }).map(posix).sort();

type Handler = { method: string; body: string };

const METHODS = "GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS";

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
}

function handlers(rawSource: string): Handler[] {
  const source = stripComments(rawSource);
  const pattern = new RegExp(
    `export\\s+(?:async\\s+)?(?:function\\s+|const\\s+|let\\s+|var\\s+)(${METHODS})\\b`,
    "g",
  );
  const found = [...source.matchAll(pattern)];
  const declared = found.map((match, index) => ({
    method: match[1] ?? "",
    body: source.slice(match.index, found[index + 1]?.index ?? source.length),
  }));
  // `export { handler as DELETE }` and `export { DELETE }` have no inline body,
  // so they carry an empty body and fail any guard check.
  const listed = [...source.matchAll(/export\s*\{([^}]*)\}/g)].flatMap(
    (match) =>
      (match[1] ?? "")
        .split(",")
        .map(
          (part) =>
            part
              .trim()
              .split(/\s+as\s+/)
              .pop() ?? "",
        )
        .filter((name) => new RegExp(`^(?:${METHODS})$`).test(name))
        .map((method) => ({ method, body: "" })),
  );
  return [...declared, ...listed];
}

const read = (file: string) => readFileSync(join(apiDir, file), "utf8");

const PRE_MFA_ROUTES = new Set([
  "admin/mfa/confirm/route.ts",
  "admin/mfa/enroll/route.ts",
  "admin/mfa/verify/route.ts",
]);
const VERIFIED_ADMIN_IDENTITY_ROUTES = new Set(["admin/mfa/reset/route.ts"]);

describe("admin route inventory", () => {
  test("finds the Phase 2a admin and MFA routes (the scan is not vacuous)", () => {
    expect(adminRoutes).toEqual([
      "admin/categories/[id]/route.ts",
      "admin/categories/route.ts",
      "admin/mfa/confirm/route.ts",
      "admin/mfa/enroll/route.ts",
      "admin/mfa/reset/route.ts",
      "admin/mfa/verify/route.ts",
      "admin/products/[id]/images/route.ts",
      "admin/products/[id]/route.ts",
      "admin/products/[id]/sizes/[sizeId]/route.ts",
      "admin/products/[id]/sizes/route.ts",
      "admin/products/[id]/templates/[templateId]/route.ts",
      "admin/products/[id]/templates/route.ts",
      "admin/products/route.ts",
    ]);
  });

  test.each(adminRoutes)("%s imports a guard", (file) => {
    if (PRE_MFA_ROUTES.has(file)) {
      expect(read(file)).toMatch(
        /import\s*\{[^}]*\brequirePrivilegedIdentity\b[^}]*\}\s*from\s*"@\/server\/auth\/guards"/,
      );
      return;
    }
    if (VERIFIED_ADMIN_IDENTITY_ROUTES.has(file)) {
      expect(read(file)).toMatch(
        /import\s*\{[^}]*\brequireVerifiedAdminIdentity\b[^}]*\}\s*from\s*"@\/server\/auth\/guards"/,
      );
      return;
    }
    expect(read(file)).toMatch(
      /import\s*\{[^}]*\b(requireAdmin|requireStaffOrAdmin)\b[^}]*\}\s*from\s*"@\/server\/auth\/guards"/,
    );
  });

  test.each(adminRoutes)("%s guards every handler correctly", (file) => {
    const found = handlers(read(file));
    expect(found.length).toBeGreaterThan(0);
    for (const { method, body } of found) {
      if (PRE_MFA_ROUTES.has(file)) {
        expect(method, `${file} must be POST`).toBe("POST");
        expect(body, `${file} ${method} guard`).toMatch(
          /\brequirePrivilegedIdentity\(\)/,
        );
        expect(body, `${file} ${method} origin check`).toMatch(
          /isSameOrigin\(/,
        );
      } else if (VERIFIED_ADMIN_IDENTITY_ROUTES.has(file)) {
        expect(method, `${file} must be POST`).toBe("POST");
        expect(body, `${file} ${method} guard`).toMatch(
          /\brequireVerifiedAdminIdentity\(\)/,
        );
        expect(body, `${file} ${method} origin check`).toMatch(
          /isSameOrigin\(/,
        );
      } else if (method === "GET") {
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

  test.each([
    ["a const export", "export const DELETE = async () => {};"],
    ["an aliased export list", "export { handler as DELETE };"],
    ["a plain export list", "export { GET, DELETE };"],
    ["a multi-line export list", "export {\n  a as GET,\n  b as DELETE,\n};"],
  ])("detects a DELETE hidden in %s", (_label, sample) => {
    expect(handlers(sample).map((h) => h.method)).toContain("DELETE");
  });

  test("an export list handler has no guard, so the guard check fails it", () => {
    const [handler] = handlers("export { handler as GET };");
    expect(handler?.body).not.toMatch(/\brequire(StaffOrAdmin|Admin)\(\)/);
  });

  test.each([
    [
      "a line comment",
      "export async function POST() {\n  // requireAdmin()\n}",
    ],
    [
      "a block comment",
      "export async function POST() {\n  /* requireAdmin() */\n}",
    ],
    [
      "a multi-line block comment",
      "export async function POST() {\n  /*\n   requireAdmin();\n  */\n}",
    ],
  ])("ignores a guard that only appears in %s", (_label, sample) => {
    const [handler] = handlers(sample);
    expect(handler?.method).toBe("POST");
    expect(handler?.body).not.toMatch(/\brequireAdmin\(\)/);
  });

  test("keeps a real guard call and a URL string", () => {
    const [handler] = handlers(
      'export async function GET() {\n  const u = "https://x.test"; // note\n  await requireAdmin();\n}',
    );
    expect(handler?.body).toMatch(/\brequireAdmin\(\)/);
    expect(handler?.body).toContain("https://x.test");
  });
});
