import { createFileRoute } from "@tanstack/react-router";
import { authErrorResponse, CbsAuthError } from "@/lib/cbs-api.functions";
import { errorResponse } from "@/lib/dependent-transfer.server";
import { requireMerchant } from "@/lib/merchant-api.server";
import { payMerchantByCard, posPayBody } from "@/lib/merchant-pay.server";

export const Route = createFileRoute("/api/v1/merchants/pos/pay")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const s = requireMerchant(request);
          const input = posPayBody.parse(await request.json());
          const transaction = await payMerchantByCard(s.merchantId, input);
          return Response.json({ success: true, transaction });
        } catch (e) {
          return e instanceof CbsAuthError ? authErrorResponse(e) : errorResponse(e);
        }
      },
    },
  },
});
