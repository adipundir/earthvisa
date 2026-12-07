"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

// Decision + outcome document, in one control.
//
// Order matters: the decision is recorded FIRST, then the document. The app
// learns "approved" from the transition and "your visa is ready" from the
// document; doing it the other way round would announce a download before the
// decision it belongs to. If the upload fails after the decision, the
// "Add a document" control on the decided application retries it.
//
// Bytes go to the server (content route), which forwards them to storage: a
// browser PUT straight to the bucket would need a CORS policy on the bucket
// that holds every passport scan.

type Mode = "approve" | "refuse" | "add";

const KINDS = [
  { value: "visa", label: "Visa" },
  { value: "refusal_letter", label: "Refusal letter" },
  { value: "receipt", label: "Receipt" },
  { value: "other", label: "Other" },
];

const btn =
  "inline-flex h-8 items-center justify-center rounded-lg border border-hair-strong bg-surface px-3 text-[13px] font-semibold text-ink hover:bg-paper-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50";
const btnPrimary =
  "inline-flex h-8 items-center justify-center rounded-lg bg-accent px-3 text-[13px] font-semibold text-white hover:bg-accent-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50";

async function call(url: string, init: RequestInit): Promise<Record<string, unknown>> {
  const res = await fetch(url, { ...init, credentials: "same-origin" });
  if (res.status === 204) return {};
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(typeof body.error === "string" ? body.error : `Request failed (${res.status}).`);
  return body;
}

export default function OutcomeUpload({
  applicationId,
  mode,
  primary = false,
}: {
  applicationId: string;
  mode: Mode;
  primary?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const base = `/api/ops/applications/${applicationId}`;

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const file = fd.get("file");
    const picked = file instanceof File && file.size > 0 ? file : null;
    const note = String(fd.get("note") ?? "").trim();
    const kind = mode === "approve" ? "visa" : mode === "refuse" ? "refusal_letter" : String(fd.get("kind"));
    if (mode !== "refuse" && !picked) {
      setError("Choose the file first.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (mode !== "add") {
        await call(`${base}/transition`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ to: mode === "approve" ? "approved" : "refused", note: note || undefined }),
        });
      }
      if (picked) {
        const created = await call(`${base}/outcome-documents`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ kind, filename: picked.name, contentType: picked.type, byteSize: picked.size }),
        });
        const doc = created.document;
        const docId = doc && typeof doc === "object" && "id" in doc && typeof doc.id === "string" ? doc.id : null;
        if (!docId) throw new Error("The server did not return the new document.");
        await call(`${base}/outcome-documents/${docId}/content`, { method: "PUT", body: picked });
        await call(`${base}/outcome-documents/${docId}/complete`, { method: "POST" });
      }
      router.push(`/ops/applications/${applicationId}?done=${mode === "add" ? "document" : mode}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  const fileLabel = mode === "approve" ? "Visa PDF" : mode === "refuse" ? "Refusal letter (optional)" : "File";
  const submit = mode === "approve" ? "Approve and upload" : mode === "refuse" ? "Record refusal" : "Upload";

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-2">
      {mode === "add" && (
        <label className="flex flex-col gap-1">
          <span className="text-[12px] font-semibold text-ink-2">Kind</span>
          <select name="kind" className="h-8 rounded-lg border border-hair-strong bg-surface px-2 text-[13px]" defaultValue="visa">
            {KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
          </select>
        </label>
      )}
      <label className="flex flex-col gap-1">
        <span className="text-[12px] font-semibold text-ink-2">{fileLabel}</span>
        <input
          type="file" name="file" accept="application/pdf,image/jpeg,image/png" required={mode !== "refuse"}
          className="text-[13px] file:mr-2 file:h-8 file:rounded-lg file:border file:border-hair-strong file:bg-surface file:px-3 file:text-[13px] file:font-semibold"
        />
      </label>
      {mode !== "add" && (
        <label className="flex flex-col gap-1">
          <span className="text-[12px] font-semibold text-ink-2">Note (the applicant can see this)</span>
          <input name="note" maxLength={2000} className="h-8 rounded-lg border border-hair-strong bg-surface px-2.5 text-[13px]" />
        </label>
      )}
      {error && <p role="alert" className="text-[13px] text-[var(--change)]">{error}</p>}
      <div>
        <button type="submit" disabled={busy} className={primary ? btnPrimary : btn}>
          {busy ? "Working" : submit}
        </button>
      </div>
    </form>
  );
}
