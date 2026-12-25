import { safeEqual } from "./safe-compare";

/**
 * Whether a request to a cron endpoint carries `Authorization: Bearer <CRON_SECRET>`.
 * Fails closed: without a configured secret nobody is authorized (a plain string compare
 * would accept "Bearer undefined").
 */
export function isCronAuthorized(
  authorizationHeader: string | null | undefined,
  secret: string | undefined = process.env.CRON_SECRET,
): boolean {
  if (!secret) return false;
  if (!authorizationHeader) return false;
  return safeEqual(authorizationHeader, `Bearer ${secret}`);
}
