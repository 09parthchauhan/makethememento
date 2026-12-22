import { describe, expect, test } from "vitest";

import { productImageRemotePatterns } from "./product-image-remote-patterns";

describe("productImageRemotePatterns", () => {
  test("allows only the public product-images path on the storage host", () => {
    expect(
      productImageRemotePatterns("https://abc.storage.example:8443/"),
    ).toEqual([
      {
        protocol: "https",
        hostname: "abc.storage.example",
        port: "8443",
        pathname: "/storage/v1/object/public/product-images/**",
      },
    ]);
  });

  test.each([[undefined], [""], ["not a url"], ["ftp://x.example"]])(
    "returns no pattern for %j",
    (value) => {
      expect(productImageRemotePatterns(value)).toEqual([]);
    },
  );
});
