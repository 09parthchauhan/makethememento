import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { storageBuckets } from "../src/server/storage/buckets.ts";
import {
  assertOperatorModeDisabled,
  OPERATOR_MODE_ERROR,
} from "./operator-mode.mjs";

export class StorageSetupError extends Error {
  constructor() {
    super("storage refused");
    this.name = "StorageSetupError";
  }
}

async function createStorageClient(url, key) {
  const { createClient } = await import("@supabase/supabase-js");
  return createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

/**
 * Importing this module does nothing. Tests inject an in-memory client here;
 * the CLI calls this only after the operator explicitly confirms the target.
 * Environment comes only from the shell, never dotenv or the app env module.
 */
export async function setupStorage({
  argv = [],
  environment = process.env,
  createStorageClient: factory = createStorageClient,
  log = console.log,
} = {}) {
  assertOperatorModeDisabled(environment.MOCK_MODE);
  if (!argv.includes("--confirm")) throw new StorageSetupError();

  // Never retain raw URL, credential or provider errors as an Error cause.
  try {
    const url = new URL(environment.STORAGE_URL);
    const hostname = url.hostname.toLowerCase().replace(/\.+$/, "");
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      hostname === "invalid" ||
      hostname.endsWith(".invalid") ||
      typeof environment.STORAGE_KEY !== "string" ||
      !environment.STORAGE_KEY.trim()
    ) {
      throw new StorageSetupError();
    }
    const client = await factory(
      environment.STORAGE_URL,
      environment.STORAGE_KEY,
    );
    const listed = await client.storage.listBuckets();
    if (listed.error || !listed.data) throw new StorageSetupError();
    const existing = new Map(
      listed.data.map((bucket) => [bucket.name, bucket]),
    );

    for (const bucket of storageBuckets) {
      const current = existing.get(bucket.name);
      let action = "unchanged";
      if (!current) {
        const result = await client.storage.createBucket(bucket.name, {
          public: bucket.public,
        });
        if (result.error) throw new StorageSetupError();
        action = "created";
      } else if (current.public !== bucket.public) {
        const result = await client.storage.updateBucket(bucket.name, {
          public: bucket.public,
        });
        if (result.error) throw new StorageSetupError();
        action = "updated";
      }
      log(`${bucket.name} ${action}`);
    }
  } catch {
    throw new StorageSetupError();
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  setupStorage({ argv: process.argv.slice(2) }).catch(() => {
    console.error(
      process.env.MOCK_MODE === "true"
        ? OPERATOR_MODE_ERROR
        : "storage refused",
    );
    process.exitCode = 1;
  });
}
