import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";

const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);

const dbActorSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("public") }),
  z.strictObject({
    kind: z.literal("customer"),
    customerId: z.uuid(),
    guestSessionHash: sha256Hex.optional(),
    guestOrderTokenHash: sha256Hex.optional(),
  }),
  z.strictObject({
    kind: z.literal("guest"),
    guestSessionHash: sha256Hex,
    guestOrderTokenHash: sha256Hex.optional(),
  }),
  z.strictObject({ kind: z.literal("staff"), adminUserId: z.uuid() }),
  z.strictObject({ kind: z.literal("admin"), adminUserId: z.uuid() }),
  z.strictObject({ kind: z.literal("system") }),
]);

/**
 * Who a database transaction acts for. Row-level security policies read these
 * values, so callers must build them only from verified identity: a session,
 * a hashed guest cookie or link token, or a checked admin role.
 */
export type DbActor = z.infer<typeof dbActorSchema>;

export type DbActorSettings = Readonly<{
  "app.actor": DbActor["kind"];
  "app.customer_id": string;
  "app.guest_session_id": string;
  "app.guest_token_hash": string;
  "app.admin_user_id": string;
}>;

/** Thrown for a malformed actor. The message never repeats the input. */
export class InvalidDbActorError extends Error {
  constructor() {
    super("Invalid database actor.");
    this.name = "InvalidDbActorError";
  }
}

export function actorSettings(actor: DbActor): DbActorSettings {
  const parsed = dbActorSchema.safeParse(actor);
  if (!parsed.success) {
    throw new InvalidDbActorError();
  }
  const value = parsed.data;
  return {
    "app.actor": value.kind,
    "app.customer_id": value.kind === "customer" ? value.customerId : "",
    "app.guest_session_id":
      value.kind === "customer" || value.kind === "guest"
        ? (value.guestSessionHash ?? "")
        : "",
    "app.guest_token_hash":
      value.kind === "customer" || value.kind === "guest"
        ? (value.guestOrderTokenHash ?? "")
        : "",
    "app.admin_user_id":
      value.kind === "staff" || value.kind === "admin" ? value.adminUserId : "",
  };
}

/**
 * Sets every actor setting with `is_local = true`, so values end with the
 * transaction and never leak to the next user of a pooled connection.
 */
export function actorSettingsQuery(actor: DbActor): SQL {
  const assignments = Object.entries(actorSettings(actor)).map(
    ([name, value]) => sql`set_config(${name}, ${value}, true)`,
  );
  return sql`select ${sql.join(assignments, sql`, `)}`;
}

type ActorTransaction = { execute(query: SQL): PromiseLike<unknown> };

type ActorDatabase<Tx extends ActorTransaction> = {
  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
};

/**
 * Runs `fn` in a transaction whose row-level security context is `actor`.
 * All application queries must go through this helper.
 */
export async function withActor<Tx extends ActorTransaction, T>(
  db: ActorDatabase<Tx>,
  actor: DbActor,
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  const settings = actorSettingsQuery(actor);
  return db.transaction(async (tx) => {
    await tx.execute(settings);
    return fn(tx);
  });
}
