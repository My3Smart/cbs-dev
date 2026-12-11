import { createFileRoute } from "@tanstack/react-router";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { one, tx, newId, ensureWallet, ensurePasswordColumns, audit } from "@/lib/mysql.server";
import { authErrorResponse, CbsAuthError, createUserAccessToken, requireWalletApiClient } from "@/lib/cbs-api.functions";

const schema = z.object({
  fullName: z.string().trim().min(2).max(160),
  email: z.string().trim().toLowerCase().email().max(255),
  mobile: z.string().trim().min(6).max(40),
  password: z.string().min(8).max(200),
  organizationCode: z.string().trim().max(40).optional(),
  organizationId: z.string().uuid().optional(),
  clusterCode: z.string().trim().max(40).optional(),
  clusterId: z.string().uuid().optional(),
  userCode: z.string().trim().min(2).max(40).optional(),
}).refine((d) => d.organizationCode || d.organizationId, { message: "organizationCode or organizationId is required." });

const fail = (status: number, message: string) => Response.json({ success: false, message }, { status });

export const Route = createFileRoute("/api/v1/auth/register")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          requireWalletApiClient(request);
          const parsed = schema.safeParse(await request.json().catch(() => null));
          if (!parsed.success) return fail(400, parsed.error.issues[0]?.message ?? "Invalid request.");
          const d = parsed.data;

          const org = await one<{ id: string; status: string }>(
            "SELECT id, status FROM organizations WHERE id = ? OR code = ? LIMIT 1",
            [d.organizationId ?? "", d.organizationCode ?? ""]);
          if (!org || org.status !== "ACTIVE") return fail(404, "Organization not found or not active.");

          let clusterId: string | null = null;
          if (d.clusterId || d.clusterCode) {
            const c = await one<{ id: string }>(
              "SELECT id FROM clusters WHERE organization_id = ? AND (id = ? OR code = ?) LIMIT 1",
              [org.id, d.clusterId ?? "", d.clusterCode ?? ""]);
            if (!c) return fail(404, "Cluster not found in this organization.");
            clusterId = c.id;
          }

          if (await one("SELECT 1 AS x FROM users WHERE LOWER(email) = ? LIMIT 1", [d.email]))
            return fail(409, "This email is already registered.");
          if (d.userCode && (await one("SELECT 1 AS x FROM users WHERE user_code = ? LIMIT 1", [d.userCode])))
            return fail(409, "This user code is already taken.");

          await ensurePasswordColumns();
          const passwordHash = await bcrypt.hash(d.password, 10);

          const created = await tx(async (conn) => {
            const id = await newId(conn);
            const partyId = await newId(conn);
            const userCode = d.userCode ?? `USR-${id.replace(/-/g, "").slice(0, 10).toUpperCase()}`;
            await conn.query(
              `INSERT INTO users (id, organization_id, cluster_id, user_code, full_name, email, mobile, password_hash, kyc_status, status)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'UNVERIFIED', 'ACTIVE')`,
              [id, org.id, clusterId, userCode, d.fullName, d.email, d.mobile, passwordHash]);
            await conn.query(
              "INSERT INTO parties (id, user_id, organization_id, party_type, display_name, status) VALUES (?, ?, ?, 'USER', ?, 'ACTIVE')",
              [partyId, id, org.id, d.fullName]);
            const { wallet } = await ensureWallet(conn, partyId);
            return { id, userCode, walletNumber: wallet.wallet_number, currency: wallet.currency };
          });
          await audit(null, "USER_REGISTERED_VIA_API", "users", created.id, { userCode: created.userCode });

          const accessToken = createUserAccessToken({
            userId: created.id, userCode: created.userCode, organizationId: org.id, clusterId, walletNumber: created.walletNumber,
          });
          return Response.json({
            success: true, accessToken, tokenType: "Bearer",
            user: { userId: created.id, userCode: created.userCode, fullName: d.fullName, email: d.email, mobile: d.mobile,
              organizationId: org.id, clusterId, walletNumber: created.walletNumber, currency: created.currency, kycStatus: "UNVERIFIED" },
          }, { status: 201 });
        } catch (error) {
          if (error instanceof CbsAuthError) return authErrorResponse(error);
          console.error("CBS register error:", error);
          return fail(500, "Registration failed.");
        }
      },
    },
  },
});
