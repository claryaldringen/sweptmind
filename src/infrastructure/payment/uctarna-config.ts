import { z } from "zod";

export interface UctarnaConfig {
  /** Base URL without a trailing slash. */
  url: string;
  apiKey: string;
  /** Verifies webhooks; without it payments are found only by "verify payment". */
  webhookSecret: string | null;
}

/** https, or http on the developer's own machine. */
function isServiceUrl(value: string): boolean {
  try {
    const url = new URL(value);
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    return url.protocol === "https:" || (url.protocol === "http:" && local);
  } catch {
    return false;
  }
}

const schema = z.object({
  UCTARNA_URL: z.string().refine(isServiceUrl, "must be an https URL"),
  UCTARNA_API_KEY: z.string().min(1),
  UCTARNA_WEBHOOK_SECRET: z.string().min(1).optional(),
});

/** pm2's env loader keeps a literal backslash-n at the end of a value. */
const clean = (value: string | undefined) => value?.replace(/\\n$/, "").trim() || undefined;

/**
 * The one place that reads UCTARNA_URL, UCTARNA_API_KEY and UCTARNA_WEBHOOK_SECRET.
 * null = payments are off: nothing set (silently) or something set wrongly (with a warning).
 * Never throws, so the app starts without Účtárna.
 */
export function readUctarnaConfig(
  env: Record<string, string | undefined> = process.env,
): UctarnaConfig | null {
  const raw = {
    UCTARNA_URL: clean(env.UCTARNA_URL),
    UCTARNA_API_KEY: clean(env.UCTARNA_API_KEY),
    UCTARNA_WEBHOOK_SECRET: clean(env.UCTARNA_WEBHOOK_SECRET),
  };
  if (!raw.UCTARNA_URL && !raw.UCTARNA_API_KEY && !raw.UCTARNA_WEBHOOK_SECRET) return null;

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map((issue) => issue.path.join(".")))];
    console.warn(
      `[payments] Účtárna is not configured properly (${fields.join(", ")}) – payments are off`,
    );
    return null;
  }
  return {
    url: parsed.data.UCTARNA_URL.replace(/\/+$/, ""),
    apiKey: parsed.data.UCTARNA_API_KEY,
    webhookSecret: parsed.data.UCTARNA_WEBHOOK_SECRET ?? null,
  };
}
