"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import {
  AdminErrorBanner,
  AdminSuccessBanner,
} from "@/features/admin/admin-feedback";

type AdminMfaClientProps = {
  role: "admin" | "staff";
  initialEnrolled: boolean;
  initialVerified: boolean;
};

type ApiErrorEnvelope = { error?: { code?: string; message?: string } };

async function readErrorMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as ApiErrorEnvelope;
    if (typeof body.error?.message === "string" && body.error.message.trim()) {
      return body.error.message;
    }
  } catch {
    // Fall back to safe status message.
  }
  if (response.status === 429) {
    return "Too many attempts. Wait a few minutes and try again.";
  }
  if (response.status === 503) {
    return "Verification service is temporarily unavailable. Try again shortly.";
  }
  return "Request could not be completed. Try again.";
}

export function AdminMfaClient({
  role,
  initialEnrolled,
  initialVerified,
}: AdminMfaClientProps) {
  const router = useRouter();
  const [enrolled, setEnrolled] = useState(initialEnrolled);
  const [verified, setVerified] = useState(initialVerified);
  const [pendingSetup, setPendingSetup] = useState<{
    secret: string;
    otpauthUri: string;
    expiresAt: string;
  } | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [codesSaved, setCodesSaved] = useState(false);

  const [useRecovery, setUseRecovery] = useState(false);
  const [code, setCode] = useState("");
  const [recoveryInput, setRecoveryInput] = useState("");
  const [resetInput, setResetInput] = useState("");
  const [resetUseRecovery, setResetUseRecovery] = useState(false);

  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function handleStartEnrollment() {
    setPending(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch("/api/admin/mfa/enroll", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (!response.ok) {
        setError(await readErrorMessage(response));
        return;
      }
      const data = (await response.json()) as {
        secret: string;
        otpauthUri: string;
        expiresAt: string;
      };
      setPendingSetup(data);
      setCode("");
    } catch {
      setError("Network error while starting MFA setup. Try again.");
    } finally {
      setPending(false);
    }
  }

  async function handleConfirmEnrollment(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch("/api/admin/mfa/confirm", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: code.trim() }),
      });
      if (!response.ok) {
        setError(await readErrorMessage(response));
        setCode("");
        return;
      }
      const data = (await response.json()) as {
        verified: true;
        recoveryCodes: string[];
      };
      setPendingSetup(null);
      setCode("");
      setEnrolled(true);
      setVerified(true);
      setRecoveryCodes(data.recoveryCodes);
      setNotice("Two-factor authentication is now enabled and verified.");
    } catch {
      setError("Network error while confirming MFA setup. Try again.");
    } finally {
      setPending(false);
    }
  }

  async function handleVerify(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    setNotice(null);
    const payload = useRecovery
      ? { recoveryCode: recoveryInput.trim() }
      : { code: code.trim() };
    try {
      const response = await fetch("/api/admin/mfa/verify", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        setError(await readErrorMessage(response));
        setCode("");
        setRecoveryInput("");
        return;
      }
      setCode("");
      setRecoveryInput("");
      setVerified(true);
      setNotice("Identity verified. Redirecting to admin...");
      router.replace("/admin");
      router.refresh();
    } catch {
      setError("Network error while verifying code. Try again.");
    } finally {
      setPending(false);
    }
  }

  async function handleReset(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    setNotice(null);
    const payload = resetUseRecovery
      ? { recoveryCode: resetInput.trim() }
      : { code: resetInput.trim() };
    try {
      const response = await fetch("/api/admin/mfa/reset", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        setError(await readErrorMessage(response));
        setResetInput("");
        return;
      }
      setResetInput("");
      setEnrolled(false);
      setVerified(false);
      setRecoveryCodes(null);
      setPendingSetup(null);
      setNotice(
        "MFA has been reset and existing sessions were signed out. Sign in again to re-enroll.",
      );
      router.refresh();
    } catch {
      setError("Network error while resetting MFA. Try again.");
    } finally {
      setPending(false);
    }
  }

  async function handleCopy(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(`${label} copied to clipboard.`);
    } catch {
      setError(`Could not copy ${label.toLowerCase()}. Copy it manually.`);
    }
  }

  return (
    <section className="mx-auto max-w-xl space-y-6 py-8">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand-chocolate/65">
          Security verification
        </p>
        <h1 className="mt-2 font-display text-3xl text-brand-chocolate sm:text-4xl">
          Two-factor authentication
        </h1>
        <p className="mt-3 text-sm leading-6 text-brand-chocolate/75">
          Privileged {role} sessions require a verified authenticator app code
          (or single-use recovery code).
        </p>
      </div>

      {error ? <AdminErrorBanner message={error} /> : null}
      {notice ? <AdminSuccessBanner message={notice} /> : null}

      {recoveryCodes ? (
        <div className="space-y-4 rounded-panel border border-amber-700/35 bg-amber-50/70 p-6">
          <h2 className="font-display text-xl text-brand-chocolate">
            Save your recovery codes now
          </h2>
          <p className="text-sm leading-6 text-brand-chocolate/80">
            These single-use codes are shown only once. Store them in a secure
            password manager in case you lose access to your authenticator app.
          </p>
          <ul
            aria-label="Recovery codes"
            className="grid grid-cols-1 gap-2 rounded-soft border border-amber-700/25 bg-white p-4 font-mono text-sm text-brand-chocolate sm:grid-cols-2"
          >
            {recoveryCodes.map((rc) => (
              <li key={rc}>{rc}</li>
            ))}
          </ul>
          <button
            type="button"
            onClick={() =>
              handleCopy(recoveryCodes.join("\n"), "Recovery codes")
            }
            className="min-h-10 rounded-soft border border-brand-chocolate px-4 text-xs font-semibold uppercase tracking-wide text-brand-chocolate hover:bg-brand-papaya/50"
          >
            Copy all codes
          </button>
          <label className="flex items-start gap-2.5 text-sm text-brand-chocolate">
            <input
              type="checkbox"
              checked={codesSaved}
              onChange={(event) => setCodesSaved(event.target.checked)}
              className="mt-1 h-4 w-4 accent-brand-chocolate"
            />
            <span>I have saved these recovery codes in a safe place.</span>
          </label>
          <Link
            href="/admin"
            aria-disabled={!codesSaved}
            tabIndex={codesSaved ? 0 : -1}
            className={`inline-flex min-h-11 items-center rounded-soft px-6 text-sm font-semibold ${
              codesSaved
                ? "bg-brand-chocolate text-brand-white hover:bg-[#74421f]"
                : "pointer-events-none bg-brand-camel/40 text-brand-chocolate/60"
            }`}
          >
            Continue to Catalogue Admin
          </Link>
        </div>
      ) : null}

      {!enrolled && !recoveryCodes ? (
        <div className="space-y-5 rounded-panel border border-brand-camel/40 bg-brand-papaya/20 p-6">
          <h2 className="font-display text-xl text-brand-chocolate">
            Set up your authenticator app
          </h2>
          {!pendingSetup ? (
            <>
              <p className="text-sm leading-6 text-brand-chocolate/75">
                Start enrollment to generate a private setup key compatible with
                Google Authenticator, 1Password, Authy, or any RFC 6238 app.
              </p>
              <button
                type="button"
                disabled={pending}
                onClick={handleStartEnrollment}
                className="min-h-11 rounded-soft bg-brand-chocolate px-6 text-sm font-semibold text-brand-white hover:bg-[#74421f] disabled:opacity-60"
              >
                {pending ? "Starting setup..." : "Start MFA setup"}
              </button>
            </>
          ) : (
            <form onSubmit={handleConfirmEnrollment} className="space-y-4">
              <p className="text-sm leading-6 text-brand-chocolate/80">
                Add this account to your authenticator app using the setup link
                or manual key below, then enter the 6-digit code to confirm.
              </p>
              <div className="space-y-2 rounded-soft border border-brand-camel/40 bg-white p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-brand-chocolate/65">
                  Manual setup key
                </p>
                <p className="break-all font-mono text-sm text-brand-chocolate">
                  {pendingSetup.secret}
                </p>
                <div className="flex flex-wrap gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => handleCopy(pendingSetup.secret, "Setup key")}
                    className="min-h-9 rounded-soft border border-brand-chocolate/50 px-3 text-xs font-semibold text-brand-chocolate hover:bg-brand-papaya/40"
                  >
                    Copy key
                  </button>
                  <a
                    href={pendingSetup.otpauthUri}
                    className="inline-flex min-h-9 items-center rounded-soft border border-brand-chocolate/50 px-3 text-xs font-semibold text-brand-chocolate underline-offset-4 hover:underline"
                  >
                    Open in authenticator app
                  </a>
                </div>
              </div>
              <div>
                <label
                  htmlFor="mfa-confirm-code"
                  className="block text-sm font-semibold text-brand-chocolate"
                >
                  6-digit verification code
                </label>
                <input
                  id="mfa-confirm-code"
                  name="code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="\d{6}"
                  maxLength={6}
                  required
                  value={code}
                  onChange={(event) =>
                    setCode(event.target.value.replace(/\D/g, "").slice(0, 6))
                  }
                  className="mt-1.5 min-h-11 w-full rounded-soft border border-brand-camel bg-white px-3.5 font-mono text-base tracking-[0.25em] text-brand-chocolate"
                />
              </div>
              <div className="flex flex-wrap gap-3">
                <button
                  type="submit"
                  disabled={pending || code.length !== 6}
                  className="min-h-11 rounded-soft bg-brand-chocolate px-6 text-sm font-semibold text-brand-white hover:bg-[#74421f] disabled:opacity-60"
                >
                  {pending ? "Confirming..." : "Confirm and enable MFA"}
                </button>
                <button
                  type="button"
                  disabled={pending}
                  onClick={handleStartEnrollment}
                  className="min-h-11 rounded-soft border border-brand-chocolate/50 px-4 text-sm font-semibold text-brand-chocolate hover:bg-brand-papaya/40"
                >
                  Regenerate key
                </button>
              </div>
            </form>
          )}
        </div>
      ) : null}

      {enrolled && !verified ? (
        <form
          onSubmit={handleVerify}
          className="space-y-4 rounded-panel border border-brand-camel/40 bg-brand-papaya/20 p-6"
        >
          <h2 className="font-display text-xl text-brand-chocolate">
            {useRecovery ? "Enter a recovery code" : "Enter authenticator code"}
          </h2>
          {useRecovery ? (
            <div>
              <label
                htmlFor="mfa-recovery-code"
                className="block text-sm font-semibold text-brand-chocolate"
              >
                Single-use recovery code
              </label>
              <input
                id="mfa-recovery-code"
                name="recoveryCode"
                type="text"
                autoComplete="off"
                required
                value={recoveryInput}
                onChange={(event) => setRecoveryInput(event.target.value)}
                placeholder="XXXX-XXXX-XXXX-XXXX"
                className="mt-1.5 min-h-11 w-full rounded-soft border border-brand-camel bg-white px-3.5 font-mono text-sm uppercase text-brand-chocolate"
              />
            </div>
          ) : (
            <div>
              <label
                htmlFor="mfa-verify-code"
                className="block text-sm font-semibold text-brand-chocolate"
              >
                6-digit verification code
              </label>
              <input
                id="mfa-verify-code"
                name="code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="\d{6}"
                maxLength={6}
                required
                value={code}
                onChange={(event) =>
                  setCode(event.target.value.replace(/\D/g, "").slice(0, 6))
                }
                className="mt-1.5 min-h-11 w-full rounded-soft border border-brand-camel bg-white px-3.5 font-mono text-base tracking-[0.25em] text-brand-chocolate"
              />
            </div>
          )}
          <div className="flex flex-wrap items-center gap-4">
            <button
              type="submit"
              disabled={
                pending ||
                (useRecovery
                  ? recoveryInput.trim().length < 16
                  : code.length !== 6)
              }
              className="min-h-11 rounded-soft bg-brand-chocolate px-6 text-sm font-semibold text-brand-white hover:bg-[#74421f] disabled:opacity-60"
            >
              {pending ? "Verifying..." : "Verify"}
            </button>
            <button
              type="button"
              onClick={() => {
                setUseRecovery((prev) => !prev);
                setError(null);
              }}
              className="text-sm font-semibold text-brand-chocolate underline underline-offset-4 hover:text-[#74421f]"
            >
              {useRecovery
                ? "Use authenticator app code instead"
                : "Use a recovery code instead"}
            </button>
          </div>
        </form>
      ) : null}

      {enrolled && verified && !recoveryCodes ? (
        <div className="space-y-6">
          <div className="space-y-3 rounded-panel border border-brand-chocolate/30 bg-brand-papaya/25 p-6">
            <h2 className="font-display text-xl text-brand-chocolate">
              MFA verified for this session
            </h2>
            <p className="text-sm leading-6 text-brand-chocolate/75">
              Your session has verified two-factor authentication and remains
              valid within the 12-hour privileged session window.
            </p>
            <Link
              href="/admin"
              className="inline-flex min-h-11 items-center rounded-soft bg-brand-chocolate px-6 text-sm font-semibold text-brand-white hover:bg-[#74421f]"
            >
              Go to Catalogue Admin
            </Link>
          </div>

          {role === "admin" ? (
            <form
              onSubmit={handleReset}
              className="space-y-4 rounded-panel border border-red-900/25 bg-red-50/40 p-6"
            >
              <h2 className="font-display text-lg text-red-950">Reset MFA</h2>
              <p className="text-sm leading-6 text-red-950/80">
                Confirm with a fresh code to remove your current authenticator
                and sign out all active sessions for your account.
              </p>
              <div>
                <label
                  htmlFor="mfa-reset-code"
                  className="block text-sm font-semibold text-red-950"
                >
                  {resetUseRecovery
                    ? "Unused recovery code"
                    : "Fresh 6-digit authenticator code"}
                </label>
                <input
                  id="mfa-reset-code"
                  type="text"
                  autoComplete="off"
                  required
                  value={resetInput}
                  onChange={(event) => setResetInput(event.target.value)}
                  className="mt-1.5 min-h-11 w-full rounded-soft border border-red-900/35 bg-white px-3.5 font-mono text-sm text-brand-chocolate"
                />
              </div>
              <div className="flex flex-wrap items-center gap-4">
                <button
                  type="submit"
                  disabled={pending || !resetInput.trim()}
                  className="min-h-10 rounded-soft border border-red-900/60 bg-white px-4 text-xs font-semibold uppercase tracking-wide text-red-950 hover:bg-red-100/60 disabled:opacity-60"
                >
                  {pending ? "Resetting..." : "Reset MFA and sign out"}
                </button>
                <button
                  type="button"
                  onClick={() => setResetUseRecovery((prev) => !prev)}
                  className="text-xs font-semibold text-red-950 underline underline-offset-4"
                >
                  {resetUseRecovery
                    ? "Use authenticator code"
                    : "Use recovery code"}
                </button>
              </div>
            </form>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
