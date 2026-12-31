import { resolveAdminAccess } from "@/features/admin/admin-access";
import { AdminAccessState } from "@/features/admin/admin-feedback";
import { AdminMfaClient } from "@/features/admin/mfa/admin-mfa-client";

export default async function AdminMfaRoute() {
  const access = await resolveAdminAccess();
  if (access.kind !== "authorized" && access.kind !== "mfa_required") {
    return <AdminAccessState kind={access.kind} returnTo="/admin/mfa" />;
  }
  return (
    <AdminMfaClient
      role={access.role}
      initialEnrolled={
        access.kind === "mfa_required" ? access.enrolled : access.mfaEnrolled
      }
      initialVerified={access.kind === "authorized" && access.twoFactorVerified}
    />
  );
}
