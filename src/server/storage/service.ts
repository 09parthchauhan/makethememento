import "server-only";

import { createClient } from "@supabase/supabase-js";
import { eq } from "drizzle-orm";

import { env } from "@/lib/env";
import { assertBackendServicesAvailable } from "@/lib/mock-mode";
import type { DbActor } from "@/server/db/actor";
import { withDbActor } from "@/server/db/client";
import { designs } from "@/server/db/schema";
import {
  productImageSchema,
  signedDesignLinkSchema,
} from "@/server/validators/storage";

import { designFileKey, type DesignFileKind } from "./buckets";

const messages = {
  invalid_input: "Invalid storage request.",
  forbidden: "You do not have access to this file.",
  design_unavailable: "Design is unavailable.",
  file_unavailable: "Design file is unavailable.",
  data_failure: "Design could not be loaded.",
  provider_failure: "Storage operation failed.",
} as const;

/** Fixed public messages only. Never retain provider errors, causes or inputs. */
export class StorageError extends Error {
  readonly code: keyof typeof messages;

  constructor(code: keyof typeof messages) {
    super(messages[code]);
    this.name = "StorageError";
    this.code = code;
  }
}

/** Narrow structural boundary, satisfied by Supabase and offline test clients. */
export interface StorageClient {
  storage: {
    from(bucket: string): {
      createSignedUrl(
        key: string,
        expiresIn: number,
      ): PromiseLike<{
        data: { signedUrl: string } | null;
        error: unknown;
      }>;
      getPublicUrl(key: string): { data: { publicUrl: string } };
    };
  };
}

const fileLocation = {
  original: { bucket: "customer-originals", column: "originalFileKey" },
  preview: { bucket: "customer-previews", column: "previewFileKey" },
  print: { bucket: "print-files", column: "printFileKey" },
} as const satisfies Record<DesignFileKind, { bucket: string; column: string }>;

export function createStorageService(injectedClient?: StorageClient) {
  assertBackendServicesAvailable(process.env);
  let client = injectedClient;
  function storage(): StorageClient {
    assertBackendServicesAvailable(process.env);
    client ??= createClient(env.STORAGE_URL, env.STORAGE_KEY, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
    return client;
  }

  return {
    async signedDesignUrl(actor: DbActor, input: unknown): Promise<string> {
      assertBackendServicesAvailable(process.env);
      const parsed = signedDesignLinkSchema.safeParse(input);
      if (!parsed.success) throw new StorageError("invalid_input");
      const { designId, kind, expiresIn } = parsed.data;
      const privileged = actor.kind === "staff" || actor.kind === "admin";
      if (
        (!privileged && actor.kind !== "customer" && actor.kind !== "guest") ||
        (kind === "print" && !privileged)
      ) {
        throw new StorageError("forbidden");
      }

      const row = await withDbActor(actor, async (tx) => {
        const [design] = await tx
          .select({
            id: designs.id,
            originalFileKey: designs.originalFileKey,
            previewFileKey: designs.previewFileKey,
            printFileKey: designs.printFileKey,
          })
          .from(designs)
          .where(eq(designs.id, designId))
          .limit(1);
        return design;
      }).catch(() => {
        throw new StorageError("data_failure");
      });

      // Unknown, cleaned-up and RLS-hidden rows deliberately share one error.
      if (!row || row.id !== designId)
        throw new StorageError("design_unavailable");
      const location = fileLocation[kind];
      const key = row[location.column];
      if (key !== designFileKey(row.id, kind)) {
        throw new StorageError("file_unavailable");
      }

      try {
        const result = await storage()
          .storage.from(location.bucket)
          .createSignedUrl(key, expiresIn);
        if (result.error || !result.data?.signedUrl) {
          throw new StorageError("provider_failure");
        }
        return result.data.signedUrl;
      } catch {
        throw new StorageError("provider_failure");
      }
    },

    productImageUrl(bucket: string, key: string): string {
      assertBackendServicesAvailable(process.env);
      const parsed = productImageSchema.safeParse({ bucket, key });
      if (!parsed.success) throw new StorageError("invalid_input");
      try {
        const result = storage()
          .storage.from(parsed.data.bucket)
          .getPublicUrl(parsed.data.key);
        if (!result.data.publicUrl) throw new StorageError("provider_failure");
        return result.data.publicUrl;
      } catch {
        throw new StorageError("provider_failure");
      }
    },
  };
}
