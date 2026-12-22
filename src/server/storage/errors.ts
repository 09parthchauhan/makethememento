const messages = {
  invalid_input: "Invalid storage request.",
  forbidden: "You do not have access to this file.",
  design_unavailable: "Design is unavailable.",
  file_unavailable: "Design file is unavailable.",
  data_failure: "Design could not be loaded.",
  provider_failure: "Storage operation failed.",
} as const;

/** Fixed public messages only. Never retain provider errors, causes or inputs. */
export class StorageError extends Error {
  readonly code: keyof typeof messages;

  constructor(code: keyof typeof messages) {
    super(messages[code]);
    this.name = "StorageError";
    this.code = code;
  }
}
