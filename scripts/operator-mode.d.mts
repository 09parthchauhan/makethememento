export const OPERATOR_MODE_ERROR: string;

export function assertOperatorModeDisabled(environment?: {
  NODE_ENV?: string;
  MOCK_MODE?: string;
}): void;
