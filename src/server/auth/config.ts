import "server-only";

import { cookies, headers } from "next/headers";
import { Resend } from "resend";

import { env } from "@/lib/env";
import { assertBackendServicesAvailable } from "@/lib/mock-mode";
import { withDbActor, type DbTransaction } from "@/server/db/client";

import { createAuthAdapter } from "./adapter";
import { createAuthOptions, sessionCookieName } from "./auth-options";
import { createSignInEmailSender } from "./email";
import {
  clientIp,
  createEmailSignInLimiter,
  createUpstashLimiters,
} from "./rate-limit";
import { readSessionToken } from "./session-cookie";
import { createActiveSessionEmail } from "./session-email";
import { loadSessionContext, loadSignInFlags } from "./session-store";

// Without NEXTAUTH_URL, Auth.js v4 builds callback and email-link URLs from
// the request's Host header. Pinning it to APP_URL keeps links on our origin.
process.env.NEXTAUTH_URL = env.APP_URL;

function runAsSystem<T>(fn: (tx: DbTransaction) => Promise<T>): Promise<T> {
  return withDbActor({ kind: "system" }, fn);
}

// Service clients are built on first use, so loading this module (during
// builds or for pages that never sign in) opens no connection.
let sendEmail: ReturnType<typeof createSignInEmailSender> | undefined;
let checkEmail: ReturnType<typeof createEmailSignInLimiter> | undefined;

export const authOptions = createAuthOptions({
  appUrl: env.APP_URL,
  secret: env.AUTH_SECRET,
  google: {
    clientId: env.AUTH_GOOGLE_ID,
    clientSecret: env.AUTH_GOOGLE_SECRET,
  },
  emailFrom: env.EMAIL_FROM,
  adapter: createAuthAdapter(runAsSystem),
  sendSignInEmail(params) {
    assertBackendServicesAvailable(process.env);
    sendEmail ??= createSignInEmailSender({
      emails: new Resend(env.EMAIL_API_KEY).emails,
      from: env.EMAIL_FROM,
    });
    return sendEmail(params);
  },
  checkEmailSignIn(input) {
    checkEmail ??= createEmailSignInLimiter({
      ...createUpstashLimiters({
        url: env.UPSTASH_REDIS_REST_URL,
        token: env.UPSTASH_REDIS_REST_TOKEN,
      }),
      secret: env.AUTH_SECRET,
    });
    return checkEmail(input);
  },
  requestIp: async () => clientIp(await headers()),
  signInFlags: (email) => runAsSystem((tx) => loadSignInFlags(tx, email)),
  // Reads the cookie and the database directly; never getServerSession, which
  // would re-enter these options.
  activeSessionEmail: createActiveSessionEmail({
    // Resolved exactly as Auth.js does, chunks included, so the token checked
    // here is the one the framework would link to.
    readCookie: async () =>
      readSessionToken(
        (await cookies()).getAll(),
        sessionCookieName(env.APP_URL),
      ),
    load: (tokenHash) => runAsSystem((tx) => loadSessionContext(tx, tokenHash)),
  }),
});
