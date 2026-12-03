import { createServerFn } from "@tanstack/react-start";

/** Staff: recompute and verify the whole ledger hash chain. */
export const verifyLedgerChain = createServerFn({ method: "POST" }).handler(async () => {
  const x = await import("./mysql.server");
  const c = await import("./ledger-chain.server");
  await x.requireStaff();
  return x.tx((conn) => c.verifyChain(conn));
});

/** Admin: seal older transactions posted before the chain existed. */
export const sealPendingBlocks = createServerFn({ method: "POST" }).handler(async () => {
  const x = await import("./mysql.server");
  const c = await import("./ledger-chain.server");
  await x.requireAdmin();
  const sealed = await x.tx((conn) => c.sealPending(conn));
  return { sealed };
});
