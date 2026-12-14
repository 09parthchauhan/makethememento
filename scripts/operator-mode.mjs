export const OPERATOR_MODE_ERROR =
  "Operator commands require MOCK_MODE to be disabled.";
const MOCK_MODE_PRODUCTION_ERROR =
  "MOCK_MODE=true is prohibited when NODE_ENV=production.";
const MOCK_MODE_INVALID_PRODUCTION_ERROR =
  "MOCK_MODE must be unset, empty, or false in production.";

export function assertOperatorModeDisabled(environment = process.env) {
  const { NODE_ENV, MOCK_MODE } = environment;
  if (NODE_ENV === "production") {
    if (MOCK_MODE !== undefined && MOCK_MODE !== "" && MOCK_MODE !== "false") {
      throw new Error(
        MOCK_MODE === "true"
          ? MOCK_MODE_PRODUCTION_ERROR
          : MOCK_MODE_INVALID_PRODUCTION_ERROR,
      );
    }
  }
  if (MOCK_MODE === "true") {
    throw new Error(OPERATOR_MODE_ERROR);
  }
}
