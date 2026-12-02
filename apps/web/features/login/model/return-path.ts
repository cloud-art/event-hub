export function cardReturnPath(value: string | string[] | undefined): string {
  if (typeof value !== "string" || !value.startsWith("/") || /[\\\u0000-\u001f\u007f]/.test(value)) return "/";
  const base = "https://eventhub.invalid";
  try {
    const url = new URL(value, base);
    if (url.origin !== base || !/^\/(?:(?:(?:ru|en)\/)?events\/[^/]+|me\/events(?:\/[a-z0-9-]+)?|organizer\/events)\/?$/.test(url.pathname)) return "/";
    return url.pathname + url.search + url.hash;
  } catch {
    return "/";
  }
}
