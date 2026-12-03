// Pure (server-side, node:crypto) helpers for the SHA-256 hash-chained ledger ("blockchain ledger").
import { createHash } from "node:crypto";

export const GENESIS_HASH = "0".repeat(64);

export type ChainEntry = { ledger_account_id: string; direction: string; amount: string | number };
export type ChainBlockInput = {
  prevHash: string;
  height: number;
  id: string;
  reference: string;
  transactionType: string;
  amount: string | number;
  currency: string;
  entries: ChainEntry[];
};

const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const money = (v: string | number) => Number(v).toFixed(4);

/** Order-independent digest of a transaction's ledger lines. */
export function entriesDigest(entries: ChainEntry[]) {
  const lines = entries
    .map((e) => `${e.ledger_account_id}|${e.direction}|${money(e.amount)}`)
    .sort();
  return sha256(lines.join("\n"));
}

/** block_hash = SHA-256(prev_hash | height | id | reference | type | amount | currency | entries_digest) */
export function computeBlockHash(b: ChainBlockInput) {
  return sha256(
    [b.prevHash, b.height, b.id, b.reference, b.transactionType, money(b.amount), b.currency, entriesDigest(b.entries)].join("|"),
  );
}
