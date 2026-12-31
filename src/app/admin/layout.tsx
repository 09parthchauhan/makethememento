import type { Metadata } from "next";
import type { ReactNode } from "react";

import { resolveAdminAccess } from "@/features/admin/admin-access";
import { AdminAccessState } from "@/features/admin/admin-feedback";
import { AdminShell } from "@/features/admin/admin-shell";

export const metadata: Metadata = {
  title: "Catalogue Admin | Make the Memento",
};

export default async function AdminLayout({
  children,
}: {
  children: ReactNode;
}) {
  const access = await resolveAdminAccess();

  if (access.kind === "mfa_required") {
    return (
      <AdminShell role={access.role} hideNavigation>
        {children}
      </AdminShell>
    );
  }

  if (access.kind !== "authorized") {
    return (
      <AdminShell>
        <AdminAccessState kind={access.kind} />
      </AdminShell>
    );
  }

  return (
    <AdminShell role={access.role} twoFactorVerified={access.twoFactorVerified}>
      {children}
    </AdminShell>
  );
}
