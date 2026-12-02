import type { Adapter, AdapterUser } from "next-auth/adapters";
import { beforeEach, describe, expect, test, vi } from "vitest";

// Auth.js's own OAuth callback logic, run against our real adapter. The module
// is not a public export, so it is loaded by path; the version is pinned.
import callbackHandler from "../../../node_modules/next-auth/core/lib/callback-handler";

import type { DbTransaction } from "@/server/db/client";

import { createAuthAdapter, type SystemRunner } from "./adapter";
import type * as SessionStore from "./session-store";
import { loadSessionContext, type SessionContext } from "./session-store";
import { generateToken, hashToken } from "./tokens";

vi.mock("./session-store", async (importOriginal) => ({
  ...(await importOriginal<typeof SessionStore>()),
  loadSessionContext: vi.fn(),
}));

const NOW = new Date("2030-01-01T00:00:00.000Z");
const FUTURE = new Date("2030-01-02T00:00:00.000Z");
const SESSION_CUSTOMER_ID = "00000000-0000-4000-8000-0000000000aa";

function context(expires: Date): SessionContext {
  return {
    customer: {
      id: SESSION_CUSTOMER_ID,
      email: "session.owner@example.test",
      name: null,
      emailVerified: null,
    },
    session: { expires, createdAt: NOW, twoFactorVerifiedAt: null },
    admin: null,
    now: NOW,
  };
}

let transactions = 0;
const run: SystemRunner = (fn) => {
  transactions += 1;
  return fn({} as DbTransaction);
};
const adapter = () => createAuthAdapter(run);

beforeEach(() => {
  transactions = 0;
});

describe("adapter getSessionAndUser: only live sessions exist", () => {
  test("returns the session and customer while it is live", async () => {
    const token = generateToken();
    vi.mocked(loadSessionContext).mockResolvedValueOnce(context(FUTURE));
    const found = await adapter().getSessionAndUser(token);
    expect(found?.user.id).toBe(SESSION_CUSTOMER_ID);
    expect(found?.session).toMatchObject({
      sessionToken: token,
      userId: SESSION_CUSTOMER_ID,
    });
    expect(loadSessionContext).toHaveBeenCalledExactlyOnceWith(
      {},
      hashToken(token),
    );
  });

  test("returns null for an expired session, judged by database time", async () => {
    vi.mocked(loadSessionContext).mockResolvedValueOnce(
      context(new Date("2029-12-31T23:59:59.000Z")),
    );
    await expect(
      adapter().getSessionAndUser(generateToken()),
    ).resolves.toBeNull();
  });

  test("returns null for a session expiring exactly now", async () => {
    vi.mocked(loadSessionContext).mockResolvedValueOnce(context(NOW));
    await expect(
      adapter().getSessionAndUser(generateToken()),
    ).resolves.toBeNull();
  });

  test("returns null for an unknown session", async () => {
    vi.mocked(loadSessionContext).mockResolvedValueOnce(null);
    await expect(
      adapter().getSessionAndUser(generateToken()),
    ).resolves.toBeNull();
  });

  test.each([[""], ["not-a-generated-token"], ["a".repeat(44)]])(
    "returns null for the malformed cookie %j without a database query",
    async (cookie) => {
      await expect(adapter().getSessionAndUser(cookie)).resolves.toBeNull();
      expect(transactions).toBe(0);
      expect(loadSessionContext).not.toHaveBeenCalled();
    },
  );
});

describe("Auth.js Google callback: which customer a Google account is linked to", () => {
  const GOOGLE_SUBJECT = "google-subject-1";
  const NEW_CUSTOMER_ID = "00000000-0000-4000-8000-0000000000bb";
  const profile = {
    id: GOOGLE_SUBJECT,
    email: "google.person@example.test",
    name: null,
  };
  const account = {
    type: "oauth" as const,
    provider: "google",
    providerAccountId: GOOGLE_SUBJECT,
  };

  /** Our session lookup, with every write recorded and no Google link yet. */
  function frameworkAdapter() {
    const real = adapter();
    const created: AdapterUser = {
      id: NEW_CUSTOMER_ID,
      email: profile.email,
      emailVerified: null,
    };
    const writes = {
      linkAccount: vi.fn(async () => {}),
      createUser: vi.fn(async () => created),
      createSession: vi.fn(async () => ({
        sessionToken: generateToken(),
        userId: NEW_CUSTOMER_ID,
        expires: FUTURE,
      })),
    };
    const wrapped: Adapter = {
      ...real,
      getUserByAccount: async () => null,
      getUserByEmail: async () => null,
      ...writes,
    };
    return { wrapped, writes };
  }

  function callback(wrapped: Adapter, sessionToken: string | undefined) {
    return callbackHandler({
      sessionToken,
      profile,
      account,
      options: {
        adapter: wrapped,
        events: {},
        jwt: {},
        provider: { allowDangerousEmailAccountLinking: true },
        session: {
          strategy: "database",
          maxAge: 30 * 24 * 60 * 60,
          generateSessionToken: generateToken,
        },
      },
    } as unknown as Parameters<typeof callbackHandler>[0]);
  }

  test("links to the customer behind a live session cookie", async () => {
    const { wrapped, writes } = frameworkAdapter();
    vi.mocked(loadSessionContext).mockResolvedValueOnce(context(FUTURE));
    await callback(wrapped, generateToken());
    expect(writes.linkAccount).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        provider: "google",
        providerAccountId: GOOGLE_SUBJECT,
        userId: SESSION_CUSTOMER_ID,
      }),
    );
  });

  test.each([
    ["an expired", () => context(new Date("2029-12-31T23:59:59.000Z"))],
    ["an unknown", () => null],
  ])(
    "never links to the customer of %s session cookie",
    async (_label, loaded) => {
      const { wrapped, writes } = frameworkAdapter();
      vi.mocked(loadSessionContext).mockResolvedValueOnce(loaded());
      await callback(wrapped, generateToken());
      expect(writes.linkAccount).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ userId: NEW_CUSTOMER_ID }),
      );
      expect(JSON.stringify(writes.linkAccount.mock.calls)).not.toContain(
        SESSION_CUSTOMER_ID,
      );
    },
  );

  test("treats a malformed session cookie as no session", async () => {
    const { wrapped, writes } = frameworkAdapter();
    await callback(wrapped, "not-a-generated-token");
    expect(loadSessionContext).not.toHaveBeenCalled();
    expect(writes.linkAccount).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ userId: NEW_CUSTOMER_ID }),
    );
  });

  test("with no cookie at all, signs the Google customer in as before", async () => {
    const { wrapped, writes } = frameworkAdapter();
    await callback(wrapped, undefined);
    expect(loadSessionContext).not.toHaveBeenCalled();
    expect(writes.createUser).toHaveBeenCalledTimes(1);
    expect(writes.linkAccount).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ userId: NEW_CUSTOMER_ID }),
    );
  });
});
