export function accountApiOrigin(host?: string): string | null {
  const origin = process.env.ACCOUNT_API_ORIGIN ?? "";
  if (/^https:\/\/[a-z0-9.-]+(:[0-9]+)?$/i.test(origin)) return origin;
  const local = /^http:\/\/(?:localhost|127\.0\.0\.1):([1-9][0-9]{0,4})$/.exec(origin);
  if (
    process.env.APP_ENV !== "local" ||
    process.env.ACCOUNT_LOCALHOST_LOGIN !== "1" ||
    !local ||
    Number(local[1]) > 65535
  )
    return null;
  if (process.env.EVENTHUB_DEV_ALIASES === "1") {
    const site = process.env.ACCOUNT_WEB_ORIGIN;
    if (`http://${host}` === site) return origin;
    if (site && `http://${host}` === site.replace("://localhost:", "://127.0.0.1:"))
      return origin.replace("://localhost:", "://127.0.0.1:");
    return null;
  }
  return origin;
}
