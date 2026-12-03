import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { sealPendingBlocks, verifyLedgerChain } from "@/lib/ledger-chain.functions";

export function ChainVerifier() {
  const verify = useMutation({ mutationFn: useServerFn(verifyLedgerChain) });
  const seal = useMutation({
    mutationFn: useServerFn(sealPendingBlocks),
    onSuccess: () => verify.mutate(undefined),
  });
  const r = verify.data;
  const err = (verify.error ?? seal.error) as Error | null;

  return (
    <section className="space-y-3 rounded-md border border-border bg-card p-4">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 sm:flex sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 className="label-caps">Blockchain ledger integrity (SHA-256)</h2>
          <p className="text-xs text-muted-foreground">
            Every posted transaction is a block chained to the previous one by its hash. Any edit to old data breaks the chain.
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          <button
            className="rounded-md border border-border px-3 py-1.5 text-xs"
            disabled={seal.isPending}
            onClick={() => seal.mutate(undefined)}
          >
            {seal.isPending ? "Sealing…" : "Seal older transactions"}
          </button>
          <button
            className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground"
            disabled={verify.isPending}
            onClick={() => verify.mutate(undefined)}
          >
            {verify.isPending ? "Verifying…" : "Verify ledger blockchain"}
          </button>
        </div>
      </div>
      {err && <p className="text-xs text-debit">{err.message}</p>}
      {seal.data && <p className="text-xs text-muted-foreground">Sealed {seal.data.sealed} older transaction(s).</p>}
      {r && (
        <div className="space-y-2 text-xs">
          <p className={r.valid ? "font-medium text-credit" : "font-medium text-debit"}>
            {r.valid
              ? `Chain valid — ${r.blocks} blocks verified, 0 anomalies`
              : `Chain BROKEN — ${r.anomalies.length} anomalies found`}
            {r.unsealed > 0 && ` · ${r.unsealed} transaction(s) not yet sealed`}
          </p>
          <p className="figure break-all text-muted-foreground">Tip hash: {r.tipHash}</p>
          {r.anomalies.length > 0 && (
            <ul className="space-y-1">
              {r.anomalies.map((a, i) => (
                <li key={i} className="figure text-debit">
                  Block {a.height} · {a.reference}: {a.problem}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
