import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { AdminShell } from "@/components/admin/AdminShell";
import { PageHeader } from "@/components/admin/primitives";
import { Button } from "@/components/ui/button";
import { dateTime } from "@/lib/format";
import { getKycImages, listKycSubmissions, reviewKyc, type KycRow } from "@/lib/kyc.functions";

export const Route = createFileRoute("/kyc-review")({
  head: () => ({ meta: [{ title: "KYC Review — CBS Core Ledger" }, { name: "description", content: "Review e-KYC submissions." }] }),
  component: KycReviewPage,
});

function KycReviewPage() {
  const list = useServerFn(listKycSubmissions);
  const { data, isLoading, error } = useQuery({ queryKey: ["kyc"], queryFn: () => list() });
  const [selected, setSelected] = useState<KycRow | null>(null);
  return (
    <AdminShell>
      <PageHeader title="KYC Review" subtitle="Face-match results from the wallet's e-KYC. Submissions that did not auto-verify wait here for manual review." />
      {error ? <p className="text-sm text-destructive">{error instanceof Error ? error.message : "Could not load submissions."}</p> : null}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_480px]">
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left text-xs uppercase text-muted-foreground">
              <tr><th className="p-2">Submitted</th><th className="p-2">User</th><th className="p-2">Face match</th><th className="p-2">Review</th><th className="p-2">KYC</th></tr>
            </thead>
            <tbody>
              {isLoading ? <tr><td className="p-3 text-muted-foreground" colSpan={5}>Loading…</td></tr> : null}
              {data?.length === 0 ? <tr><td className="p-3 text-muted-foreground" colSpan={5}>No submissions yet.</td></tr> : null}
              {data?.map((r) => (
                <tr key={r.id} onClick={() => setSelected(r)} className={`cursor-pointer border-t border-border hover:bg-muted/30 ${selected?.id === r.id ? "bg-muted/40" : ""}`}>
                  <td className="p-2">{dateTime(r.created_at)}</td>
                  <td className="p-2"><div className="font-medium">{r.full_name}</div><div className="figure text-xs text-muted-foreground">{r.user_code}</div></td>
                  <td className="p-2">{r.face_match === null ? "Not checked" : r.face_match ? "Same person" : "No match"}{r.face_confidence ? ` · ${Math.round(Number(r.face_confidence) * 100)}%` : ""}</td>
                  <td className="p-2">{r.review_status}</td>
                  <td className="p-2">{r.kyc_status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {selected ? <Detail row={selected} onDone={() => setSelected(null)} /> : <p className="text-sm text-muted-foreground">Select a submission to view its images.</p>}
      </div>
    </AdminShell>
  );
}

function Detail({ row, onDone }: { row: KycRow; onDone: () => void }) {
  const images = useServerFn(getKycImages);
  const review = useServerFn(reviewKyc);
  const qc = useQueryClient();
  const [note, setNote] = useState("");
  const { data, isLoading } = useQuery({ queryKey: ["kyc-images", row.id], queryFn: () => images({ data: { id: row.id } }) });
  const m = useMutation({
    mutationFn: (decision: "APPROVED" | "REJECTED") => review({ data: { id: row.id, decision, ...(note ? { note } : {}) } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["kyc"] }); onDone(); },
  });
  const pics = [["Front IC", data?.icFront], ["Back IC", data?.icBack], ["Selfie with IC", data?.selfie]] as const;
  return (
    <div className="space-y-3 rounded-md border border-border p-4">
      <div><p className="font-medium">{row.full_name}</p><p className="text-xs text-muted-foreground">IC: {row.ic_number ?? "—"} · Images kept until {dateTime(row.images_expire_at)}</p></div>
      {row.face_reason ? <p className="text-sm">Face check: {row.face_reason}</p> : null}
      <div className="grid grid-cols-3 gap-2">
        {pics.map(([label, src]) => (
          <figure key={label} className="space-y-1">
            {src ? <a href={src} target="_blank" rel="noreferrer"><img src={src} alt={label} className="aspect-[3/4] w-full rounded border border-border object-cover" /></a>
                 : <div className="flex aspect-[3/4] items-center justify-center rounded border border-border text-xs text-muted-foreground">{isLoading ? "Loading…" : "Removed"}</div>}
            <figcaption className="text-xs text-muted-foreground">{label}</figcaption>
          </figure>
        ))}
      </div>
      <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="Review note (optional)" className="w-full rounded-md border border-border bg-background p-2 text-sm" />
      {m.error ? <p className="text-sm text-destructive">{m.error instanceof Error ? m.error.message : "Could not save."}</p> : null}
      <div className="flex gap-2">
        <Button disabled={m.isPending} onClick={() => m.mutate("APPROVED")}>Approve · Verified</Button>
        <Button variant="destructive" disabled={m.isPending} onClick={() => m.mutate("REJECTED")}>Reject · Unverified</Button>
      </div>
    </div>
  );
}
