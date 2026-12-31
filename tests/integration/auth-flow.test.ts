import { eq, sql } from "drizzle-orm";
import NextAuth from "next-auth";
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";

import { createAuthAdapter } from "@/server/auth/adapter";
import {
  createAuthOptions,
  type AuthOptionsDeps,
} from "@/server/auth/auth-options";
import { loadSignInFlags } from "@/server/auth/session-store";
import { hashToken } from "@/server/auth/tokens";
import { actorSettingsQuery } from "@/server/db/actor";
import {
  accounts,
  adminUsers,
  customers,
  sessions,
  verificationTokens,
} from "@/server/db/schema";

import { asApp, connectAsOwner, type TestTx } from "./db";
import { resetData } from "./fixtures";

const APP_URL = "http://127.0.0.1:3000";
const VERIFY_REQUEST = `${APP_URL}/api/auth/verify-request?provider=email&type=email`;

const { db, close } = connectAsOwner();
afterAll(async () => {
  vi.unstubAllEnvs();
  await close();
});
beforeEach(async () => {
  vi.stubEnv("NEXTAUTH_URL", APP_URL);
  await resetData(db);
});

type Handler = (req: unknown, res: unknown) => Promise<unknown>;
type Reply = {
  status: number;
  headers: Record<string, string | string[]>;
  body: unknown;
};
type Jar = Map<string, string>;

/** Calls the Auth.js pages-router handler with a minimal request/response. */
async function call(
  handler: Handler,
  jar: Jar,
  request: {
    method: "GET" | "POST";
    action: string[];
    query?: Record<string, string>;
    body?: Record<string, string>;
  },
): Promise<Reply> {
  const reply: Reply = { status: 200, headers: {}, body: undefined };
  const res = {
    status(code: number) {
      reply.status = code;
      return res;
    },
    setHeader(name: string, value: string | string[]) {
      reply.headers[name.toLowerCase()] = value;
      return res;
    },
    getHeader(name: string) {
      return reply.headers[name.toLowerCase()];
    },
    end() {},
    json(value: unknown) {
      reply.body = value;
    },
    send(value: unknown) {
      reply.body = value;
    },
  };
  await handler(
    {
      method: request.method,
      query: { nextauth: request.action, ...request.query },
      body: request.body,
      cookies: Object.fromEntries(jar),
      headers: { host: "127.0.0.1:3000" },
    },
    res,
  );
  for (const line of setCookies(reply)) {
    const [pair = ""] = line.split(";");
    const index = pair.indexOf("=");
    // Browsers and Auth.js's cookie parser see decoded cookie values.
    jar.set(pair.slice(0, index), decodeURIComponent(pair.slice(index + 1)));
  }
  return reply;
}

function setCookies(reply: Reply): string[] {
  const value = reply.headers["set-cookie"] ?? [];
  return Array.isArray(value) ? value : [value];
}

type Flow = {
  handler: Handler;
  tx: TestTx;
  jar: Jar;
  sent: { identifier: string; url: string }[];
};

function withAuth<T>(
  fn: (flow: Flow) => Promise<T>,
  overrides: Partial<AuthOptionsDeps> = {},
): Promise<T> {
  return asApp(db, { kind: "system" }, async (tx) => {
    const sent: Flow["sent"] = [];
    const options = createAuthOptions({
      appUrl: APP_URL,
      secret: "verification-only-auth-not-a-real-secret",
      google: {
        clientId: "verification-only-google-id",
        clientSecret: "verification-only-google-secret",
      },
      emailFrom: "Store <no-reply@email.invalid>",
      adapter: createAuthAdapter((run) => run(tx)),
      sendSignInEmail: async (message) => {
        sent.push(message);
      },
      checkEmailSignIn: async () => "allowed",
      requestIp: async () => "203.0.113.7",
      signInFlags: (email) => loadSignInFlags(tx, email),
      activeSessionEmail: async () => null,
      ...overrides,
    });
    return fn({
      handler: NextAuth(options) as Handler,
      tx,
      jar: new Map(),
      sent,
    });
  });
}

async function requestLink(flow: Flow, email: string): Promise<string> {
  const csrf = await call(flow.handler, flow.jar, {
    method: "GET",
    action: ["csrf"],
  });
  const { csrfToken } = csrf.body as { csrfToken: string };
  const reply = await call(flow.handler, flow.jar, {
    method: "POST",
    action: ["signin", "email"],
    body: { email, csrfToken, callbackUrl: `${APP_URL}/`, json: "true" },
  });
  return (reply.body as { url: string }).url;
}

async function openLink(flow: Flow, link: string): Promise<Reply> {
  const url = new URL(link);
  return call(flow.handler, flow.jar, {
    method: "GET",
    action: ["callback", "email"],
    query: Object.fromEntries(url.searchParams),
  });
}

function sentLink(flow: Flow): string {
  const [message] = flow.sent;
  if (!message) throw new Error("no sign-in email was sent");
  return message.url;
}

describe("email-link sign-in through Auth.js", () => {
  test("a new email gets one 15-minute link, stored hashed", async () => {
    await withAuth(async (flow) => {
      expect(await requestLink(flow, "New.Person@Example.Test")).toBe(
        VERIFY_REQUEST,
      );
      expect(flow.sent).toHaveLength(1);
      expect(flow.sent[0]?.identifier).toBe("new.person@example.test");
      const link = new URL(sentLink(flow));
      expect(link.origin + link.pathname).toBe(
        `${APP_URL}/api/auth/callback/email`,
      );

      const tokens = await flow.tx.select().from(verificationTokens);
      expect(tokens).toHaveLength(1);
      const rawToken = link.searchParams.get("token") ?? "";
      expect(rawToken).not.toBe("");
      expect(tokens[0]?.token).not.toBe(rawToken);
      const [{ now } = { now: new Date(0) }] = await flow.tx
        .select({ now: sql`now()`.mapWith(sessions.createdAt) })
        .from(sql`(select 1) as one`);
      const lifetime = (tokens[0]?.expires.getTime() ?? 0) - now.getTime();
      expect(lifetime).toBeGreaterThan(14 * 60 * 1000);
      expect(lifetime).toBeLessThanOrEqual(15 * 60 * 1000 + 5000);
    });
  });

  test("opening the link signs in with a hashed session cookie, and works only once", async () => {
    await withAuth(async (flow) => {
      await requestLink(flow, "once@example.test");
      const link = sentLink(flow);
      const first = await openLink(flow, link);
      expect(first.status).toBe(302);
      expect(first.headers.location).toBe(`${APP_URL}/`);

      const cookie = setCookies(first).find((line) =>
        line.startsWith("next-auth.session-token="),
      );
      expect(cookie).toMatch(/HttpOnly/i);
      expect(cookie).toMatch(/SameSite=Lax/i);
      const token = flow.jar.get("next-auth.session-token") ?? "";
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);

      const [customer] = await flow.tx
        .select()
        .from(customers)
        .where(eq(customers.email, "once@example.test"));
      expect(customer?.emailVerified).toBeInstanceOf(Date);
      const rows = await flow.tx.select().from(sessions);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.sessionTokenHash).toBe(hashToken(token));
      expect(rows[0]?.userId).toBe(customer?.id);
      expect(await flow.tx.select().from(accounts)).toHaveLength(0);

      const second = await openLink(flow, link);
      expect(String(second.headers.location)).toContain("error=Verification");
      expect(await flow.tx.select().from(sessions)).toHaveLength(1);
    });
  });

  test("an email-link sign-in never links or adds accounts for a Google customer", async () => {
    await withAuth(async (flow) => {
      const [customer] = await flow.tx
        .insert(customers)
        .values({ email: "google.user@example.test" })
        .returning();
      if (!customer) throw new Error("customer fixture missing");
      await flow.tx.insert(accounts).values({
        userId: customer.id,
        type: "oauth",
        provider: "google",
        providerAccountId: "google-subject-9",
      });

      await requestLink(flow, "google.user@example.test");
      const reply = await openLink(flow, sentLink(flow));
      expect(reply.headers.location).toBe(`${APP_URL}/`);

      const [session] = await flow.tx.select().from(sessions);
      expect(session?.userId).toBe(customer.id);
      const linked = await flow.tx.select().from(accounts);
      expect(linked).toHaveLength(1);
      expect(linked[0]).toMatchObject({
        provider: "google",
        providerAccountId: "google-subject-9",
      });
      expect(await flow.tx.select().from(customers)).toHaveLength(1);
    });
  });

  test("a staff email gets no link but the same check-your-email response", async () => {
    await db
      .insert(adminUsers)
      .values({ email: "Staff@Example.Test", role: "staff" });
    await withAuth(async (flow) => {
      expect(await requestLink(flow, "staff@example.test")).toBe(
        VERIFY_REQUEST,
      );
      expect(flow.sent).toHaveLength(0);
      expect(await flow.tx.select().from(verificationTokens)).toHaveLength(0);
    });
  });

  test("a link cannot be used once its email becomes a staff email", async () => {
    await withAuth(async (flow) => {
      await requestLink(flow, "promoted@example.test");
      await flow.tx.execute(
        actorSettingsQuery({
          kind: "admin",
          adminUserId: "00000000-0000-4000-8000-000000000001",
        }),
      );
      await flow.tx.execute(
        sql`insert into admin_users (email, role) values ('promoted@example.test', 'staff')`,
      );
      await flow.tx.execute(actorSettingsQuery({ kind: "system" }));

      const reply = await openLink(flow, sentLink(flow));
      expect(String(reply.headers.location)).toContain("error=AccessDenied");
      expect(await flow.tx.select().from(sessions)).toHaveLength(0);
    });
  });

  test("a rate-limited request sends nothing and shows a rate-limit error", async () => {
    await withAuth(
      async (flow) => {
        expect(await requestLink(flow, "busy@example.test")).toBe(
          `${APP_URL}/api/auth/error?error=RateLimited`,
        );
        expect(flow.sent).toHaveLength(0);
        expect(await flow.tx.select().from(verificationTokens)).toHaveLength(0);
      },
      { checkEmailSignIn: async () => "limited" },
    );
  });

  test("the rate limit sees the normalized email and the request IP", async () => {
    const checkEmailSignIn = vi.fn(async () => "allowed" as const);
    await withAuth(
      async (flow) => {
        await requestLink(flow, "  Mixed.Case@Example.Test ");
      },
      { checkEmailSignIn },
    );
    expect(checkEmailSignIn).toHaveBeenCalledWith({
      email: "mixed.case@example.test",
      ip: "203.0.113.7",
    });
  });
});
