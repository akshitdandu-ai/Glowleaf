"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";

interface Issue { sheet: string; row: number | null; message: string; field?: string }
interface Failure { error?: string; errors?: Issue[]; warnings?: Issue[] }

export default function UploadForm() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<Failure | null>(null);
  const [fileName, setFileName] = useState("");

  async function send(file: File) {
    setBusy(true); setFail(null); setFileName(file.name);
    try {
      const fd = new FormData();
      fd.set("file", file);
      const res = await fetch("/api/campaigns", { method: "POST", body: fd });
      const data = await res.json().catch(() => ({ error: `Unexpected response (${res.status}).` }));
      if (res.status === 201 && data.campaign_id) { router.push(`/campaigns/${data.campaign_id}`); return; }
      setFail(data);
    } catch {
      setFail({ error: "Could not reach the server. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <div
        className={`drop${over ? " over" : ""}`}
        role="button" tabIndex={0} aria-label="Choose or drop an .xlsx roster file"
        onClick={() => input.current?.click()}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); input.current?.click(); } }}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files?.[0]; if (f) void send(f); }}
      >
        <strong>{busy ? "Uploading and validating…" : "Drag and drop your roster here"}</strong>
        <small>{busy ? fileName : "or click to choose an .xlsx file"}</small>
        <input ref={input} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden
          data-testid="file-input"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void send(f); e.target.value = ""; }} />
      </div>

      {fail && (
        <div className="alert bad" role="alert">
          <strong>{fail.error ?? "The roster could not be processed."}</strong>
          {fail.errors && fail.errors.length > 0 && (
            <div className="tablewrap" style={{ marginTop: 10 }}>
              <table>
                <thead><tr><th>Sheet</th><th>Row</th><th>Problem</th></tr></thead>
                <tbody>
                  {fail.errors.map((e, i) => (
                    <tr key={i}><td>{e.sheet}</td><td>{e.row ?? "-"}</td><td>{e.message}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="small" style={{ marginTop: 8 }}>Fix the file and upload it again. Nothing was sent to any creator.</div>
        </div>
      )}
      {fail?.warnings && fail.warnings.length > 0 && (
        <div className="alert warn">
          <strong>Warnings (not blocking)</strong>
          <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
            {fail.warnings.map((w, i) => <li key={i}>{w.sheet}{w.row ? `, row ${w.row}` : ""}: {w.message}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}
