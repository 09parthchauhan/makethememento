export type ProductImageRemotePattern = {
  protocol: "http" | "https";
  hostname: string;
  port: string;
  pathname: string;
};

/**
 * next/image remote pattern for the public product-images bucket only. Any
 * other bucket or host stays blocked. No pattern without a valid storage URL.
 */
export function productImageRemotePatterns(
  storageUrl: string | undefined,
): ProductImageRemotePattern[] {
  if (!storageUrl || !URL.canParse(storageUrl)) return [];
  const url = new URL(storageUrl);
  if (url.protocol !== "https:" && url.protocol !== "http:") return [];
  return [
    {
      protocol: url.protocol === "https:" ? "https" : "http",
      hostname: url.hostname,
      port: url.port,
      pathname: "/storage/v1/object/public/product-images/**",
    },
  ];
}
