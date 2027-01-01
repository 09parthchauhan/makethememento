import { readdirSync, readFileSync } from "node:fs";
import { basename, join, relative, sep } from "node:path";
import { describe, expect, test } from "vitest";

const ADMIN_APP_DIR = join(process.cwd(), "src", "app", "admin");
const SOURCE_EXT_PATTERN = /\.(?:ts|tsx|js|jsx)$/;
const TEST_FILE_PATTERN = /\.(?:test|spec)\.(?:ts|tsx|js|jsx)$/;
const ROUTE_ENTRY_PATTERN =
  /^(?:page|layout|template|default)\.(?:ts|tsx|js|jsx)$/;
const EXEMPT_BOUNDARY_PATTERN =
  /^(?:loading|error|not-found)\.(?:ts|tsx|js|jsx)$/;

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\r\n]*/g, "");
}

function isRouteRenderingEntry(filePath: string, source: string): boolean {
  const name = basename(filePath);
  if (TEST_FILE_PATTERN.test(name) || EXEMPT_BOUNDARY_PATTERN.test(name)) {
    return false;
  }
  if (ROUTE_ENTRY_PATTERN.test(name)) return true;
  // Detect custom .ts/.tsx/.js/.jsx files under src/app/admin that export a
  // default React component / JSX-returning route UI, without flagging helpers.
  const stripped = stripComments(source);
  const exportsDefaultFn = /\bexport\s+default\s+(?:async\s+)?function\b/.test(
    stripped,
  );
  const rendersJsx = /<[A-Za-z][\w.]*[\s/>]/.test(stripped);
  return exportsDefaultFn && rendersJsx;
}

const PRE_MFA_PAGE = "src/app/admin/mfa/page.tsx";

function hasAccessGuard(filePath: string, source: string): boolean {
  const stripped = stripComments(source);
  const importsGuard =
    /import\s*\{[^}]*\bresolveAdminAccess\b[^}]*\}\s*from\s*["']@\/features\/admin\/admin-access["']/.test(
      stripped,
    );
  const callsGuard = /\bawait\s+resolveAdminAccess\s*\(\s*\)/.test(stripped);
  const checksAuthorized =
    filePath === PRE_MFA_PAGE
      ? /access\.kind\s*!==\s*["']authorized["']\s*&&\s*access\.kind\s*!==\s*["']mfa_required["']/.test(
          stripped,
        )
      : /access\.kind\s*!==\s*["']authorized["']/.test(stripped);
  return importsGuard && callsGuard && checksAuthorized;
}

function findUnguardedEntries(
  entries: readonly { path: string; source: string }[],
): string[] {
  return entries
    .filter(
      (entry) =>
        isRouteRenderingEntry(entry.path, entry.source) &&
        !hasAccessGuard(entry.path, entry.source),
    )
    .map((entry) => entry.path);
}

function collectAdminSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectAdminSourceFiles(fullPath));
    } else if (
      SOURCE_EXT_PATTERN.test(entry.name) &&
      !TEST_FILE_PATTERN.test(entry.name)
    ) {
      results.push(fullPath);
    }
  }
  return results.sort();
}

function toPosix(filePath: string): string {
  return relative(process.cwd(), filePath).split(sep).join("/");
}

describe("admin route-guard inventory", () => {
  const entries = collectAdminSourceFiles(ADMIN_APP_DIR).map((file) => ({
    path: toPosix(file),
    source: readFileSync(file, "utf8"),
  }));

  test("discovers the admin layout and pages (non-vacuous)", () => {
    const discovered = entries
      .filter((entry) => isRouteRenderingEntry(entry.path, entry.source))
      .map((entry) => entry.path);
    expect(discovered).toContain("src/app/admin/layout.tsx");
    expect(discovered).toContain("src/app/admin/mfa/page.tsx");
    expect(discovered).toContain("src/app/admin/(verified)/layout.tsx");
    expect(discovered).toContain("src/app/admin/(verified)/page.tsx");
    expect(discovered).toContain(
      "src/app/admin/(verified)/categories/page.tsx",
    );
    expect(discovered).toContain("src/app/admin/(verified)/products/page.tsx");
    expect(discovered).toContain(
      "src/app/admin/(verified)/products/new/page.tsx",
    );
    expect(discovered).toContain(
      "src/app/admin/(verified)/products/[id]/page.tsx",
    );
  });

  test("every admin page except /admin/mfa sits under the verified-only layout", () => {
    const pages = entries
      .map((entry) => entry.path)
      .filter((path) => /\/page\.(?:ts|tsx|js|jsx)$/.test(path));
    const outside = pages.filter(
      (path) =>
        path !== PRE_MFA_PAGE && !path.startsWith("src/app/admin/(verified)/"),
    );
    expect(pages.length).toBeGreaterThan(1);
    expect(outside).toEqual([]);
  });

  test("every discovered route-rendering entry invokes resolveAdminAccess()", () => {
    const unguarded = findUnguardedEntries(entries);
    expect(
      unguarded,
      `Unguarded admin route file(s) missing resolveAdminAccess() check: ${unguarded.join(", ")}`,
    ).toEqual([]);
  });

  test("flags unguarded template, default, js/jsx, or custom route-rendering files without false positives", () => {
    const synthetic = [
      {
        path: "src/app/admin/template.tsx",
        source:
          "export default function AdminTemplate({ children }: { children: React.ReactNode }) { return <div>{children}</div>; }",
      },
      {
        path: "src/app/admin/default.tsx",
        source:
          "export default function AdminDefault() { return <div>Fallback</div>; }",
      },
      {
        path: "src/app/admin/secret/page.jsx",
        source:
          "export default function SecretPage() { return <main>Oops</main>; }",
      },
      {
        path: "src/app/admin/custom-view.tsx",
        source:
          "export default function CustomView() { return <section>Unprotected</section>; }",
      },
      {
        path: "src/app/admin/helpers.ts",
        source:
          "export function formatLabel(value: string) { return value.trim(); }",
      },
      {
        path: "src/app/admin/loading.tsx",
        source:
          "export default function Loading() { return <div>Loading</div>; }",
      },
      {
        path: "src/app/admin/error.tsx",
        source: "export default function Error() { return <div>Error</div>; }",
      },
      {
        path: "src/app/admin/page.tsx",
        source: `
          import { resolveAdminAccess } from "@/features/admin/admin-access";
          export default async function Page() {
            const access = await resolveAdminAccess();
            if (access.kind !== "authorized") return null;
            return <main>OK</main>;
          }
        `,
      },
    ];

    expect(findUnguardedEntries(synthetic)).toEqual([
      "src/app/admin/template.tsx",
      "src/app/admin/default.tsx",
      "src/app/admin/secret/page.jsx",
      "src/app/admin/custom-view.tsx",
    ]);
  });

  test("fails if a guard is removed from a route file", () => {
    const existingLayout = entries.find(
      (entry) => entry.path === "src/app/admin/layout.tsx",
    );
    if (!existingLayout) throw new Error("Missing admin layout fixture.");
    const guardStripped = existingLayout.source.replace(
      "await resolveAdminAccess()",
      "Promise.resolve({ kind: 'authorized' as const })",
    );
    expect(
      findUnguardedEntries([
        { path: existingLayout.path, source: guardStripped },
      ]),
    ).toEqual(["src/app/admin/layout.tsx"]);
  });
});
