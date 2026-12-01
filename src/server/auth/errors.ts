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
