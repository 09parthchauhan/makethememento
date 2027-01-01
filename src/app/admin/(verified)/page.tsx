import { redirect } from "next/navigation";

import { resolveAdminAccess } from "@/features/admin/admin-access";
import { AdminAccessState } from "@/features/admin/admin-feedback";
import { AdminDashboardPage } from "@/features/admin/catalogue/admin-dashboard-page";

export default async function AdminHomeRoute() {
  const access = await resolveAdminAccess();
  if (access.kind === "mfa_required") {
    redirect("/admin/mfa");
  }
  if (access.kind !== "authorized") {
    return <AdminAccessState kind={access.kind} returnTo="/admin" />;
  }
  return <AdminDashboardPage role={access.role} />;
}
