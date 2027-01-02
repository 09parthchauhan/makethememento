import { redirect } from "next/navigation";

import { resolveAdminAccess } from "@/features/admin/admin-access";
import { AdminAccessState } from "@/features/admin/admin-feedback";
import { AdminProductCreatePage } from "@/features/admin/catalogue/admin-product-create-page";

export default async function AdminProductCreateRoute() {
  const access = await resolveAdminAccess();
  if (access.kind === "mfa_required") {
    redirect("/admin/mfa");
  }
  if (access.kind !== "authorized") {
    return (
      <AdminAccessState kind={access.kind} returnTo="/admin/products/new" />
    );
  }
  return <AdminProductCreatePage role={access.role} />;
}
