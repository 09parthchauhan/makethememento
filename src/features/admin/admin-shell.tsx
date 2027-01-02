import Link from "next/link";
import type { ReactNode } from "react";

import { AdminBadge, AdminMfaNotice } from "./admin-feedback";
import { AdminNavigation } from "./admin-navigation";

export function AdminShell({
  role,
  twoFactorVerified,
  hideNavigation = false,
  children,
}: {
  role?: "admin" | "staff";
  twoFactorVerified?: boolean;
  hideNavigation?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="admin-catalogue-shell min-h-screen bg-brand-white text-brand-chocolate">
      {role && !hideNavigation && twoFactorVerified === false ? (
        <AdminMfaNotice />
      ) : null}
      <header className="border-b border-brand-camel/40 bg-brand-papaya/30">
        <div className="mx-auto max-w-page px-shell pt-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <Link
                href={role ? "/admin" : "/"}
                className="font-display text-2xl tracking-[-0.03em] text-brand-chocolate"
              >
                Make the Memento
              </Link>
              <span className="text-xs font-semibold uppercase tracking-[0.16em] text-brand-chocolate/65">
                Catalogue Admin
              </span>
            </div>

            <div className="flex items-center gap-3">
              {role ? (
                <AdminBadge tone={role === "admin" ? "active" : "neutral"}>
                  {role === "admin" ? "Admin" : "Staff · Read-only"}
                </AdminBadge>
              ) : null}
              <Link
                href="/"
                className="text-xs font-semibold text-brand-chocolate/80 underline underline-offset-4 hover:text-brand-chocolate"
              >
                Storefront
              </Link>
            </div>
          </div>

          {role && !hideNavigation ? <AdminNavigation /> : null}
        </div>
      </header>
      <main
        id="admin-main"
        className="mx-auto max-w-page px-shell py-8 sm:py-10"
      >
        {children}
      </main>
    </div>
  );
}
