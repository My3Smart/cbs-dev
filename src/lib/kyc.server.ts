import { streamResponse, GatewayError } from "@lovable.dev/ai-gateway";
import { one, query, tx, newId, audit } from "./mysql.server";
import { decideKyc, type FaceMatchResult } from "./kyc-decision";

type Img = { mime: string; data: Buffer };

/* Creates the KYC table on databases imported before it existed. */
let ready: Promise<void> | null = null;
export function ensureKycTables() {
  ready ??= query(`CREATE TABLE IF NOT EXISTS kyc_submissions (
      id CHAR(36) NOT NULL,
      user_id CHAR(36) NOT NULL,
      ic_number VARCHAR(40) NULL,
      ic_front MEDIUMBLOB NULL, ic_front_mime VARCHAR(40) NULL,
      ic_back MEDIUMBLOB NULL, ic_back_mime VARCHAR(40) NULL,
      selfie MEDIUMBLOB NULL, selfie_mime VARCHAR(40) NULL,
      face_match TINYINT(1) NULL,
      face_confidence DECIMAL(5,4) NULL,
      face_reason VARCHAR(500) NULL,
      review_status ENUM('AUTO_APPROVED','MANUAL_REVIEW','APPROVED','REJECTED') NOT NULL,
      reviewed_by CHAR(36) NULL, reviewed_at TIMESTAMP NULL, review_note VARCHAR(500) NULL,
      images_expire_at TIMESTAMP NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id), KEY kyc_user_idx (user_id), KEY kyc_status_idx (review_status),
      CONSTRAINT kyc_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB`).then(() => undefined).catch((e) => { ready = null; throw e; });
  return ready;
}

/** Images are kept for review only for a limited time, then wiped. */
export async function purgeExpiredKycImages() {
  await query(`UPDATE kyc_submissions SET ic_front = NULL, ic_back = NULL, selfie = NULL
                WHERE images_expire_at < NOW() AND (ic_front IS NOT NULL OR selfie IS NOT NULL OR ic_back IS NOT NULL)`);
}

const retentionDays = () => Math.max(1, Number(process.env["KYC_IMAGE_RETENTION_DAYS"] ?? 30) || 30);
const threshold = () => Math.min(1, Math.max(0.5, Number(process.env["KYC_FACE_MATCH_THRESHOLD"] ?? 0.85) || 0.85));

const PROMPT = `You are an e-KYC face verification engine for a Malaysian wallet.
Image 1 is the FRONT of a MyKad / identity card. Image 2 is a SELFIE of a person holding that card.
Decide if the face printed on the ID card photo and the live face in the selfie are the SAME person.
Be strict: different people, no visible face, a photo of a screen, heavy obstruction or unreadable images mean samePerson=false.
Return confidence from 0 to 1 and a short reason.`;

/** Compares the IC photo face with the selfie face. Returns null when the check cannot run. */
export async function compareFaces(front: Img, selfie: Img): Promise<FaceMatchResult | null> {
  if (!process.env["LOVABLE_API_KEY"]) return null;
  const url = (i: Img) => `data:${i.mime};base64,${i.data.toString("base64")}`;
  try {
    const stream = await streamResponse({
      model: "openai/gpt-6-astra",
      input: [{
        role: "user",
        content: [
          { type: "input_text", text: PROMPT },
          { type: "input_image", image_url: url(front), detail: "high" },
          { type: "input_image", image_url: url(selfie), detail: "high" },
        ],
      }],
      text: {
        format: {
          type: "json_schema", name: "face_match", strict: true,
          schema: {
            type: "object", additionalProperties: false,
            required: ["samePerson", "confidence", "reason"],
            properties: {
              samePerson: { type: "boolean" },
              confidence: { type: "number" },
              reason: { type: "string" },
            },
          },
        },
      },
    });
    let text = "";
    for await (const ev of stream) {
      if (ev.type === "response.output_text.delta") text += ev.delta;
    }
    const parsed = JSON.parse(text) as FaceMatchResult;
    return {
      samePerson: parsed.samePerson === true,
      confidence: Math.min(1, Math.max(0, Number(parsed.confidence) || 0)),
      reason: String(parsed.reason ?? "").slice(0, 500),
    };
  } catch (e) {
    console.error("KYC face check failed:", e instanceof GatewayError ? `${e.code} ${e.message}` : e);
    return null;
  }
}

export async function submitKyc(userId: string, icNumber: string | null, front: Img, back: Img, selfie: Img) {
  await ensureKycTables();
  const user = await one<{ id: string }>("SELECT id FROM users WHERE id = ?", [userId]);
  if (!user) throw new Error("User not found.");
  const match = await compareFaces(front, selfie);
  const decision = decideKyc(match, threshold());
  const id = await tx(async (conn) => {
    const id = await newId(conn);
    await conn.query(
      `INSERT INTO kyc_submissions (id, user_id, ic_number, ic_front, ic_front_mime, ic_back, ic_back_mime, selfie, selfie_mime,
         face_match, face_confidence, face_reason, review_status, images_expire_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL ? DAY))`,
      [id, userId, icNumber, front.data, front.mime, back.data, back.mime, selfie.data, selfie.mime,
       match ? (match.samePerson ? 1 : 0) : null, match?.confidence ?? null,
       match?.reason ?? "Automatic face check unavailable — sent for manual review.",
       decision.reviewStatus, retentionDays()],
    );
    await conn.query("UPDATE users SET kyc_status = ? WHERE id = ?", [decision.kycStatus, userId]);
    return id;
  });
  await audit(null, "KYC_SUBMITTED", "users", userId, { submissionId: id, ...decision, confidence: match?.confidence ?? null });
  return { submissionId: id, kycStatus: decision.kycStatus, reviewStatus: decision.reviewStatus,
           faceMatch: match ? { samePerson: match.samePerson, confidence: match.confidence } : null };
}

export async function latestKyc(userId: string) {
  await ensureKycTables();
  const row = await one<{ id: string; review_status: string; face_match: number | null; face_confidence: string | null; review_note: string | null; created_at: string }>(
    `SELECT id, review_status, face_match, face_confidence, review_note, created_at FROM kyc_submissions
      WHERE user_id = ? ORDER BY created_at DESC LIMIT 1`, [userId]);
  const u = await one<{ kyc_status: string }>("SELECT kyc_status FROM users WHERE id = ?", [userId]);
  return { kycStatus: u?.kyc_status ?? "UNVERIFIED", latestSubmission: row };
}
