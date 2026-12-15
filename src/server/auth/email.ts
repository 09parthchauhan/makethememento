import { assertBackendServicesAvailable } from "@/lib/mock-mode";

/** Email sign-in links work once and expire after this many seconds. */
export const EMAIL_LINK_MAX_AGE_SECONDS = 15 * 60;

export type SignInEmailMessage = {
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
};

/** The part of the Resend client this module uses (`resend.emails`). */
export type EmailClient = {
  send(message: SignInEmailMessage): Promise<{ error: unknown }>;
};

/**
 * The sign-in email could not be sent. Provider errors are dropped on
 * purpose: they can repeat the recipient address.
 */
export class SignInEmailError extends Error {
  constructor() {
    super("The sign-in email could not be sent.");
    this.name = "SignInEmailError";
  }
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const minutes = EMAIL_LINK_MAX_AGE_SECONDS / 60;

/** Builds Auth.js's `sendVerificationRequest` on top of Resend. */
export function createSignInEmailSender({
  emails,
  from,
}: {
  emails: EmailClient;
  from: string;
}) {
  return async function sendSignInEmail({
    identifier,
    url,
  }: {
    identifier: string;
    url: string;
  }): Promise<void> {
    assertBackendServicesAvailable(process.env);
    // A line break in the recipient could add mail headers (for example Bcc)
    // downstream, so refuse it before anything reaches the provider.
    if (/[\r\n]/.test(identifier)) throw new SignInEmailError();
    const link = escapeHtml(url);
    let failed: boolean;
    try {
      const result = await emails.send({
        from,
        to: identifier,
        subject: "Your sign-in link",
        text: `Use this link to sign in. It works once and expires in ${minutes} minutes.\n\n${url}\n\nIf you did not ask to sign in, you can ignore this email.\n`,
        html: `<p>Use this link to sign in. It works once and expires in ${minutes} minutes.</p><p><a href="${link}">Sign in</a></p><p>If you did not ask to sign in, you can ignore this email.</p>`,
      });
      failed = result.error !== null && result.error !== undefined;
    } catch {
      failed = true;
    }
    if (failed) throw new SignInEmailError();
  };
}
