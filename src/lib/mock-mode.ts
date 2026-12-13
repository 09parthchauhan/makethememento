export type RuntimeModeInput = {
  NODE_ENV?: unknown;
  MOCK_MODE?: unknown;
};

export const MOCK_MODE_PRODUCTION_ERROR =
  "MOCK_MODE=true is prohibited when NODE_ENV=production.";
export const MOCK_MODE_BACKEND_ERROR =
  "Backend services are unavailable while MOCK_MODE=true in development.";

export type RuntimeMode = "mock" | "server";

export function resolveRuntimeMode(input: RuntimeModeInput): RuntimeMode {
  if (input.NODE_ENV === "production" && input.MOCK_MODE === "true") {
    throw new Error(MOCK_MODE_PRODUCTION_ERROR);
  }
  return input.NODE_ENV === "development" && input.MOCK_MODE === "true"
    ? "mock"
    : "server";
}

export function assertBackendServicesAvailable(input: RuntimeModeInput): void {
  if (resolveRuntimeMode(input) === "mock") {
    throw new Error(MOCK_MODE_BACKEND_ERROR);
  }
}
