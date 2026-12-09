export function getAppUrl() {
  const configuredUrl =
    process.env.APP_URL ??
    process.env.NEXT_PUBLIC_APP_URL ??
    process.env.VERCEL_PROJECT_PRODUCTION_URL ??
    process.env.VERCEL_URL ??
    "http://security-remind.vercel.app";
  const normalizedUrl = /^https?:\/\//i.test(configuredUrl)
    ? configuredUrl
    : `https://${configuredUrl}`;
  const url = new URL(normalizedUrl);

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("APP_URLにはHTTPまたはHTTPSのURLを指定してください。");
  }

  return url.origin;
}
