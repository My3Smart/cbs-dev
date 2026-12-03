import { describe, expect, it } from "vitest";
import { computeBlockHash, GENESIS_HASH } from "./ledger-chain";

const base = {
  prevHash: GENESIS_HASH, height: 1, id: "t1", reference: "TRF-1", transactionType: "TRANSFER",
  amount: "10.0000", currency: "MYR",
  entries: [
    { ledger_account_id: "a", direction: "DEBIT", amount: "10.0000" },
    { ledger_account_id: "b", direction: "CREDIT", amount: "10.0000" },
  ],
};

describe("ledger hash chain", () => {
  it("is deterministic and ignores entry order", () => {
    expect(computeBlockHash(base)).toBe(computeBlockHash({ ...base, amount: 10, entries: [...base.entries].reverse() }));
  });
  it("changes when an amount is tampered", () => {
    expect(computeBlockHash({ ...base, amount: "11.0000" })).not.toBe(computeBlockHash(base));
  });
  it("changes when the previous block hash changes", () => {
    expect(computeBlockHash({ ...base, prevHash: "1".repeat(64) })).not.toBe(computeBlockHash(base));
  });
});
