export function cardReturnPath(value: string | string[] | undefined): string {
  if (
    typeof value !== "string" ||
    new TextEncoder().encode(value).length > 2048 ||
    Array.from(value).some((c) => c === "\\" || c.charCodeAt(0) <= 32 || c.charCodeAt(0) === 127)
  )
    return "/";
  const parts =
    /^(\/(?:(?:(?:(?:ru|en)\/)?events\/[a-z0-9-]+|me\/events(?:\/[a-z0-9-]+)?|organizer\/events)\/?)?)(?:\?[^#]*)?(?:#(.*))?$/u.exec(
      value,
    );
  if (!parts) return "/";
  const [, route, fragment] = parts;
  if (
    fragment !== undefined &&
    !/^[a-zA-Z0-9_-]+$/.test(fragment) &&
    !(
      /^\/me\/events\/[a-z0-9-]+\/?$/.test(route) &&
      /^(?:cancel|withdraw)=[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$/.test(fragment)
    )
  )
    return "/";
  const legacy = /^\/(ru|en)(\/events\/[a-z0-9-]+)\/?$/.exec(route);
  if (!legacy) return value;
  const url = new URL(value, "https://eventhub.invalid");
  url.searchParams.set("lang", legacy[1]);
  const normalized = legacy[2] + url.search + url.hash;
  return new TextEncoder().encode(normalized).length <= 2048 ? normalized : "/";
}
