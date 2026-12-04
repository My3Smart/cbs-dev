import { createFileRoute } from "@tanstack/react-router";
import { authErrorResponse, CbsAuthError } from "@/lib/cbs-api.functions";
import { errorResponse } from "@/lib/dependent-transfer.server";
import { requireMerchant } from "@/lib/merchant-api.server";
import { merchantWallet } from "@/lib/merchant-pay.server";

export const Route = createFileRoute("/api/v1/merchants/me/balance")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const s = requireMerchant(request);
          const { merchant: m, wallet: w } = await merchantWallet(s.merchantId);
          return Response.json({
            success: true,
            merchant: { merchantId: m.id, merchantCode: m.merchant_code, businessName: m.business_name },
            wallet: {
              walletNumber: w.wallet_number, currency: w.currency,
              availableBalance: Number(w.available_balance),
              ledgerBalance: Number(w.available_balance) + Number(w.pending_balance) + Number(w.held_balance),
              status: w.status, updatedAt: new Date(w.updated_at).toISOString(),
            },
          }, { headers: { "Cache-Control": "no-store" } });
        } catch (e) {
          return e instanceof CbsAuthError ? authErrorResponse(e) : errorResponse(e);
        }
      },
    },
  },
});
