import { z } from "zod";

// The architecture specifies no browser environment variables.
// Add only explicitly approved public values here, never server credentials.
export const publicEnvSchema = z.object({}).strict();

type PublicEnv = z.infer<typeof publicEnvSchema>;

/**
 * Validate only the explicitly allowlisted browser variables. Server values,
 * including MOCK_MODE, are never copied into the public environment object.
 */
export function validateFrontendEnv(input: Record<string, unknown>): PublicEnv {
  const names = Object.keys(publicEnvSchema.shape);
  const selected = Object.fromEntries(names.map((name) => [name, input[name]]));
  return Object.freeze(publicEnvSchema.parse(selected));
}

export const publicEnv = validateFrontendEnv(process.env);
