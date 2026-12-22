const messages = {
  not_found: "Not found.",
  invalid_input: "The request is not valid.",
  slug_taken: "That slug is already in use.",
  label_taken: "That label is already in use.",
  name_taken: "That name is already in use.",
  stale_write: "This record was changed by someone else. Reload and try again.",
  rule_violation: "This change breaks a catalogue rule.",
  unsupported_media_type: "This file type is not supported.",
} as const;

export type AdminCatalogErrorCode = keyof typeof messages;

/** Fixed public messages only. Never retain database errors, causes or inputs. */
export class AdminCatalogError extends Error {
  readonly code: AdminCatalogErrorCode;

  constructor(code: AdminCatalogErrorCode) {
    super(messages[code]);
    this.name = "AdminCatalogError";
    this.code = code;
  }
}
