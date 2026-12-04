import { createFileRoute } from "@tanstack/react-router";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { one } from "@/lib/mysql.server";
import { authErrorResponse, CbsAuthError, requireWalletApiClient } from "@/lib/cbs-api.functions";
import { createMerchantAccessToken, MERCHANT_TOKEN_TTL_SECONDS } from "@/lib/merchant-api.server";
import { merchantWallet } from "@/lib/merchant-pay.server";

const body = z.object({
  email: z.string().trim().email().max(255).optional(),
  merchantCode: z.string().trim().min(1).max(40).optional(),
  password: z.string().min(1).max(200),
}).refine((b) => b.email || b.merchantCode, { message: "Email or merchant code is required." });

type MerchantRow = { id: string; merchant_code: string; business_name: string; email: string | null; password_hash: string | null; status: string; organization_id: string | null };

export const Route = createFileRoute("/api/v1/merchants/auth/login")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          requireWalletApiClient(request);
          const parsed = body.safeParse(await request.json().catch(() => ({})));
          if (!parsed.success) return Response.json({ success: false, message: "Email or merchant code and password are required." }, { status: 400 });
          const b = parsed.data;
          const m = b.email
            ? await one<MerchantRow>("SELECT id, merchant_code, business_name, email, password_hash, status, organization_id FROM merchants WHERE LOWER(email) = ? LIMIT 1", [b.email.toLowerCase()])
            : await one<MerchantRow>("SELECT id, merchant_code, business_name, email, password_hash, status, organization_id FROM merchants WHERE merchant_code = ? LIMIT 1", [b.merchantCode]);
          if (!m || !m.password_hash || !(await bcrypt.compare(b.password, m.password_hash)))
            return Response.json({ success: false, message: "Wrong email or password." }, { status: 401 });
          if (m.status !== "ACTIVE") return Response.json({ success: false, message: "This merchant account is not active." }, { status: 403 });
          const w = await merchantWallet(m.id);
          const accessToken = createMerchantAccessToken({ merchantId: m.id, merchantCode: m.merchant_code, organizationId: m.organization_id });
          return Response.json({
            success: true, accessToken, tokenType: "Bearer", expiresIn: MERCHANT_TOKEN_TTL_SECONDS,
            merchant: { merchantId: m.id, merchantCode: m.merchant_code, businessName: m.business_name, email: m.email, status: m.status, walletNumber: w.wallet.wallet_number, currency: w.wallet.currency },
          });
        } catch (e) {
          if (e instanceof CbsAuthError) return authErrorResponse(e);
          console.error("Merchant login error:", e);
          return Response.json({ success: false, message: "Merchant login failed." }, { status: 500 });
        }
      },
    },
  },
});
