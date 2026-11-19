import { z } from "zod";

// The architecture specifies no browser environment variables.
// Add only explicitly approved public values here, never server credentials.
export const publicEnvSchema = z.object({}).strict();
export const publicEnv = Object.freeze(publicEnvSchema.parse({}));
