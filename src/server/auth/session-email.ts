import { isSessionLive, type SessionContext } from "./session-store";
import { hashToken, isGeneratedToken } from "./tokens";

/** The part of a looked-up session this check needs. */
export type ActiveSessionLookup = {
  customer: Pick<SessionContext["customer"], "email">;
  session: Pick<SessionContext["session"], "expires">;
  now: Date;
};

export type ActiveSessionEmailDeps = {
  /** The raw Auth.js session cookie of the current request, if any. */
  readCookie: () => Promise<string | undefined>;
  /** Looks a session up by token hash, as the system actor. */
  load: (tokenHash: string) => Promise<ActiveSessionLookup | null>;
};

/**
 * Resolves the customer behind the Auth.js session cookie, the same way the
 * request guards do: a hashed-token lookup judged by database time. A missing,
 * malformed, unknown or expired cookie is no session, so a stale cookie never
 * blocks a normal sign-in. Resolves to the customer's lowercase email.
 *
 * This reads the cookie and the database directly. It must never call
 * getServerSession, which would re-enter the auth options.
 */
export function createActiveSessionEmail(
  deps: ActiveSessionEmailDeps,
): () => Promise<string | null> {
  return async () => {
    const token = await deps.readCookie();
    if (token === undefined || !isGeneratedToken(token)) return null;
    const context = await deps.load(hashToken(token));
    if (!context || !isSessionLive(context)) return null;
    return context.customer.email.toLowerCase();
  };
}
