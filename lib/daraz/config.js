// Daraz Open Platform settings, read from the environment on every call (so
// tests and a Vercel env change both take effect without a code change).
//
//   DARAZ_MODE          "mock" (default) or "live"
//   DARAZ_APP_KEY       the app key Daraz issued (public identifier)
//   DARAZ_APP_SECRET    the app secret — signs every request; server-side only
//   DARAZ_API_BASE      e.g. https://api.daraz.pk/rest
//   DARAZ_AUTH_URL      e.g. https://api.daraz.pk/oauth/authorize
//   DARAZ_REDIRECT_URI  exactly the Callback URL registered with Daraz
//
// Mock mode needs none of the Daraz values: it works on fixtures stored in
// MongoDB, so the whole feature can be shown before the seller account is
// verified. Switching to live is only `DARAZ_MODE=live` plus the values.

export class DarazConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = "DarazConfigError";
  }
}

export function darazMode() {
  return (process.env.DARAZ_MODE || "mock").trim().toLowerCase() === "live" ? "live" : "mock";
}

export const isMockMode = () => darazMode() === "mock";

// Live settings; throws a DarazConfigError naming what is missing (never the values).
export function liveConfig() {
  const read = (name) => process.env[name]?.trim() || "";
  const config = {
    appKey: read("DARAZ_APP_KEY"),
    appSecret: read("DARAZ_APP_SECRET"),
    apiBase: read("DARAZ_API_BASE").replace(/\/+$/, ""),
    authUrl: read("DARAZ_AUTH_URL"),
    redirectUri: read("DARAZ_REDIRECT_URI"),
  };
  const missing = Object.entries({
    DARAZ_APP_KEY: config.appKey,
    DARAZ_APP_SECRET: config.appSecret,
    DARAZ_API_BASE: config.apiBase,
    DARAZ_AUTH_URL: config.authUrl,
    DARAZ_REDIRECT_URI: config.redirectUri,
  })
    .filter(([, value]) => !value)
    .map(([name]) => name);
  if (missing.length) throw new DarazConfigError(`Daraz live mode is missing: ${missing.join(", ")}`);
  return config;
}
