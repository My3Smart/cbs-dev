import type { PoolConnection } from "mysql2/promise";
import { computeBlockHash, GENESIS_HASH, type ChainEntry } from "./ledger-chain";

type TxnRow = {
  id: string;
  reference: string;
  transaction_type: string;
  amount: string;
  currency: string;
  block_height: number | null;
  prev_hash: string | null;
  block_hash: string | null;
};

async function entriesFor(conn: PoolConnection, id: string) {
  const [rows] = await conn.query(
    "SELECT ledger_account_id, direction, amount FROM ledger_entries WHERE transaction_id = ?",
    [id],
  );
  return rows as ChainEntry[];
}

/**
 * Append a posted transaction to the hash chain. Must run inside the same DB
 * transaction as the posting. The chain tip row is locked so blocks are sealed
 * strictly one after another. Already-sealed transactions are left untouched.
 */
export async function sealBlock(conn: PoolConnection, transactionId: string) {
  await conn.query("INSERT IGNORE INTO ledger_chain_state (id, tip_height, tip_hash) VALUES (1, 0, ?)", [GENESIS_HASH]);
  const [tipRows] = await conn.query("SELECT tip_height, tip_hash FROM ledger_chain_state WHERE id = 1 FOR UPDATE");
  const tip = (tipRows as { tip_height: number; tip_hash: string }[])[0]!;
  const [txRows] = await conn.query(
    "SELECT id, reference, transaction_type, amount, currency, block_height, prev_hash, block_hash FROM transactions WHERE id = ?",
    [transactionId],
  );
  const t = (txRows as TxnRow[])[0];
  if (!t || t.block_hash) return;
  const height = Number(tip.tip_height) + 1;
  const hash = computeBlockHash({
    prevHash: tip.tip_hash,
    height,
    id: t.id,
    reference: t.reference,
    transactionType: t.transaction_type,
    amount: t.amount,
    currency: t.currency,
    entries: await entriesFor(conn, t.id),
  });
  await conn.query("UPDATE transactions SET block_height = ?, prev_hash = ?, block_hash = ? WHERE id = ?", [
    height,
    tip.tip_hash,
    hash,
    t.id,
  ]);
  await conn.query("UPDATE ledger_chain_state SET tip_height = ?, tip_hash = ? WHERE id = 1", [height, hash]);
}

/** Seal every older transaction that has no block yet, oldest first. */
export async function sealPending(conn: PoolConnection) {
  const [rows] = await conn.query(
    "SELECT id FROM transactions WHERE block_hash IS NULL ORDER BY created_at ASC, id ASC",
  );
  for (const r of rows as { id: string }[]) await sealBlock(conn, r.id);
  return (rows as unknown[]).length;
}

export type ChainReport = {
  valid: boolean;
  blocks: number;
  unsealed: number;
  tipHash: string;
  anomalies: { height: number; reference: string; problem: string }[];
};

/** Walk the chain from block 1 and recompute every hash. */
export async function verifyChain(conn: PoolConnection): Promise<ChainReport> {
  const [rows] = await conn.query(
    `SELECT id, reference, transaction_type, amount, currency, block_height, prev_hash, block_hash
       FROM transactions WHERE block_hash IS NOT NULL ORDER BY block_height ASC`,
  );
  const [un] = await conn.query("SELECT COUNT(*) AS n FROM transactions WHERE block_hash IS NULL");
  const anomalies: ChainReport["anomalies"] = [];
  let prev = GENESIS_HASH;
  let expected = 1;
  for (const t of rows as TxnRow[]) {
    const h = Number(t.block_height);
    if (h !== expected) anomalies.push({ height: h, reference: t.reference, problem: `Expected block ${expected}` });
    if (t.prev_hash !== prev) anomalies.push({ height: h, reference: t.reference, problem: "Link to previous block broken" });
    const recomputed = computeBlockHash({
      prevHash: t.prev_hash ?? "",
      height: h,
      id: t.id,
      reference: t.reference,
      transactionType: t.transaction_type,
      amount: t.amount,
      currency: t.currency,
      entries: await entriesFor(conn, t.id),
    });
    if (recomputed !== t.block_hash) anomalies.push({ height: h, reference: t.reference, problem: "Data altered — hash mismatch" });
    prev = t.block_hash ?? "";
    expected = h + 1;
  }
  return {
    valid: anomalies.length === 0,
    blocks: (rows as unknown[]).length,
    unsealed: Number((un as { n: number }[])[0]?.n ?? 0),
    tipHash: prev,
    anomalies: anomalies.slice(0, 100),
  };
}
