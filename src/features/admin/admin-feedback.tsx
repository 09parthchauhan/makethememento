import Link from "next/link";

import { buildAdminSignInHref } from "./admin-return-path";

export function AdminBadge({
  tone,
  children,
}: {
  tone: "active" | "archived" | "buy" | "quote" | "neutral" | "warning";
  children: string;
}) {
  const styles: Record<typeof tone, string> = {
    active: "border-brand-chocolate bg-brand-chocolate text-brand-white",
    archived: "border-brand-camel/70 bg-brand-white text-brand-chocolate/80",
    buy: "border-brand-chocolate/35 bg-brand-papaya text-brand-chocolate",
    quote: "border-brand-camel/70 bg-brand-papaya/50 text-brand-chocolate",
    neutral: "border-brand-camel/50 bg-brand-white text-brand-chocolate/80",
    warning: "border-amber-700/40 bg-amber-50 text-amber-950",
  };
  return (
    <span
      className={`inline-flex w-fit shrink-0 items-center rounded-soft border px-2 py-0.5 text-xs font-semibold tracking-wide ${styles[tone]}`}
    >
      {children}
    </span>
  );
}

export function AdminErrorBanner({
  message,
  onRetry,
  retryLabel = "Try again",
}: {
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
}) {
  return (
    <div
      role="alert"
      className="flex flex-col gap-3 rounded-soft border border-red-900/25 bg-red-50/70 p-4 text-sm text-red-950 sm:flex-row sm:items-center sm:justify-between"
    >
      <p className="leading-6">{message}</p>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="min-h-10 shrink-0 rounded-soft border border-red-900/50 bg-white px-4 text-xs font-semibold uppercase tracking-wide text-red-950 hover:bg-red-100/60"
        >
          {retryLabel}
        </button>
      ) : null}
    </div>
  );
}

export function AdminSuccessBanner({ message }: { message: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="rounded-soft border border-brand-chocolate/35 bg-brand-papaya/70 p-4 text-sm text-brand-chocolate"
    >
      {message}
    </div>
  );
}

export function AdminLoadingState({ label }: { label: string }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-live="polite"
      className="space-y-4 rounded-panel border border-brand-camel/35 bg-brand-white p-6 sm:p-8"
    >
      <p className="text-sm text-brand-chocolate/75">{label}</p>
      <div aria-hidden="true" className="space-y-3">
        <div className="h-5 w-1/3 animate-pulse rounded-soft bg-brand-papaya/60" />
        <div className="h-4 w-2/3 animate-pulse rounded-soft bg-brand-papaya/45" />
        <div className="grid gap-3 pt-2 sm:grid-cols-2 lg:grid-cols-4">
          <div className="h-24 animate-pulse rounded-panel bg-brand-papaya/40" />
          <div className="h-24 animate-pulse rounded-panel bg-brand-papaya/40" />
          <div className="h-24 animate-pulse rounded-panel bg-brand-papaya/40" />
          <div className="h-24 animate-pulse rounded-panel bg-brand-papaya/40" />
        </div>
      </div>
    </div>
  );
}

export function AdminEmptyState({
  title,
  message,
  action,
}: {
  title: string;
  message: string;
  action?: React.ReactNode;
}) {
  return (
    <section className="rounded-panel border border-brand-camel/40 bg-brand-papaya/25 p-8 sm:p-10">
      <h2 className="font-display text-2xl text-brand-chocolate">{title}</h2>
      <p className="mt-2 max-w-xl text-sm leading-6 text-brand-chocolate/75">
        {message}
      </p>
      {action ? <div className="mt-5">{action}</div> : null}
    </section>
  );
}

export function AdminMfaNotice() {
  return (
    <div
      role="note"
      className="border-b border-amber-700/25 bg-amber-50 px-shell py-2.5 text-xs leading-5 text-amber-950"
    >
      <strong>Rollout notice:</strong> Two-factor authentication enforcement is
      currently disabled by server configuration.{" "}
      <Link href="/admin/mfa" className="font-semibold underline">
        Enroll or verify MFA
      </Link>{" "}
      before enabling enforcement.
    </div>
  );
}

export function AdminAccessState({
  kind,
  returnTo,
}: {
  kind:
    "unavailable" | "unauthenticated" | "mfa_required" | "forbidden" | "error";
  returnTo?: string;
}) {
  if (kind === "mfa_required") {
    return (
      <section className="mx-auto max-w-2xl py-12">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand-chocolate/65">
          Verification required
        </p>
        <h1 className="mt-3 font-display text-4xl leading-tight text-brand-chocolate">
          Verify two-factor authentication to continue
        </h1>
        <p className="mt-4 text-sm leading-6 text-brand-chocolate/75">
          Staff and admin sessions must complete authenticator verification
          before accessing catalogue tools.
        </p>
        <Link
          href="/admin/mfa"
          className="mt-7 inline-flex min-h-11 items-center rounded-soft bg-brand-chocolate px-6 text-sm font-semibold text-brand-white hover:bg-[#74421f]"
        >
          Verify MFA
        </Link>
      </section>
    );
  }
  if (kind === "unavailable") {
    return (
      <section className="mx-auto max-w-2xl py-12">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand-chocolate/65">
          Admin Catalogue
        </p>
        <h1 className="mt-3 font-display text-4xl leading-tight text-brand-chocolate">
          Admin tools are unavailable in development mock mode
        </h1>
        <p className="mt-4 text-sm leading-6 text-brand-chocolate/75">
          Admin catalogue management requires live backend authentication and
          database services. No catalogue requests were made and no mock admin
          data is shown.
        </p>
        <Link
          href="/"
          className="mt-7 inline-flex min-h-11 items-center rounded-soft border border-brand-chocolate px-5 text-sm font-semibold text-brand-chocolate hover:bg-brand-papaya/60"
        >
          Back to storefront
        </Link>
      </section>
    );
  }

  if (kind === "unauthenticated") {
    return (
      <section className="mx-auto max-w-2xl py-12">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand-chocolate/65">
          Authentication required
        </p>
        <h1 className="mt-3 font-display text-4xl leading-tight text-brand-chocolate">
          Sign in to access the catalogue admin
        </h1>
        <p className="mt-4 text-sm leading-6 text-brand-chocolate/75">
          Staff and admin accounts must sign in with an authorized Google
          account.
        </p>
        <Link
          href={buildAdminSignInHref(returnTo)}
          className="mt-7 inline-flex min-h-11 items-center rounded-soft bg-brand-chocolate px-6 text-sm font-semibold text-brand-white hover:bg-[#74421f]"
        >
          Sign in
        </Link>
      </section>
    );
  }

  if (kind === "forbidden") {
    return (
      <section role="alert" className="mx-auto max-w-2xl py-12">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand-chocolate/65">
          Access denied
        </p>
        <h1 className="mt-3 font-display text-4xl leading-tight text-brand-chocolate">
          You do not have access to admin catalogue tools
        </h1>
        <p className="mt-4 text-sm leading-6 text-brand-chocolate/75">
          This area requires an enabled staff or admin account.
        </p>
        <Link
          href="/"
          className="mt-7 inline-flex min-h-11 items-center rounded-soft border border-brand-chocolate px-5 text-sm font-semibold text-brand-chocolate hover:bg-brand-papaya/60"
        >
          Return home
        </Link>
      </section>
    );
  }

  return (
    <section role="alert" className="mx-auto max-w-2xl py-12">
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand-chocolate/65">
        Admin Catalogue
      </p>
      <h1 className="mt-3 font-display text-4xl leading-tight text-brand-chocolate">
        Admin access could not be verified
      </h1>
      <p className="mt-4 text-sm leading-6 text-brand-chocolate/75">
        Please try again shortly. No catalogue data is shown until access is
        confirmed on the server.
      </p>
    </section>
  );
}
