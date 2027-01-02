import { redirect } from "next/navigation";
import type { ReactNode } from "react";

import { resolveAdminAccess } from "@/features/admin/admin-access";
import { AdminAccessState } from "@/features/admin/admin-feedback";

/**
 * Defence in depth for every admin page except /admin/mfa: the layout itself
 * redirects sessions that still owe MFA verification, so a page added without
 * its own guard cannot render admin content to an unverified session. Each
 * page keeps its own resolveAdminAccess() guard as a second layer.
 */
export default async function VerifiedAdminLayout({
  children,
}: {
  children: ReactNode;
}) {
  const access = await resolveAdminAccess();

  if (access.kind === "mfa_required") {
    redirect("/admin/mfa");
  }
  if (access.kind !== "authorized") {
    return <AdminAccessState kind={access.kind} returnTo="/admin" />;
  }
  return children;
}
