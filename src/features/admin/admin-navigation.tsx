"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const navItems = [
  { href: "/admin", label: "Overview", match: "exact" },
  { href: "/admin/categories", label: "Categories", match: "prefix" },
  { href: "/admin/products", label: "Products", match: "prefix" },
] as const;

function isNavActive(
  pathname: string,
  href: string,
  match: "exact" | "prefix",
): boolean {
  if (match === "prefix") {
    return pathname === href || pathname.startsWith(`${href}/`);
  }
  return pathname === href;
}

export function AdminNavigation() {
  const pathname = usePathname() ?? "";
  return <AdminNavigationContent pathname={pathname} />;
}

export function AdminNavigationContent({ pathname }: { pathname: string }) {
  return (
    <nav
      aria-label="Admin navigation"
      className="-mx-2 flex gap-5 overflow-x-auto px-2 py-2 text-sm sm:gap-7"
    >
      {navItems.map(({ href, label, match }) => {
        const active = isNavActive(pathname, href, match);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={
              active
                ? "min-h-10 shrink-0 border-b-2 border-brand-chocolate px-1 pt-2 font-semibold text-brand-chocolate"
                : "min-h-10 shrink-0 px-1 pt-2 text-brand-chocolate/70 hover:text-brand-chocolate"
            }
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
