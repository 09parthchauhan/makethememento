import { describe, expect, test, vi } from "vitest";

import {
  createActiveSessionEmail,
  type ActiveSessionLookup,
} from "./session-email";
import { generateToken, hashToken } from "./tokens";

const NOW = new Date("2030-01-01T00:00:00.000Z");
const FUTURE = new Date("2030-01-02T00:00:00.000Z");

function lookup(
  overrides: { expires?: Date; email?: string } = {},
): ActiveSessionLookup {
  return {
    customer: { email: overrides.email ?? "Someone@Example.Test" },
    session: { expires: overrides.expires ?? FUTURE },
    now: NOW,
  };
}

function resolver(
  cookie: string | undefined,
  load: (hash: string) => Promise<ActiveSessionLookup | null>,
) {
  const spy = vi.fn(load);
  return {
    spy,
    activeSessionEmail: createActiveSessionEmail({
      readCookie: async () => cookie,
      load: spy,
    }),
  };
}

describe("active session email", () => {
  test("is null without a session cookie and never queries the database", async () => {
    const { activeSessionEmail, spy } = resolver(undefined, async () =>
      lookup(),
    );
    await expect(activeSessionEmail()).resolves.toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  test.each([[""], ["not-a-generated-token"], ["a".repeat(44)]])(
    "treats the malformed cookie %j as no session without querying",
    async (cookie) => {
      const { activeSessionEmail, spy } = resolver(cookie, async () =>
        lookup(),
      );
      await expect(activeSessionEmail()).resolves.toBeNull();
      expect(spy).not.toHaveBeenCalled();
    },
  );

  test("treats an unknown session as no session, looking it up by token hash", async () => {
    const token = generateToken();
    const { activeSessionEmail, spy } = resolver(token, async () => null);
    await expect(activeSessionEmail()).resolves.toBeNull();
    expect(spy).toHaveBeenCalledExactlyOnceWith(hashToken(token));
  });

  test("treats an expired session as no session, judged by database time", async () => {
    const { activeSessionEmail } = resolver(generateToken(), async () =>
      lookup({ expires: new Date("2029-12-31T23:59:59.000Z") }),
    );
    await expect(activeSessionEmail()).resolves.toBeNull();
  });

  test("treats a session expiring exactly now as no session", async () => {
    const { activeSessionEmail } = resolver(generateToken(), async () =>
      lookup({ expires: NOW }),
    );
    await expect(activeSessionEmail()).resolves.toBeNull();
  });

  test("returns the signed-in customer's email, lowercased, for a live session", async () => {
    const { activeSessionEmail } = resolver(generateToken(), async () =>
      lookup(),
    );
    await expect(activeSessionEmail()).resolves.toBe("someone@example.test");
  });

  test("propagates a lookup failure so callers can fail closed", async () => {
    const { activeSessionEmail } = resolver(generateToken(), async () => {
      throw new Error("database unavailable");
    });
    await expect(activeSessionEmail()).rejects.toThrow("database unavailable");
  });
});
