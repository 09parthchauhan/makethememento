import { describe, expect, test } from "vitest";

import {
  MAX_IMAGE_FILE_BYTES,
  MAX_IMAGE_REQUEST_BYTES,
  readImageUpload,
} from "./image-upload-request";

const url = "https://store.invalid/api/admin/products/x/images";

function multipart(fields: Array<[string, string | Blob, string?]>) {
  const form = new FormData();
  for (const [name, value, filename] of fields) {
    if (typeof value === "string") form.append(name, value);
    else form.append(name, value, filename);
  }
  return new Request(url, { method: "POST", body: form });
}

const file = (
  bytes: Uint8Array<ArrayBuffer> | string = "image-bytes",
  type = "image/png",
) => new Blob([bytes], { type });

async function status(request: Request) {
  const result = await readImageUpload(request);
  return result.ok ? 200 : result.response.status;
}

describe("readImageUpload", () => {
  test("caps are 8 MB per file and 8.5 MB per request", () => {
    expect(MAX_IMAGE_FILE_BYTES).toBe(8 * 1024 * 1024);
    expect(MAX_IMAGE_REQUEST_BYTES).toBe(8 * 1024 * 1024 + 512 * 1024);
  });

  test("returns the purpose and the raw file bytes, ignoring name and type", async () => {
    const result = await readImageUpload(
      multipart([
        ["file", file("abc", "image/svg+xml"), "evil.svg"],
        ["purpose", "template"],
      ]),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.purpose).toBe("template");
    expect(new TextDecoder().decode(result.data.bytes)).toBe("abc");
    expect(Object.keys(result.data).sort()).toEqual(["bytes", "purpose"]);
  });

  test.each([
    ["application/json"],
    ["text/plain"],
    ["image/png"],
    ["application/x-www-form-urlencoded"],
  ])("Content-Type %s is 415", async (contentType) => {
    const request = new Request(url, {
      method: "POST",
      headers: { "content-type": contentType },
      body: "x",
    });
    expect(await status(request)).toBe(415);
    expect(request.bodyUsed).toBe(false);
  });

  test("a missing Content-Type is 415", async () => {
    const request = new Request(url, {
      method: "POST",
      body: new Uint8Array(4),
    });
    request.headers.delete("content-type");
    expect(await status(request)).toBe(415);
  });

  test("415 is checked before 413", async () => {
    const request = new Request(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": String(MAX_IMAGE_REQUEST_BYTES + 1),
      },
      body: "x",
    });
    expect(await status(request)).toBe(415);
  });

  test("a declared Content-Length over the cap is 413 without reading", async () => {
    const request = new Request(url, {
      method: "POST",
      headers: {
        "content-type": "multipart/form-data; boundary=x",
        "content-length": String(MAX_IMAGE_REQUEST_BYTES + 1),
      },
      body: "x",
    });
    expect(await status(request)).toBe(413);
    expect(request.bodyUsed).toBe(false);
  });

  test("an oversized streamed body is aborted once the cap is crossed", async () => {
    const chunk = new Uint8Array(64 * 1024);
    let pulled = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += chunk.byteLength;
        controller.enqueue(chunk);
      },
      cancel() {
        cancelled = true;
      },
    });
    const request = new Request(url, {
      method: "POST",
      headers: { "content-type": "multipart/form-data; boundary=x" },
      body,
      duplex: "half",
    } as RequestInit);
    expect(await status(request)).toBe(413);
    expect(cancelled).toBe(true);
    expect(pulled).toBeLessThanOrEqual(
      MAX_IMAGE_REQUEST_BYTES + 4 * chunk.byteLength,
    );
  });

  function streamed(totalBytes: number, headers: Record<string, string>) {
    const chunk = new Uint8Array(64 * 1024);
    const state = { pulled: 0, cancelled: false };
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        const size = Math.min(chunk.byteLength, totalBytes - state.pulled);
        if (size <= 0) return controller.close();
        state.pulled += size;
        controller.enqueue(chunk.subarray(0, size));
      },
      cancel() {
        state.cancelled = true;
      },
    });
    const request = new Request(url, {
      method: "POST",
      headers: {
        "content-type": "multipart/form-data; boundary=x",
        ...headers,
      },
      body,
      duplex: "half",
    } as RequestInit);
    return { request, state, chunkBytes: chunk.byteLength };
  }

  test("a Content-Length that understates the body does not bypass the cap", async () => {
    const { request, state, chunkBytes } = streamed(
      MAX_IMAGE_REQUEST_BYTES * 2,
      { "content-length": "100" },
    );
    expect(await status(request)).toBe(413);
    expect(state.cancelled).toBe(true);
    expect(state.pulled).toBeLessThanOrEqual(
      MAX_IMAGE_REQUEST_BYTES + 3 * chunkBytes,
    );
  });

  test("a body one byte over 8.5 MB is 413 and the stream is stopped", async () => {
    const { request, state, chunkBytes } = streamed(
      MAX_IMAGE_REQUEST_BYTES + 1,
      {},
    );
    expect(await status(request)).toBe(413);
    expect(state.cancelled).toBe(true);
    expect(state.pulled).toBeLessThanOrEqual(
      MAX_IMAGE_REQUEST_BYTES + 1 + chunkBytes,
    );
  });

  test("a body of exactly 8.5 MB is read in full (then fails as malformed multipart, not 413)", async () => {
    const { request, state } = streamed(MAX_IMAGE_REQUEST_BYTES, {});
    expect(await status(request)).toBe(400);
    expect(state.pulled).toBe(MAX_IMAGE_REQUEST_BYTES);
  });

  test("a file over 8 MB inside a request under the cap is 413", async () => {
    const big = new Uint8Array(MAX_IMAGE_FILE_BYTES + 1);
    expect(
      await status(
        multipart([
          ["file", file(big)],
          ["purpose", "gallery"],
        ]),
      ),
    ).toBe(413);
  });

  test.each([
    ["no file", [["purpose", "gallery"]]],
    ["no purpose", [["file", file()]]],
    [
      "an unknown purpose",
      [
        ["file", file()],
        ["purpose", "banner"],
      ],
    ],
    [
      "an empty file",
      [
        ["file", file("")],
        ["purpose", "gallery"],
      ],
    ],
    [
      "a string instead of a file",
      [
        ["file", "abc"],
        ["purpose", "gallery"],
      ],
    ],
    [
      "two files",
      [
        ["file", file()],
        ["file", file()],
        ["purpose", "gallery"],
      ],
    ],
    [
      "two purposes",
      [
        ["file", file()],
        ["purpose", "gallery"],
        ["purpose", "gallery"],
      ],
    ],
    [
      "an extra field",
      [
        ["file", file()],
        ["purpose", "gallery"],
        ["key", "products/x.webp"],
      ],
    ],
    [
      "a file as purpose",
      [
        ["file", file()],
        ["purpose", file("gallery")],
      ],
    ],
  ] as Array<[string, Array<[string, string | Blob]>]>)(
    "%s is 400",
    async (_label, fields) => {
      expect(await status(multipart(fields))).toBe(400);
    },
  );

  test("a malformed multipart body is 400", async () => {
    const request = new Request(url, {
      method: "POST",
      headers: { "content-type": "multipart/form-data; boundary=x" },
      body: "not multipart at all",
    });
    expect(await status(request)).toBe(400);
  });
});
