/**
 * Typed auth failures. Messages are fixed, safe to show and never include
 * emails, tokens or other personal data.
 */
export class AuthDataError extends Error {
  readonly code: "customer_not_found" | "write_failed";

  constructor(code: AuthDataError["code"]) {
    super(
      code === "customer_not_found"
        ? "Customer not found."
        : "Auth data could not be saved.",
    );
    this.name = "AuthDataError";
    this.code = code;
  }
}

/** No valid signed-in session. Routes answer 401. */
export class UnauthenticatedError extends Error {
  readonly status = 401;

  constructor() {
    super("Sign in to continue.");
    this.name = "UnauthenticatedError";
  }
}

/** Signed in, but without the required role. Routes answer 403. */
export class ForbiddenError extends Error {
  readonly status = 403;

  constructor() {
    super("You do not have access to this.");
    this.name = "ForbiddenError";
  }
}

/** Signed in as staff/admin, but without fresh MFA verification. Routes answer 403. */
export class MfaRequiredError extends Error {
  readonly status = 403;
  readonly code = "mfa_required";
  readonly role: "staff" | "admin";
  readonly enrolled: boolean;

  constructor(options: { role: "staff" | "admin"; enrolled: boolean }) {
    super("Multi-factor authentication verification is required.");
    this.name = "MfaRequiredError";
    this.role = options.role;
    this.enrolled = options.enrolled;
  }
}
