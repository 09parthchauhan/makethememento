import "server-only";

import { headers } from "next/headers";
import { Resend } from "resend";

import { env } from "@/lib/env";
import { withDbActor, type DbTransaction } from "@/server/db/client";

import { createAuthAdapter } from "./adapter";
import { createAuthOptions } from "./auth-options";
import { createSignInEmailSender } from "./email";
import {
  clientIp,
  createEmailSignInLimiter,
  createUpstashLimiters,
} from "./rate-limit";
import { loadSignInFlags } from "./session-store";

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
});
