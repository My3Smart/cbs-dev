import jwt from "jsonwebtoken";
import { CbsAuthError, unauthorized } from "./cbs-api.functions";

/** Merchant session tokens: same secret as user tokens but a separate audience, so a user token can never act as a merchant. */
export type MerchantSession = { merchantId: string; merchantCode: string; organizationId: string | null };

const secret = () => {
  const s = process.env["CBS_USER_JWT_SECRET"];
  if (!s) throw new Error("CBS_USER_JWT_SECRET is not configured.");
  return s;
};

export const MERCHANT_TOKEN_TTL_SECONDS = 60 * 60 * 24;

export function createMerchantAccessToken(m: MerchantSession) {
  return jwt.sign({ sub: m.merchantId, type: "MERCHANT", ...m }, secret(), {
    expiresIn: MERCHANT_TOKEN_TTL_SECONDS,
    issuer: "cbs",
    audience: "merchant",
  });
}

export function requireMerchant(request: Request): MerchantSession {
  const h = request.headers.get("authorization") ?? "";
  const [scheme, token] = h.trim().split(/\s+/);
  if (!token || scheme?.toLowerCase() !== "bearer") unauthorized("Merchant access token is required.");
  try {
    const d = jwt.verify(token, secret(), { issuer: "cbs", audience: "merchant" }) as jwt.JwtPayload & MerchantSession & { type?: string };
    if (d.type !== "MERCHANT" || !d.merchantId) unauthorized("Invalid merchant token.");
    return { merchantId: d.merchantId, merchantCode: d.merchantCode, organizationId: d.organizationId ?? null };
  } catch (e) {
    if (e instanceof CbsAuthError) throw e;
    unauthorized("Merchant session has expired or is invalid.");
  }
}
