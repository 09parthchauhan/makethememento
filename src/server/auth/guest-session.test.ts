import { createHash } from "node:crypto";

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

// Next.js enforces this marker at bundle time; Vitest runs outside that bundler.
vi.mock("server-only", () => ({}));

type CookieOptions = Record<string, unknown>;

const jar = new Map<string, string>();
const set = vi.fn((name: string, value: string, options: CookieOptions) => {
  void options;
  jar.set(name, value);
});
const cookieStore = {
  get: (name: string) =>
    jar.has(name) ? { name, value: jar.get(name) ?? "" } : undefined,
  set,
};
vi.mock("next/headers", () => ({ cookies: vi.fn(async () => cookieStore) }));

const appUrl = { value: "https://store.invalid" };
vi.mock("@/lib/env", () => ({
  env: {
    get APP_URL() {
      return appUrl.value;
    },
  },
}));

const sha256 = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const validToken = "A".repeat(43);

beforeEach(() => {
  jar.clear();
  appUrl.value = "https://store.invalid";
});

afterEach(() => {
  vi.unstubAllEnvs();
});

test("blocks guest authentication calls in development mock mode", async () => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("NEXT_PHASE", "phase-development-server");
  vi.stubEnv("MOCK_MODE", "true");
  const { getGuestSession, ensureGuestSession } =
    await import("./guest-session");

  await expect(getGuestSession()).rejects.toThrow(
    "Backend services are unavailable while MOCK_MODE=true in development.",
  );
  await expect(ensureGuestSession()).rejects.toThrow(
    "Backend services are unavailable while MOCK_MODE=true in development.",
  );
  expect(set).not.toHaveBeenCalled();
});

describe("getGuestSession", () => {
  test("returns null and sets nothing when there is no guest cookie", async () => {
    const { getGuestSession } = await import("./guest-session");
    await expect(getGuestSession()).resolves.toBeNull();
    expect(set).not.toHaveBeenCalled();
  });

  test("returns only the SHA-256 hash of a valid guest cookie", async () => {
    jar.set("__Host-mm_guest", validToken);
    const { getGuestSession } = await import("./guest-session");
    await expect(getGuestSession()).resolves.toEqual({
      guestSessionHash: sha256(validToken),
    });
  });

  test.each([
    ["empty", ""],
    ["short", "A".repeat(42)],
    ["long", "A".repeat(44)],
    ["non-base64url", `${"A".repeat(42)}=`],
    ["a hash instead of a token", sha256(validToken)],
  ])("ignores a malformed cookie (%s)", async (_label, value) => {
    jar.set("__Host-mm_guest", value);
    const { getGuestSession } = await import("./guest-session");
    await expect(getGuestSession()).resolves.toBeNull();
    expect(set).not.toHaveBeenCalled();
  });

  test("reads mm_guest, not the __Host- name, for an http APP_URL", async () => {
    appUrl.value = "http://localhost:3000";
    jar.set("__Host-mm_guest", "B".repeat(43));
    jar.set("mm_guest", validToken);
    const { getGuestSession } = await import("./guest-session");
    await expect(getGuestSession()).resolves.toEqual({
      guestSessionHash: sha256(validToken),
    });
  });
});

describe("ensureGuestSession", () => {
  test("creates a 30-day HttpOnly, SameSite=Lax, secure __Host- cookie with a 256-bit token", async () => {
    const { ensureGuestSession, GUEST_SESSION_MAX_AGE_SECONDS } =
      await import("./guest-session");
    const session = await ensureGuestSession();

    expect(GUEST_SESSION_MAX_AGE_SECONDS).toBe(30 * 24 * 60 * 60);
    expect(set).toHaveBeenCalledExactlyOnceWith(
      "__Host-mm_guest",
      expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      {
        httpOnly: true,
        secure: true,
        sameSite: "lax",
        path: "/",
        maxAge: GUEST_SESSION_MAX_AGE_SECONDS,
      },
    );
    const token = jar.get("__Host-mm_guest") ?? "";
    expect(session).toEqual({ guestSessionHash: sha256(token) });
  });

  test("uses a non-secure mm_guest cookie for an http APP_URL", async () => {
    appUrl.value = "http://localhost:3000";
    const { ensureGuestSession } = await import("./guest-session");
    await ensureGuestSession();
    expect(set).toHaveBeenCalledExactlyOnceWith(
      "mm_guest",
      expect.any(String),
      expect.objectContaining({ secure: false, httpOnly: true }),
    );
  });

  test("keeps an existing valid guest cookie", async () => {
    jar.set("__Host-mm_guest", validToken);
    const { ensureGuestSession } = await import("./guest-session");
    await expect(ensureGuestSession()).resolves.toEqual({
      guestSessionHash: sha256(validToken),
    });
    expect(set).not.toHaveBeenCalled();
  });

  test("replaces a malformed guest cookie with a new token", async () => {
    jar.set("__Host-mm_guest", "not-a-token");
    const { ensureGuestSession } = await import("./guest-session");
    const session = await ensureGuestSession();
    const token = jar.get("__Host-mm_guest") ?? "";
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(session).toEqual({ guestSessionHash: sha256(token) });
  });

  test("gives each new guest a different token", async () => {
    const { ensureGuestSession } = await import("./guest-session");
    const first = await ensureGuestSession();
    jar.clear();
    const second = await ensureGuestSession();
    expect(first.guestSessionHash).not.toBe(second.guestSessionHash);
  });
});
