import { verificationEnv } from "../../scripts/verification-env.mjs";

// Variables whose real value would change what the env module exports. They are
// removed while it loads so tests see the production defaults.
const PRODUCTION_DEFAULTS = [
  "ADMIN_MFA_ENFORCED",
  "TWO_FACTOR_ALLOW_LEGACY_V1",
  "TWO_FACTOR_ENCRYPTION_KEY_PREVIOUS",
];

/**
 * Loads the real `@/lib/env` module (schema, defaults and validation) with the
 * offline verification values, then restores process.env. Use it inside a
 * `vi.mock("@/lib/env", ...)` factory so tests run production configuration
 * logic instead of a copy. `extra` sets additional variables while the module
 * loads, for example a stale switch that must have no effect.
 */
export async function loadRealEnvModule<T>(
  importOriginal: () => Promise<T>,
  extra: Record<string, string> = {},
): Promise<T> {
  const names = [
    ...Object.keys(verificationEnv),
    ...PRODUCTION_DEFAULTS,
    ...Object.keys(extra),
  ];
  const saved = new Map(names.map((name) => [name, process.env[name]]));
  try {
    for (const name of PRODUCTION_DEFAULTS) delete process.env[name];
    Object.assign(process.env, verificationEnv, extra);
    return await importOriginal();
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}
