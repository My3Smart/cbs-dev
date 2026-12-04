import { z } from "zod";
import { tx, one, ensureWallet, postTransaction, makeReference } from "./mysql.server";
import { ApiError, childForCard } from "./dependent-transfer.server";

export const posPayBody = z.object({
  cardUid: z.string().trim().min(4).max(64),
  amount: z.number().positive().max(10000),
  currency: z.string().trim().length(3).default("MYR"),
  note: z.string().trim().max(255).optional(),
  idempotencyKey: z.string().trim().min(6).max(120),
});

/** Merchant wallet for a merchant id (creates the wallet if missing). */
export async function merchantWallet(merchantId: string) {
  return tx(async (conn) => {
    const m = await one<{ id: string; merchant_code: string; business_name: string; status: string }>(
      "SELECT id, merchant_code, business_name, status FROM merchants WHERE id = ?", [merchantId], conn);
    if (!m) throw new ApiError(404, "MERCHANT_NOT_FOUND", "Merchant not found.");
    const p = await one<{ id: string }>(
      "SELECT id FROM parties WHERE merchant_id = ? AND party_type = 'MERCHANT' LIMIT 1", [merchantId], conn);
    if (!p) throw new ApiError(404, "PARTY_NOT_FOUND", "Merchant account holder not found.");
    const w = await ensureWallet(conn, p.id);
    const row = await one<{ wallet_number: string; currency: string; available_balance: string; pending_balance: string; held_balance: string; status: string; updated_at: Date | string }>(
      "SELECT wallet_number, currency, available_balance, pending_balance, held_balance, status, updated_at FROM wallets WHERE id = ?",
      [w.wallet.id], conn);
    return { merchant: m, wallet: row! };
  });
}

/** Dependent taps card at a merchant: DEBIT dependent wallet, CREDIT merchant wallet (sealed into the hash chain by postTransaction). */
export async function payMerchantByCard(merchantId: string, input: z.infer<typeof posPayBody>) {
  const childId = await childForCard(input.cardUid);
  return tx(async (conn) => {
    const m = await one<{ id: string; merchant_code: string; business_name: string; status: string; organization_id: string }>(
      "SELECT id, merchant_code, business_name, status, organization_id FROM merchants WHERE id = ?", [merchantId], conn);
    if (!m) throw new ApiError(404, "MERCHANT_NOT_FOUND", "Merchant not found.");
    if (m.status !== "ACTIVE") throw new ApiError(403, "MERCHANT_INACTIVE", "Merchant account is not active.");
    const child = await one<{ full_name: string; status: string }>("SELECT full_name, status FROM users WHERE id = ?", [childId], conn);
    if (!child) throw new ApiError(404, "CHILD_NOT_FOUND", "Dependent not found.");
    if (child.status !== "ACTIVE") throw new ApiError(403, "CHILD_INACTIVE", "Dependent account is not active.");

    const cp = await one<{ id: string }>("SELECT id FROM parties WHERE user_id = ? AND party_type = 'USER' LIMIT 1", [childId], conn);
    const mp = await one<{ id: string }>("SELECT id FROM parties WHERE merchant_id = ? AND party_type = 'MERCHANT' LIMIT 1", [merchantId], conn);
    if (!cp || !mp) throw new ApiError(404, "PARTY_NOT_FOUND", "Account holder not found.");
    const from = await ensureWallet(conn, cp.id);
    const to = await ensureWallet(conn, mp.id);

    const ids = [from.wallet.id, to.wallet.id].sort();
    await conn.query("SELECT id FROM wallets WHERE id IN (?, ?) ORDER BY id FOR UPDATE", ids);
    const fw = await one<{ available_balance: string; currency: string; status: string }>(
      "SELECT available_balance, currency, status FROM wallets WHERE id = ?", [from.wallet.id], conn);
    const tw = await one<{ currency: string; status: string }>(
      "SELECT currency, status FROM wallets WHERE id = ?", [to.wallet.id], conn);
    if (fw!.status !== "ACTIVE" || tw!.status !== "ACTIVE") throw new ApiError(403, "WALLET_INACTIVE", "One of the wallets is not active.");
    if (fw!.currency !== input.currency.toUpperCase() || tw!.currency !== fw!.currency)
      throw new ApiError(400, "CURRENCY_MISMATCH", "Merchant and card currencies must match.");

    const existing = await one<{ reference: string }>("SELECT reference FROM transactions WHERE idempotency_key = ?", [input.idempotencyKey], conn);
    if (!existing && Number(fw!.available_balance) < input.amount)
      throw new ApiError(422, "INSUFFICIENT_FUNDS", `Insufficient balance. Available: ${fw!.currency} ${Number(fw!.available_balance).toFixed(2)}`);

    const reference = existing?.reference ?? makeReference("POS");
    const transactionId = await postTransaction(conn, {
      reference,
      transactionType: "MERCHANT_PAYMENT",
      description: input.note || `Card payment at ${m.business_name}`,
      currency: fw!.currency,
      organizationId: m.organization_id ?? null,
      idempotencyKey: input.idempotencyKey,
      entries: [
        { ledger_account_id: from.ledgerAccountId, direction: "DEBIT", amount: input.amount },
        { ledger_account_id: to.ledgerAccountId, direction: "CREDIT", amount: input.amount },
      ],
    });
    if (!existing) {
      await conn.query(
        `INSERT INTO transfers (transaction_id, from_wallet_id, to_wallet_id, amount, currency, status, reference, note)
         VALUES (?, ?, ?, ?, ?, 'POSTED', ?, ?)`,
        [transactionId, from.wallet.id, to.wallet.id, input.amount, fw!.currency, reference, input.note ?? null]);
      await conn.query(
        "INSERT INTO audit_logs (action, entity_type, entity_id, metadata) VALUES ('MERCHANT_PAYMENT', 'transfers', ?, ?)",
        [transactionId, JSON.stringify({ reference, amount: input.amount, merchant: merchantId, child: childId, cardUid: input.cardUid.toUpperCase() })],
      ).catch(() => undefined);
    }
    const bal = async (id: string) => Number((await one<{ b: string }>("SELECT available_balance AS b FROM wallets WHERE id = ?", [id], conn))!.b);
    const block = await one<{ block_height: number | null; block_hash: string | null }>(
      "SELECT block_height, block_hash FROM transactions WHERE id = ?", [transactionId], conn).catch(() => null);
    return {
      reference,
      status: "SETTLED",
      replayed: !!existing,
      amount: input.amount,
      currency: fw!.currency,
      blockHeight: block?.block_height ?? null,
      blockHash: block?.block_hash ?? null,
      card: { cardUid: input.cardUid.toUpperCase(), cardType: "NFC" },
      customer: { childId, childName: child.full_name, walletNumber: from.wallet.wallet_number, remainingBalance: await bal(from.wallet.id) },
      merchant: { merchantCode: m.merchant_code, businessName: m.business_name, walletNumber: to.wallet.wallet_number, newBalance: await bal(to.wallet.id) },
      note: input.note ?? null,
      timestamp: new Date().toISOString(),
    };
  });
}
