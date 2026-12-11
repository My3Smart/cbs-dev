import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

export type KycRow = {
  id: string; user_id: string; user_code: string; full_name: string; kyc_status: string; ic_number: string | null;
  face_match: number | null; face_confidence: string | null; face_reason: string | null; review_status: string;
  review_note: string | null; reviewed_at: string | null; images_expire_at: string; created_at: string; has_images: number;
};

export const listKycSubmissions = createServerFn({ method: "GET" }).handler(async () => {
  const m = await import("./mysql.server");
  await m.requireStaff();
  const k = await import("./kyc.server");
  await k.ensureKycTables();
  await k.purgeExpiredKycImages();
  return m.query<KycRow>(
    `SELECT k.id, k.user_id, u.user_code, u.full_name, u.kyc_status, k.ic_number, k.face_match, k.face_confidence,
            k.face_reason, k.review_status, k.review_note, k.reviewed_at, k.images_expire_at, k.created_at,
            (k.selfie IS NOT NULL) AS has_images
       FROM kyc_submissions k JOIN users u ON u.id = k.user_id
      ORDER BY (k.review_status = 'MANUAL_REVIEW') DESC, k.created_at DESC LIMIT 200`);
});

export const getKycImages = createServerFn({ method: "GET" })
  .inputValidator((d: { id: string }) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const m = await import("./mysql.server");
    await m.requireStaff();
    const k = await import("./kyc.server");
    await k.ensureKycTables();
    await k.purgeExpiredKycImages();
    const r = await m.one<{ ic_front: Buffer | null; ic_front_mime: string; ic_back: Buffer | null; ic_back_mime: string; selfie: Buffer | null; selfie_mime: string }>(
      "SELECT ic_front, ic_front_mime, ic_back, ic_back_mime, selfie, selfie_mime FROM kyc_submissions WHERE id = ?", [data.id]);
    const url = (b: Buffer | null, mime: string) => (b ? `data:${mime};base64,${Buffer.from(b).toString("base64")}` : null);
    return r ? { icFront: url(r.ic_front, r.ic_front_mime), icBack: url(r.ic_back, r.ic_back_mime), selfie: url(r.selfie, r.selfie_mime) }
             : { icFront: null, icBack: null, selfie: null };
  });

export const reviewKyc = createServerFn({ method: "POST" })
  .inputValidator((d: { id: string; decision: "APPROVED" | "REJECTED"; note?: string }) =>
    z.object({ id: z.string().uuid(), decision: z.enum(["APPROVED", "REJECTED"]), note: z.string().trim().max(500).optional() }).parse(d))
  .handler(async ({ data }) => {
    const m = await import("./mysql.server");
    const staff = await m.requireWriter();
    const row = await m.one<{ user_id: string }>("SELECT user_id FROM kyc_submissions WHERE id = ?", [data.id]);
    if (!row) throw new Error("Submission not found.");
    const kycStatus = data.decision === "APPROVED" ? "VERIFIED" : "UNVERIFIED";
    await m.tx(async (conn) => {
      await conn.query("UPDATE kyc_submissions SET review_status = ?, reviewed_by = ?, reviewed_at = NOW(), review_note = ? WHERE id = ?",
        [data.decision, staff.id, data.note ?? null, data.id]);
      await conn.query("UPDATE users SET kyc_status = ? WHERE id = ?", [kycStatus, row.user_id]);
    });
    await m.audit(staff.id, `KYC_${data.decision}`, "users", row.user_id, { submissionId: data.id, note: data.note ?? null });
    return { ok: true, kycStatus };
  });
