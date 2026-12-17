const messages = {
  not_found: "Not found.",
  data_failure: "The catalogue could not be loaded.",
} as const;

/** Fixed public messages only. Never retain database errors, causes or inputs. */
export class CatalogError extends Error {
  readonly code: keyof typeof messages;

  constructor(code: keyof typeof messages) {
    super(messages[code]);
    this.name = "CatalogError";
    this.code = code;
  }
}
