/** A malformed CSV file. `line` is the 1-based line where the problem starts. */
export class CsvError extends Error {
  readonly line: number;

  constructor(message: string, line: number) {
    super(message);
    this.name = "CsvError";
    this.line = line;
  }
}

/**
 * Strict RFC 4180 reader: comma separated, double-quote quoting with "" as an
 * escaped quote, LF or CRLF line ends, an optional BOM. A quote inside an
 * unquoted field, text after a closing quote, an unterminated quote and a blank
 * line are all refused instead of guessed at.
 */
export function parseCsv(input: string): string[][] {
  const records: string[][] = [];
  const length = input.length;
  let index = input.charCodeAt(0) === 0xfeff ? 1 : 0;
  let line = 1;

  const atLineEnd = (position: number) =>
    input[position] === "\n" ||
    (input[position] === "\r" && input[position + 1] === "\n");

  while (index < length) {
    const recordLine = line;
    const fields: string[] = [];
    for (;;) {
      let field = "";
      if (input[index] === '"') {
        index += 1;
        let closed = false;
        while (index < length) {
          const char = input[index];
          if (char === '"') {
            if (input[index + 1] === '"') {
              field += '"';
              index += 2;
              continue;
            }
            index += 1;
            closed = true;
            break;
          }
          if (char === "\n") line += 1;
          field += char;
          index += 1;
        }
        if (!closed)
          throw new CsvError("Unterminated quoted field.", recordLine);
        if (index < length && input[index] !== "," && !atLineEnd(index)) {
          throw new CsvError("Unexpected text after a closing quote.", line);
        }
      } else {
        const start = index;
        while (index < length && input[index] !== "," && !atLineEnd(index)) {
          if (input[index] === '"') {
            throw new CsvError("A quote inside an unquoted field.", line);
          }
          index += 1;
        }
        field = input.slice(start, index);
      }
      fields.push(field);
      if (input[index] === ",") {
        index += 1;
        continue;
      }
      break;
    }
    if (input[index] === "\r") index += 1;
    if (input[index] === "\n") {
      index += 1;
      line += 1;
    }
    if (fields.length === 1 && fields[0] === "") {
      throw new CsvError("Blank line.", recordLine);
    }
    records.push(fields);
  }
  return records;
}
