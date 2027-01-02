import { redirect } from "next/navigation";

import { resolveAdminAccess } from "@/features/admin/admin-access";
import { AdminAccessState } from "@/features/admin/admin-feedback";
import { AdminCategoriesPage } from "@/features/admin/catalogue/admin-categories-page";

export default async function AdminCategoriesRoute() {
  const access = await resolveAdminAccess();
  if (access.kind === "mfa_required") {
    redirect("/admin/mfa");
  }
  if (access.kind !== "authorized") {
    return <AdminAccessState kind={access.kind} returnTo="/admin/categories" />;
  }
  return <AdminCategoriesPage role={access.role} />;
}
