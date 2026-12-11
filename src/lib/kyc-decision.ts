/** Pure E-KYC rules shared by the server and tests. */
export type FaceMatchResult = { samePerson: boolean; confidence: number; reason: string };

export const KYC_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const KYC_ALLOWED_MIME = ["image/jpeg", "image/png", "image/webp"] as const;

/** Auto-verify only when the face check says same person with enough confidence. */
export function decideKyc(result: FaceMatchResult | null, threshold: number) {
  if (result && result.samePerson && result.confidence >= threshold) {
    return { kycStatus: "VERIFIED" as const, reviewStatus: "AUTO_APPROVED" as const };
  }
  return { kycStatus: "UNVERIFIED" as const, reviewStatus: "MANUAL_REVIEW" as const };
}

/** Accepts "data:image/jpeg;base64,..." or bare base64 (assumed JPEG). */
export function parseImage(input: unknown, field: string): { mime: string; data: Buffer } {
  if (typeof input !== "string" || !input.trim()) throw new Error(`${field} is required.`);
  const m = /^data:([a-z/+.-]+);base64,(.*)$/is.exec(input.trim());
  const mime = (m?.[1] ?? "image/jpeg").toLowerCase();
  const b64 = (m?.[2] ?? input).replace(/\s/g, "");
  if (!(KYC_ALLOWED_MIME as readonly string[]).includes(mime)) throw new Error(`${field} must be JPEG, PNG or WEBP.`);
  const data = Buffer.from(b64, "base64");
  if (data.length < 1000) throw new Error(`${field} is not a valid image.`);
  if (data.length > KYC_IMAGE_MAX_BYTES) throw new Error(`${field} is larger than 5 MB.`);
  return { mime, data };
}
