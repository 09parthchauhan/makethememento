import { describe, expect, test } from "vitest";
import { z } from "zod";

import { AdminCatalogError } from "@/server/services/admin-catalog-errors";

import { MAX_BODY_BYTES, parseId, readJsonBody } from "./admin-request";

const schema = z.strictObject({ name: z.string() });

function post(
  body: BodyInit | null,
  headers: Record<string, string> = { "content-type": "application/json" },
): Request {
  return new Request("https://store.invalid/api/admin/categories/x", {
    method: "PATCH",
    headers,
    body,
    duplex: "half",
  } as RequestInit);
}

async function failure(result: Awaited<ReturnType<typeof readJsonBody>>) {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error("expected a failure");
  return {
    status: result.response.status,
    body: (await result.response.json()) as { error: { code: string } },
  };
}

function chunked(totalBytes: number, chunk = 8192): ReadableStream<Uint8Array> {
  let sent = 0;
  return new ReadableStream({
    pull(controller) {
      if (sent >= totalBytes) {
        controller.close();
        return;
      }
      const size = Math.min(chunk, totalBytes - sent);
      controller.enqueue(new Uint8Array(size).fill(97));
      sent += size;
    },
  });
}

describe("readJsonBody", () => {
  test("parses a valid body", async () => {
    const result = await readJsonBody(post('{"name":"a"}'), schema);
    expect(result).toEqual({ ok: true, data: { name: "a" } });
  });

  test("accepts a charset parameter on the media type", async () => {
    const result = await readJsonBody(
      post('{"name":"a"}', {
        "content-type": "application/json; charset=utf-8",
      }),
      schema,
    );
    expect(result.ok).toBe(true);
  });

  test.each([
    ["missing", {}],
    ["text/plain", { "content-type": "text/plain" }],
    ["form data", { "content-type": "multipart/form-data; boundary=x" }],
    ["a look-alike", { "content-type": "application/jsonp" }],
  ])("answers 415 for a %s Content-Type", async (_label, headers) => {
    const { status, body } = await failure(
      await readJsonBody(post('{"name":"a"}', headers), schema),
    );
    expect(status).toBe(415);
    expect(body.error.code).toBe("unsupported_media_type");
  });

  test("checks Content-Type before the body size", async () => {
    const request = post("x", {
      "content-type": "text/plain",
      "content-length": String(MAX_BODY_BYTES + 1),
    });
    const { status } = await failure(await readJsonBody(request, schema));
    expect(status).toBe(415);
  });

  test("answers 413 from Content-Length alone without reading the body", async () => {
    const stream = new ReadableStream<Uint8Array>();
    const request = post(stream, {
      "content-type": "application/json",
      "content-length": String(MAX_BODY_BYTES + 1),
    });
    const { status, body } = await failure(await readJsonBody(request, schema));
    expect(status).toBe(413);
    expect(body.error.code).toBe("payload_too_large");
    expect(request.body?.locked).toBe(false);
    expect(request.bodyUsed).toBe(false);
  });

  test("accepts a body of exactly 65,536 bytes", async () => {
    const padding = "a".repeat(MAX_BODY_BYTES - '{"name":""}'.length);
    const result = await readJsonBody(post(`{"name":"${padding}"}`), schema);
    expect(result.ok).toBe(true);
  });

  test("answers 413 for a chunked 70 KB body with no Content-Length", async () => {
    const request = new Request("https://store.invalid/x", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: chunked(70 * 1024),
      duplex: "half",
    } as RequestInit);
    const { status } = await failure(await readJsonBody(request, schema));
    expect(status).toBe(413);
  });

  test("answers 400 for invalid JSON", async () => {
    const { status, body } = await failure(
      await readJsonBody(post("{not json"), schema),
    );
    expect(status).toBe(400);
    expect(body.error.code).toBe("invalid_input");
  });

  test("answers 400 for an empty body", async () => {
    const { status } = await failure(await readJsonBody(post(""), schema));
    expect(status).toBe(400);
  });

  test("answers 400 for an unknown key under a strict schema", async () => {
    const { status } = await failure(
      await readJsonBody(post('{"name":"a","slug":"b"}'), schema),
    );
    expect(status).toBe(400);
  });

  test("answers 400 for a wrong type and never echoes the input", async () => {
    const result = await readJsonBody(
      post('{"name":"secret@example.test"}'),
      z.strictObject({ name: z.number() }),
    );
    const { status, body } = await failure(result);
    expect(status).toBe(400);
    expect(JSON.stringify(body)).not.toContain("secret@example.test");
  });
});

describe("parseId", () => {
  test("returns a well-formed UUID", () => {
    const id = "c47e9000-0000-4000-8000-000000000001";
    expect(parseId(id)).toBe(id);
  });

  test("returns the lowercase canonical form of an uppercase UUID", () => {
    expect(parseId("C47E9000-0000-4000-8000-00000000ABCD")).toBe(
      "c47e9000-0000-4000-8000-00000000abcd",
    );
  });

  test.each(["", "abc", "1", "c47e9000-0000-4000-8000-00000000000", "../x"])(
    "throws not_found for %j",
    (value) => {
      expect(() => parseId(value)).toThrow(AdminCatalogError);
      try {
        parseId(value);
      } catch (error) {
        expect(error).toMatchObject({ code: "not_found" });
      }
    },
  );
});
