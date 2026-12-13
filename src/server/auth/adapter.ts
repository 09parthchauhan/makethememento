import { and, eq, sql } from "drizzle-orm";
import type {
  Adapter,
  AdapterAccount,
  AdapterSession,
  AdapterUser,
  VerificationToken,
} from "next-auth/adapters";
import { z } from "zod";

import { assertBackendServicesAvailable } from "@/lib/mock-mode";
import type { DbTransaction } from "@/server/db/client";
import {
  accounts,
  customers,
  sessions,
  verificationTokens,
} from "@/server/db/schema";

import { AuthDataError } from "./errors";
import {
  cappedSessionExpiry,
  isSessionLive,
  loadSessionContext,
} from "./session-store";
import { hashToken, isGeneratedToken } from "./tokens";

/** Runs `fn` in a transaction as the system actor. */
export type SystemRunner = <T>(
  fn: (tx: DbTransaction) => Promise<T>,
) => Promise<T>;

const uuid = z.uuid();

const customerColumns = {
  id: customers.id,
  email: customers.email,
  name: customers.name,
  emailVerified: customers.emailVerified,
};

type CustomerRow = {
  id: string;
  email: string;
  name: string | null;
  emailVerified: Date | null;
};

function toAdapterUser(row: CustomerRow): AdapterUser {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    emailVerified: row.emailVerified,
  };
}

function only<T>(rows: T[]): T {
  const [row] = rows;
  if (!row) throw new AuthDataError("write_failed");
  return row;
}

/**
 * Auth.js v4 adapter over the customers (user), accounts, sessions and
 * verification_tokens tables. Session tokens are stored only as SHA-256
 * hashes, OAuth tokens are never stored, and staff or admin sessions end at
 * most 12 hours after sign-in.
 */
export function createAuthAdapter(run: SystemRunner) {
  const guardedRun: SystemRunner = (fn) => {
    assertBackendServicesAvailable(process.env);
    return run(fn);
  };
  return {
    createUser(user: Omit<AdapterUser, "id">): Promise<AdapterUser> {
      return guardedRun(async (tx) =>
        toAdapterUser(
          only(
            await tx
              .insert(customers)
              .values({
                email: user.email.toLowerCase(),
                name: user.name ?? null,
                emailVerified: user.emailVerified,
              })
              .returning(customerColumns),
          ),
        ),
      );
    },

    getUser(id: string): Promise<AdapterUser | null> {
      assertBackendServicesAvailable(process.env);
      if (!uuid.safeParse(id).success) return Promise.resolve(null);
      return guardedRun(async (tx) => {
        const [row] = await tx
          .select(customerColumns)
          .from(customers)
          .where(eq(customers.id, id));
        return row ? toAdapterUser(row) : null;
      });
    },

    getUserByEmail(email: string): Promise<AdapterUser | null> {
      return guardedRun(async (tx) => {
        const [row] = await tx
          .select(customerColumns)
          .from(customers)
          .where(sql`lower(${customers.email}) = lower(${email})`);
        return row ? toAdapterUser(row) : null;
      });
    },

    getUserByAccount({
      provider,
      providerAccountId,
    }: Pick<
      AdapterAccount,
      "provider" | "providerAccountId"
    >): Promise<AdapterUser | null> {
      return guardedRun(async (tx) => {
        const [row] = await tx
          .select(customerColumns)
          .from(accounts)
          .innerJoin(customers, eq(customers.id, accounts.userId))
          .where(
            and(
              eq(accounts.provider, provider),
              eq(accounts.providerAccountId, providerAccountId),
            ),
          );
        return row ? toAdapterUser(row) : null;
      });
    },

    /** Only emailVerified can change; the email address never does. */
    updateUser(
      user: Partial<AdapterUser> & Pick<AdapterUser, "id">,
    ): Promise<AdapterUser> {
      return guardedRun(async (tx) => {
        const rows =
          user.emailVerified === undefined
            ? await tx
                .select(customerColumns)
                .from(customers)
                .where(eq(customers.id, user.id))
            : await tx
                .update(customers)
                .set({ emailVerified: user.emailVerified })
                .where(eq(customers.id, user.id))
                .returning(customerColumns);
        const [row] = rows;
        if (!row) throw new AuthDataError("customer_not_found");
        return toAdapterUser(row);
      });
    },

    /** Stores the provider identity only. Google tokens are not needed. */
    async linkAccount(account: AdapterAccount): Promise<void> {
      await guardedRun((tx) =>
        tx.insert(accounts).values({
          userId: account.userId,
          type: account.type,
          provider: account.provider,
          providerAccountId: account.providerAccountId,
        }),
      );
    },

    createSession(session: {
      sessionToken: string;
      userId: string;
      expires: Date;
    }): Promise<AdapterSession> {
      return guardedRun(async (tx) => {
        const row = only(
          await tx
            .insert(sessions)
            .values({
              sessionTokenHash: hashToken(session.sessionToken),
              userId: session.userId,
              expires: cappedSessionExpiry(
                session.userId,
                session.expires,
                sql`now()`,
              ),
            })
            .returning({ userId: sessions.userId, expires: sessions.expires }),
        );
        return {
          sessionToken: session.sessionToken,
          userId: row.userId,
          expires: row.expires,
        };
      });
    },

    /**
     * Auth.js's OAuth callback links a Google account to whoever this returns
     * without checking expiry itself, so malformed, unknown, expired and
     * deleted-customer sessions must all come back as no session.
     */
    getSessionAndUser(
      sessionToken: string,
    ): Promise<{ session: AdapterSession; user: AdapterUser } | null> {
      assertBackendServicesAvailable(process.env);
      if (!isGeneratedToken(sessionToken)) return Promise.resolve(null);
      return guardedRun(async (tx) => {
        const context = await loadSessionContext(tx, hashToken(sessionToken));
        if (!context || !isSessionLive(context)) return null;
        return {
          session: {
            sessionToken,
            userId: context.customer.id,
            expires: context.session.expires,
          },
          user: toAdapterUser(context.customer),
        };
      });
    },

    updateSession(
      session: Partial<AdapterSession> & Pick<AdapterSession, "sessionToken">,
    ): Promise<AdapterSession | null> {
      assertBackendServicesAvailable(process.env);
      const { expires } = session;
      if (!expires) return Promise.resolve(null);
      return guardedRun(async (tx) => {
        const [row] = await tx
          .update(sessions)
          .set({
            expires: cappedSessionExpiry(
              sessions.userId,
              expires,
              sessions.createdAt,
            ),
          })
          .where(eq(sessions.sessionTokenHash, hashToken(session.sessionToken)))
          .returning({ userId: sessions.userId, expires: sessions.expires });
        return row
          ? {
              sessionToken: session.sessionToken,
              userId: row.userId,
              expires: row.expires,
            }
          : null;
      });
    },

    async deleteSession(sessionToken: string): Promise<void> {
      await guardedRun((tx) =>
        tx
          .delete(sessions)
          .where(eq(sessions.sessionTokenHash, hashToken(sessionToken))),
      );
    },

    /** Auth.js hashes email-link tokens before they reach the adapter. */
    async createVerificationToken(
      token: VerificationToken,
    ): Promise<VerificationToken> {
      await guardedRun((tx) =>
        tx.insert(verificationTokens).values({
          identifier: token.identifier,
          token: token.token,
          expires: token.expires,
        }),
      );
      return token;
    },

    /** Deletes and returns the token in one statement, so it works once. */
    useVerificationToken({
      identifier,
      token,
    }: {
      identifier: string;
      token: string;
    }): Promise<VerificationToken | null> {
      return guardedRun(async (tx) => {
        const [row] = await tx
          .delete(verificationTokens)
          .where(
            and(
              eq(verificationTokens.identifier, identifier),
              eq(verificationTokens.token, token),
            ),
          )
          .returning({
            identifier: verificationTokens.identifier,
            token: verificationTokens.token,
            expires: verificationTokens.expires,
          });
        return row ?? null;
      });
    },
  } satisfies Adapter;
}

export type AuthAdapter = ReturnType<typeof createAuthAdapter>;
