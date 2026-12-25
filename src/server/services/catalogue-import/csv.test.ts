import { describe, expect, test } from "vitest";

import { CsvError, parseCsv } from "./csv";

describe("parseCsv", () => {
  test("reads plain, quoted, comma and doubled-quote fields", () => {
    expect(parseCsv('a,"b,c","say ""hi"""\n1,2,3\n')).toEqual([
      ["a", "b,c", 'say "hi"'],
      ["1", "2", "3"],
    ]);
  });

  test("keeps unicode and accepts CRLF, a BOM and a missing final newline", () => {
    expect(parseCsv("\uFEFFname,size\r\nCafé,Round · 3\u201D\r\nx,y")).toEqual([
      ["name", "size"],
      ["Café", "Round · 3\u201D"],
      ["x", "y"],
    ]);
  });

  test("keeps empty fields and newlines inside quotes", () => {
    expect(parseCsv('a,,"line1\nline2",\n')).toEqual([
      ["a", "", "line1\nline2", ""],
    ]);
  });

  test.each([
    ["an unterminated quote", 'a,"b\n'],
    ["a quote inside an unquoted field", 'a,b"c\n'],
    ["text after a closing quote", 'a,"b"c\n'],
    ["a blank line", "a,b\n\nc,d\n"],
  ])("rejects %s with a line number", (_name, text) => {
    expect(() => parseCsv(text)).toThrow(CsvError);
    try {
      parseCsv(text);
    } catch (error) {
      expect((error as CsvError).line).toBeGreaterThanOrEqual(1);
    }
  });
});
