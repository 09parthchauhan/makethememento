export function createContentSecurityPolicy(
  nonce?: string,
  development = false,
): string {
  if (nonce !== undefined && !/^[A-Za-z0-9+/_-]+={0,2}$/.test(nonce)) {
    throw new Error("Invalid CSP nonce");
  }

  return (
    [
      "default-src 'self'",
      [
        "script-src 'self'",
        ...(nonce ? [`'nonce-${nonce}'`, "'strict-dynamic'"] : []),
        ...(development ? ["'unsafe-eval'"] : []),
      ].join(" "),
      // Inline styles support React style props; inline scripts still need nonces.
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self'",
      development
        ? "connect-src 'self' ws://localhost:* ws://127.0.0.1:*"
        : "connect-src 'self'",
      "frame-src 'none'",
      "object-src 'none'",
      "base-uri 'self'",
      // Browsers apply form-action to redirects after a form submission, so the
      // Auth.js Google sign-in POST must be allowed to 302 to Google's OAuth origin.
      "form-action 'self' https://accounts.google.com",
      "frame-ancestors 'none'",
      ...(!development ? ["upgrade-insecure-requests"] : []),
    ].join("; ") + ";"
  );
}

export function getSecurityHeaders(
  development = false,
): { key: string; value: string }[] {
  return [
    {
      key: "Content-Security-Policy",
      value: createContentSecurityPolicy(undefined, development),
    },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    {
      key: "Permissions-Policy",
      value: "camera=(), microphone=(), geolocation=()",
    },
    ...(!development
      ? [
          {
            key: "Strict-Transport-Security",
            value: "max-age=31536000; includeSubDomains",
          },
        ]
      : []),
  ];
}
