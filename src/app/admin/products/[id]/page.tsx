import { redirect } from "next/navigation";

import { resolveAdminAccess } from "@/features/admin/admin-access";
import { AdminAccessState } from "@/features/admin/admin-feedback";
import { AdminProductDetailPage } from "@/features/admin/catalogue/admin-product-detail-page";

type AdminProductDetailRouteProps = {
  params: Promise<{ id: string }>;
};

export default async function AdminProductDetailRoute({
  params,
}: AdminProductDetailRouteProps) {
  const access = await resolveAdminAccess();
  if (access.kind === "mfa_required") {
    redirect("/admin/mfa");
  }
  if (access.kind !== "authorized") {
    return <AdminAccessState kind={access.kind} returnTo="/admin/products" />;
  }
  const { id } = await params;
  return <AdminProductDetailPage key={id} role={access.role} productId={id} />;
}
