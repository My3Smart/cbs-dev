import { createFileRoute } from "@tanstack/react-router";
import { authErrorResponse, CbsAuthError, requireCbsUser } from "@/lib/cbs-api.functions";
import { latestKyc, submitKyc } from "@/lib/kyc.server";
import { parseImage } from "@/lib/kyc-decision";

const fail = (status: number, message: string) => Response.json({ success: false, message }, { status });

/** Reads the 3 images from JSON (base64 / data URL) or multipart form fields. */
async function readImages(request: Request) {
  const type = request.headers.get("content-type") ?? "";
  if (type.includes("multipart/form-data")) {
    const form = await request.formData();
    const file = async (k: string) => {
      const f = form.get(k);
      if (!f || typeof f === "string") throw new Error(`${k} is required.`);
      return `data:${f.type || "image/jpeg"};base64,${Buffer.from(await f.arrayBuffer()).toString("base64")}`;
    };
    const ic = form.get("icNumber");
    return { icFront: await file("icFront"), icBack: await file("icBack"), selfie: await file("selfie"),
             icNumber: typeof ic === "string" ? ic : null };
  }
  const b = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  return { icFront: b["icFront"], icBack: b["icBack"], selfie: b["selfie"],
           icNumber: typeof b["icNumber"] === "string" ? (b["icNumber"] as string) : null };
}

export const Route = createFileRoute("/api/v1/users/me/kyc")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const user = requireCbsUser(request);
          return Response.json({ success: true, ...(await latestKyc(user.userId)) });
        } catch (error) {
          if (error instanceof CbsAuthError) return authErrorResponse(error);
          console.error("KYC status error:", error);
          return fail(500, "Could not read KYC status.");
        }
      },
      POST: async ({ request }) => {
        let userId: string;
        try {
          userId = requireCbsUser(request).userId;
        } catch (error) {
          return authErrorResponse(error);
        }
        let imgs;
        try {
          const raw = await readImages(request);
          imgs = {
            front: parseImage(raw.icFront, "icFront"),
            back: parseImage(raw.icBack, "icBack"),
            selfie: parseImage(raw.selfie, "selfie"),
            icNumber: raw.icNumber?.trim().slice(0, 40) || null,
          };
        } catch (e) {
          return fail(400, e instanceof Error ? e.message : "Invalid images.");
        }
        try {
          const result = await submitKyc(userId, imgs.icNumber, imgs.front, imgs.back, imgs.selfie);
          return Response.json({
            success: true, ...result,
            message: result.kycStatus === "VERIFIED"
              ? "Identity verified."
              : "Face check did not pass automatically. Your documents are waiting for manual review.",
          });
        } catch (error) {
          console.error("KYC submit error:", error);
          return fail(500, "KYC submission failed.");
        }
      },
    },
  },
});
