export type RuntimeModeInput = {
  NODE_ENV?: unknown;
  MOCK_MODE?: unknown;
  NEXT_PHASE?: unknown;
  NEXT_RUNTIME?: unknown;
};

export const MOCK_MODE_PRODUCTION_ERROR =
  "MOCK_MODE=true is prohibited when NODE_ENV=production.";
export const MOCK_MODE_INVALID_PRODUCTION_ERROR =
  "MOCK_MODE must be unset, empty, or false in production.";
export const MOCK_MODE_DEVELOPMENT_PHASE_ERROR =
  "MOCK_MODE=true is only allowed during the Next.js development server phase.";
export const MOCK_MODE_BACKEND_ERROR =
  "Backend services are unavailable while MOCK_MODE=true in development.";

export type RuntimeMode = "mock" | "server";

export function assertProductionMockModeValueAllowed(
  input: RuntimeModeInput,
): void {
  if (input.NODE_ENV !== "production") return;
  if (
    input.MOCK_MODE === undefined ||
    input.MOCK_MODE === "" ||
    input.MOCK_MODE === "false"
  ) {
    return;
  }
  if (input.MOCK_MODE === "true") {
    throw new Error(MOCK_MODE_PRODUCTION_ERROR);
  }
  throw new Error(MOCK_MODE_INVALID_PRODUCTION_ERROR);
}

export function resolveRuntimeMode(input: RuntimeModeInput): RuntimeMode {
  assertProductionMockModeValueAllowed(input);
  if (input.MOCK_MODE !== "true") return "server";
  if (
    input.NODE_ENV !== "development" ||
    input.NEXT_PHASE !== "phase-development-server"
  ) {
    throw new Error(MOCK_MODE_DEVELOPMENT_PHASE_ERROR);
  }
  return "mock";
}

export function assertBackendServicesAvailable(input: RuntimeModeInput): void {
  if (resolveRuntimeMode(input) === "mock") {
    throw new Error(MOCK_MODE_BACKEND_ERROR);
  }
}
