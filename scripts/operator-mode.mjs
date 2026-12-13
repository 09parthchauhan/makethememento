export const OPERATOR_MODE_ERROR =
  "Operator commands require MOCK_MODE to be disabled.";

export function assertOperatorModeDisabled(mockMode = process.env.MOCK_MODE) {
  if (mockMode === "true") {
    throw new Error(OPERATOR_MODE_ERROR);
  }
}
