import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, test } from "vitest";

const ADMIN_APP_DIR = join(process.cwd(), "src", "app", "admin");

function collectAdminLayoutsAndPages(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectAdminLayoutsAndPages(fullPath));
    } else if (entry.name === "page.tsx" || entry.name === "layout.tsx") {
      results.push(fullPath);
    }
  }
  return results.sort();
}

function toPosix(filePath: string): string {
  return relative(process.cwd(), filePath).split(sep).join("/");
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\r\n]*/g, "");
}

describe("admin layout/page guard inventory", () => {
  const files = collectAdminLayoutsAndPages(ADMIN_APP_DIR);

  test("discovers at least the admin layout and pages (non-vacuous)", () => {
    const rel = files.map(toPosix);
    expect(rel).toContain("src/app/admin/layout.tsx");
    expect(rel).toContain("src/app/admin/page.tsx");
  });

  test("every admin layout.tsx and page.tsx imports and invokes resolveAdminAccess()", () => {
    const unguarded: string[] = [];
    for (const file of files) {
      const source = stripComments(readFileSync(file, "utf8"));
      const importsGuard =
        /import\s*\{[^}]*\bresolveAdminAccess\b[^}]*\}\s*from\s*["']@\/features\/admin\/admin-access["']/.test(
          source,
        );
      const callsGuard = /\bawait\s+resolveAdminAccess\s*\(\s*\)/.test(source);
      const checksAuthorized = /access\.kind\s*!==\s*["']authorized["']/.test(
        source,
      );
      if (!importsGuard || !callsGuard || !checksAuthorized) {
        unguarded.push(toPosix(file));
      }
    }

    expect(
      unguarded,
      `Unguarded admin layout/page file(s) missing resolveAdminAccess() check: ${unguarded.join(", ")}`,
    ).toEqual([]);
  });
});
