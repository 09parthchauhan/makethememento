import { redirect } from "next/navigation";

import { resolveAdminAccess } from "@/features/admin/admin-access";
import { AdminAccessState } from "@/features/admin/admin-feedback";
import { AdminProductsListPage } from "@/features/admin/catalogue/admin-products-list-page";

export default async function AdminProductsRoute() {
  const access = await resolveAdminAccess();
  if (access.kind === "mfa_required") {
    redirect("/admin/mfa");
  }
  if (access.kind !== "authorized") {
    return <AdminAccessState kind={access.kind} returnTo="/admin/products" />;
  }
  return <AdminProductsListPage role={access.role} />;
}
