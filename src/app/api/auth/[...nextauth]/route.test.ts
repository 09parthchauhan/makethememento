import { expect, test, vi } from "vitest";

const handler = vi.fn();
const NextAuth = vi.fn((options: unknown) => {
  void options;
  return handler;
});
vi.mock("next-auth", () => ({ default: NextAuth }));
const authOptions = { marker: "auth-options" };
vi.mock("@/server/auth/config", () => ({ authOptions }));

test("serves GET and POST with one Auth.js handler built from the shared options", async () => {
  const route = await import("./route");
  expect(NextAuth).toHaveBeenCalledExactlyOnceWith(authOptions);
  expect(route.GET).toBe(handler);
  expect(route.POST).toBe(handler);
});
