export function contentSecurityPolicy(stylesheetHash?: string): string {
  return [
    "default-src 'self'",
    "script-src 'self'",
    stylesheetHash ? `style-src 'self' 'sha256-${stylesheetHash}'` : "style-src 'self'",
    "style-src-attr 'unsafe-inline'",
    "font-src 'self' data:",
    "img-src 'self' data:",
    "media-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export function printSecurityPolicy(css: string): string {
  const hash = new Bun.CryptoHasher("sha256").update(css).digest("base64");
  return contentSecurityPolicy(hash);
}
