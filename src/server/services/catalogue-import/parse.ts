import { CsvError, parseCsv } from "./csv";

export const CATALOGUE_COLUMNS = [
  "product_slug",
  "product_name",
  "category_slug",
  "purchase_mode",
  "product_type_hint",
  "size_label",
  "height_in",
  "width_in",
  "price_cents",
  "compare_at_price_cents",
  "attributes_json",
  "sort_order",
] as const;
type Column = (typeof CATALOGUE_COLUMNS)[number];

/** A problem in the file. `row` is the record number (the header is row 1); 0 means the whole file. */
export type ImportIssue = { row: number; message: string };

export type ImportRow = {
  rowNumber: number;
  productSlug: string;
  productName: string;
  categorySlug: string;
  purchaseMode: "buy" | "quote";
  productType: string;
  sizeLabel: string | null;
  heightIn: number | null;
  widthIn: number | null;
  priceCents: number | null;
  compareAtCents: number | null;
  attributes: Record<string, unknown>;
  sortOrder: number;
};

// Money and counts are digits only, at most 15 of them, so Number() is exact.
// Issue messages name columns, never cell values.
const DIGITS = /^\d{1,15}$/;
const DECIMAL = /^\d+(\.\d+)?$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseCatalogueCsv(text: string): {
  rows: ImportRow[];
  issues: ImportIssue[];
} {
  let records: string[][];
  try {
    records = parseCsv(text);
  } catch (error) {
    if (error instanceof CsvError) {
      return {
        rows: [],
        issues: [{ row: error.line, message: error.message }],
      };
    }
    throw error;
  }

  const header = records[0];
  if (
    !header ||
    header.length !== CATALOGUE_COLUMNS.length ||
    header.some((name, position) => name !== CATALOGUE_COLUMNS[position])
  ) {
    return {
      rows: [],
      issues: [
        {
          row: 1,
          message: `The header must be exactly: ${CATALOGUE_COLUMNS.join(",")}.`,
        },
      ],
    };
  }

  const rows: ImportRow[] = [];
  const issues: ImportIssue[] = [];
  records.slice(1).forEach((cells, position) => {
    const rowNumber = position + 2;
    if (cells.length !== CATALOGUE_COLUMNS.length) {
      issues.push({
        row: rowNumber,
        message: `Expected ${CATALOGUE_COLUMNS.length} columns.`,
      });
      return;
    }
    const cell = (column: Column) =>
      cells[CATALOGUE_COLUMNS.indexOf(column)] ?? "";
    let bad = false;
    const refuse = (column: Column, why: string) => {
      issues.push({ row: rowNumber, message: `${column} ${why}.` });
      bad = true;
    };

    const mode = cell("purchase_mode");
    if (mode !== "buy" && mode !== "quote") {
      refuse("purchase_mode", "must be buy or quote");
      return;
    }
    const isBuy = mode === "buy";
    const isQuote = mode === "quote";

    const optional = (column: Column, allowed: boolean): string | null => {
      const value = cell(column);
      if (value === "") return null;
      if (!allowed) refuse(column, "must be empty for this purchase_mode");
      return allowed ? value : null;
    };
    const required = (column: Column): string | null => {
      const value = cell(column);
      if (value === "") {
        if (isBuy) refuse(column, "is required for a buy row");
        else if (isQuote) refuse(column, "must be empty for a quote row");
        return null;
      }
      return value;
    };
    const dimension = (column: Column): number | null => {
      const value = isBuy ? required(column) : optional(column, false);
      if (value === null) return null;
      const number = DECIMAL.test(value)
        ? Number.parseFloat(value)
        : Number.NaN;
      if (!(number > 0)) {
        refuse(column, "must be a positive number");
        return null;
      }
      return number;
    };
    const cents = (column: Column, value: string | null): number | null => {
      if (value === null) return null;
      if (!DIGITS.test(value)) {
        refuse(column, "must be whole cents (digits only)");
        return null;
      }
      return Number(value);
    };

    const sizeLabel = isBuy
      ? required("size_label")
      : optional("size_label", false);
    const heightIn = dimension("height_in");
    const widthIn = dimension("width_in");
    const priceCents = cents(
      "price_cents",
      isBuy ? required("price_cents") : optional("price_cents", false),
    );
    const compareAtCents = cents(
      "compare_at_price_cents",
      optional("compare_at_price_cents", isBuy),
    );

    const sortText = cell("sort_order");
    let sortOrder = 0;
    if (DIGITS.test(sortText)) sortOrder = Number(sortText);
    else refuse("sort_order", "must be a whole number");

    let attributes: Record<string, unknown> = {};
    const attributesText = cell("attributes_json");
    if (attributesText !== "") {
      try {
        const parsed: unknown = JSON.parse(attributesText);
        if (isPlainObject(parsed)) attributes = parsed;
        else refuse("attributes_json", "must be a JSON object");
      } catch {
        refuse("attributes_json", "is not valid JSON");
      }
    }

    if (bad || (!isBuy && !isQuote)) return;
    rows.push({
      rowNumber,
      productSlug: cell("product_slug"),
      productName: cell("product_name"),
      categorySlug: cell("category_slug"),
      purchaseMode: isBuy ? "buy" : "quote",
      productType: cell("product_type_hint"),
      sizeLabel,
      heightIn,
      widthIn,
      priceCents,
      compareAtCents,
      attributes,
      sortOrder,
    });
  });
  return { rows, issues };
}
