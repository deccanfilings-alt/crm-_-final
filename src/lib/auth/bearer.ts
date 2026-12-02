import { createHash, timingSafeEqual } from "node:crypto";

/**
 * True when `authorizationHeader` is exactly `Bearer <secret>`.
 *
 * Compares in constant time so the response time doesn't leak how
 * much of the secret a guess got right. Both sides are hashed first:
 * timingSafeEqual needs equal-length inputs, and hashing means the
 * secret's length isn't leaked either. An empty secret never matches.
 */
export function isValidBearer(
  authorizationHeader: string | null | undefined,
  secret: string | null | undefined,
): boolean {
  if (!secret) return false;
  const supplied = createHash("sha256")
    .update(authorizationHeader ?? "", "utf8")
    .digest();
  const expected = createHash("sha256")
    .update(`Bearer ${secret}`, "utf8")
    .digest();
  return timingSafeEqual(supplied, expected);
}
