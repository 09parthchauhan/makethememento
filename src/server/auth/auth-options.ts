import type { AuthOptions } from "next-auth";
import type { Adapter } from "next-auth/adapters";
import type { EmailConfig } from "next-auth/providers/email";
import GoogleProvider from "next-auth/providers/google";

import { assertBackendServicesAvailable } from "@/lib/mock-mode";

import { EMAIL_LINK_MAX_AGE_SECONDS } from "./email";
import type { EmailSignInLimitResult } from "./rate-limit";
import { suppressedEmailDelay } from "./suppressed-delay";
import { generateToken } from "./tokens";

/** Customer sessions; staff and admin sessions are cut to 12 hours. */
export const CUSTOMER_SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

export type SignInFlags = {
  /** The email belongs to an admin_users row, enabled or not. */
  adminEmail: boolean;
  /** A customer with this email has been deleted. */
  deletedCustomer: boolean;
};

export type AuthOptionsDeps = {
  appUrl: string;
  secret: string;
  google: { clientId: string; clientSecret: string };
  emailFrom: string;
  adapter: Adapter;
  sendSignInEmail: (params: {
    identifier: string;
    url: string;
  }) => Promise<void>;
  checkEmailSignIn: (input: {
    email: string;
    ip: string | null;
  }) => Promise<EmailSignInLimitResult>;
  requestIp: () => Promise<string | null>;
  signInFlags: (email: string) => Promise<SignInFlags>;
  /**
   * Email of the customer behind the request's Auth.js session cookie, or
   * null when there is no live session (absent, malformed, unknown or expired
   * cookie). Throws only when the lookup itself fails.
   */
  activeSessionEmail: () => Promise<string | null>;
};

function isSecure(appUrl: string): boolean {
  return new URL(appUrl).protocol === "https:";
}

/** The Auth.js session cookie name; guards read the same cookie. */
export function sessionCookieName(appUrl: string): string {
  return isSecure(appUrl)
    ? "__Secure-next-auth.session-token"
    : "next-auth.session-token";
}

function logLine(event: string, code: unknown): string {
  return JSON.stringify({ event, code: String(code) });
}

/**
 * Auth.js v4 options: Google and email-link sign-in, database sessions with
 * hashed tokens, and sign-in rules for staff, admins and deleted customers.
 * All collaborators are injected so the rules can be tested without
 * Next.js, a database or network access.
 */
export function createAuthOptions(deps: AuthOptionsDeps): AuthOptions {
  const secure = isSecure(deps.appUrl);
  const authUrl = (path: string) =>
    new URL(`/api/auth/${path}`, deps.appUrl).toString();
  // Matches the page Auth.js shows after sending a link, so the response
  // never reveals whether an email belongs to staff or a deleted customer.
  const verifyRequestUrl = authUrl("verify-request?provider=email&type=email");

  const email: EmailConfig = {
    id: "email",
    type: "email",
    name: "Email",
    // Unused: sendVerificationRequest sends through Resend, not SMTP, so the
    // nodemailer-based provider from next-auth is not loaded at all.
    server: "",
    from: deps.emailFrom,
    maxAge: EMAIL_LINK_MAX_AGE_SECONDS,
    sendVerificationRequest: ({ identifier, url }) =>
      deps.sendSignInEmail({ identifier, url }),
    options: {},
  };

  return {
    adapter: deps.adapter,
    secret: deps.secret,
    providers: [
      GoogleProvider({
        clientId: deps.google.clientId,
        clientSecret: deps.google.clientSecret,
        // Safe only because sign-in also requires Google's email_verified
        // flag and a Google email equal to the customer's email.
        allowDangerousEmailAccountLinking: true,
      }),
      email,
    ],
    session: {
      strategy: "database",
      maxAge: CUSTOMER_SESSION_MAX_AGE_SECONDS,
      updateAge: 24 * 60 * 60,
      generateSessionToken: generateToken,
    },
    useSecureCookies: secure,
    cookies: {
      sessionToken: {
        name: sessionCookieName(deps.appUrl),
        options: { httpOnly: true, sameSite: "lax", path: "/", secure },
      },
    },
    debug: false,
    logger: {
      error: (code) => console.error(logLine("auth_error", code)),
      warn: (code) => console.warn(logLine("auth_warning", code)),
      debug: () => {},
    },
    callbacks: {
      async signIn({ user, account, profile, email: emailParams }) {
        assertBackendServicesAvailable(process.env);
        try {
          if (account?.provider === "google") {
            const verified =
              profile !== undefined &&
              "email_verified" in profile &&
              profile.email_verified === true;
            const googleEmail = profile?.email?.toLowerCase();
            if (!verified || !googleEmail) return false;
            // For an already linked Google account `user` is its customer.
            // Otherwise it is only the normalized Google profile, so it says
            // nothing about who is signed in.
            if (user.email?.toLowerCase() !== googleEmail) return false;
            // Auth.js links an unlinked Google account to the customer behind
            // the session cookie, whatever the Google email is. Refuse unless
            // that customer has the verified Google email. No live session
            // means a normal sign-in.
            const sessionEmail = await deps.activeSessionEmail();
            if (
              sessionEmail !== null &&
              sessionEmail.toLowerCase() !== googleEmail
            ) {
              return false;
            }
            const flags = await deps.signInFlags(googleEmail);
            return !flags.deletedCustomer;
          }

          if (account?.provider === "email") {
            const address = user.email;
            if (!address) return false;
            if (emailParams?.verificationRequest) {
              const limit = await deps.checkEmailSignIn({
                email: address,
                ip: await deps.requestIp(),
              });
              if (limit === "limited")
                return authUrl("error?error=RateLimited");
              if (limit === "unavailable") {
                return authUrl("error?error=EmailSignin");
              }
              const flags = await deps.signInFlags(address);
              if (flags.adminEmail || flags.deletedCustomer) {
                // No email is sent, so answer no faster than a real send
                // would (bounded jitter, not a constant-time guarantee).
                await suppressedEmailDelay();
                return verifyRequestUrl;
              }
              return true;
            }
            const flags = await deps.signInFlags(address);
            return !flags.adminEmail && !flags.deletedCustomer;
          }

          return false;
        } catch {
          console.error(logLine("auth_error", "SIGN_IN_CHECK_FAILED"));
          return false;
        }
      },
    },
  };
}
