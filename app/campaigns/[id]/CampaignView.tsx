"use client";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import GlowingEdgeCard from "@/components/GlowingEdgeCard";

interface HistoryEntry { at: string; type: string; [k: string]: unknown }
interface Invite {
  invite_id: string; creator_name: string; creator_email: string; campaign: string; deliverables: string; post_deadline: string;
  status: string; current_offer: number; agreed_fee: number | null; standard_fee: number; max_fee: number;
  reminder_sent: boolean; clarification_asked: boolean; counter_sent: boolean; opted_out: boolean; history: HistoryEntry[];
}
interface View {
  campaign_id: string; status: string; now: string; deadline_at: string; test_mode: boolean; complete: boolean; summary_sent: boolean; invitations: Invite[];
}
interface Mail { id: number; invite_id: string | null; type: string; to: string; subject: string; body: string; sent_at: string }
interface Summary { complete: boolean; lines: string[]; text: string; sent: boolean }

/** App card: glowing-edge card painted with the app theme. Only the first panel plays the intro sweep. */
function Panel({ children, intro = false }: { children: ReactNode; intro?: boolean }) {
  return (
    <GlowingEdgeCard surface intro={intro} className="gec-card">
      <div className="gec-pad">{children}</div>
    </GlowingEdgeCard>
  );
}

const fmt = (iso: string) => new Date(iso).toLocaleString();
const inr = (n: number | null) => (n === null ? "-" : `INR ${n}`);

async function getJson(url: string) {
  const res = await fetch(url, { cache: "no-store" });
  const data = await res.json().catch(() => ({ ok: false, error: `Unexpected response (${res.status}).` }));
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data;
}

export default function CampaignView({ id }: { id: string }) {
  const [view, setView] = useState<View | null>(null);
  const [mails, setMails] = useState<Mail[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState("");
  const [text, setText] = useState("");
  const [minutes, setMinutes] = useState("30");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      const [v, m, s] = await Promise.all([getJson(`/api/campaigns/${id}`), getJson(`/api/campaigns/${id}/emails`), getJson(`/api/campaigns/${id}/summary`)]);
      setView(v); setMails(m.emails); setSummary(s); setError("");
      setSelected((cur) => cur || v.invitations[0]?.invite_id || "");
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);

  useEffect(() => {
    void load();
    const t = setInterval(() => { if (!document.hidden) void load(); }, 4000);
    return () => clearInterval(t);
  }, [load]);

  async function post(url: string, body: unknown) {
    setBusy(true); setNotice("");
    try {
      const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
      await load();
      return data;
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function simulate() {
    if (!selected || !text.trim()) return;
    const data = await post(`/api/campaigns/${id}/replies`, { invite_id: selected, body: text });
    if (data) { setNotice(data.note ?? `${data.invite_id}: ${data.action_taken.replaceAll("_", " ")} → ${data.status}`); setText(""); }
  }
  async function advance() {
    const data = await post(`/api/campaigns/${id}/advance-time`, { minutes: Number(minutes) });
    if (data) setNotice(`Clock moved forward ${data.advanced_minutes} min. Reminders sent: ${data.reminders_sent}. Moved to NO_RESPONSE: ${data.moved_to_no_response}.`);
  }

  const sel = view?.invitations.find((i) => i.invite_id === selected);
  const thread = useMemo(() => {
    if (!sel) return [];
    const out: { at: string; dir: "out" | "in"; subject?: string; body: string; meta: string }[] = [];
    for (const m of mails.filter((m) => m.invite_id === sel.invite_id)) {
      out.push({ at: m.sent_at, dir: "out", subject: m.subject, body: m.body, meta: `To ${m.to} · ${m.type}` });
    }
    for (const h of sel.history) {
      if (h.type === "reply_received") out.push({ at: h.at, dir: "in", body: String(h.body ?? ""), meta: `From ${sel.creator_name} (creator reply)` });
    }
    return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.dir === "in" ? -1 : 1));
  }, [mails, sel]);

  if (error && !view) {
    return (
      <>
        <h1>Campaign</h1>
        <div className="alert bad" role="alert">{error}</div>
        <a className="btn secondary" href="/">Back to upload</a>
      </>
    );
  }
  if (!view) return <p className="muted">Loading…</p>;
  const open = view.invitations.filter((i) => !["CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"].includes(i.status)).length;

  return (
    <>
      <h1>Campaign {view.campaign_id.slice(0, 8)}</h1>
      <p className="lead">
        {view.complete ? "Every invitation has a final outcome." : `${open} of ${view.invitations.length} invitation(s) still open.`}{" "}
        <span className="small">Deadline {fmt(view.deadline_at)} · clock {fmt(view.now)}</span>
      </p>
      {error && <div className="alert warn">{error}</div>}

      <Panel intro>
        <h2>Invitations</h2>
        <div className="tablewrap">
          <table>
            <thead><tr><th>Invite</th><th>Creator</th><th>Status</th><th>Current offer</th><th>Agreed fee</th><th>Flags</th></tr></thead>
            <tbody>
              {view.invitations.map((i) => (
                <tr key={i.invite_id} className={`click${i.invite_id === selected ? " sel" : ""}`} onClick={() => setSelected(i.invite_id)}>
                  <td><strong>{i.invite_id}</strong></td>
                  <td>{i.creator_name}<div className="small muted">{i.creator_email}</div></td>
                  <td><span className={`badge b-${i.status}`}>{i.status}</span></td>
                  <td>{inr(i.current_offer)}</td>
                  <td>{inr(i.agreed_fee)}</td>
                  <td><div className="chips">
                    {i.reminder_sent && <span className="chip">reminded</span>}
                    {i.clarification_asked && <span className="chip">clarified</span>}
                    {i.counter_sent && <span className="chip">countered</span>}
                    {i.opted_out && <span className="chip">opted out</span>}
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <div className="grid2">
        <Panel intro={false}>
          <h2>Email thread {sel ? `· ${sel.invite_id}` : ""}</h2>
          {sel && <p className="small muted">{sel.campaign} · {sel.deliverables} · post by {sel.post_deadline || "n/a"}</p>}
          <div className="stack" aria-live="polite">
            {thread.length === 0 && <p className="muted">No messages yet.</p>}
            {thread.map((m, i) => (
              <div key={i} className={`msg ${m.dir}`}>
                <div className="meta">{fmt(m.at)} · {m.meta}</div>
                {m.subject && <div className="subj">{m.subject}</div>}
                <pre>{m.body}</pre>
              </div>
            ))}
          </div>
        </Panel>

        <div className="stack">
          <Panel intro={false}>
            <h2>Simulate creator reply</h2>
            <div className="stack">
              <div className="row">
                <label htmlFor="inv">Invitation</label>
                <select id="inv" value={selected} onChange={(e) => setSelected(e.target.value)}>
                  {view.invitations.map((i) => <option key={i.invite_id} value={i.invite_id}>{i.invite_id} · {i.creator_name}</option>)}
                </select>
              </div>
              <textarea aria-label="Creator reply" placeholder='e.g. "Can we do 12,000?"' value={text} onChange={(e) => setText(e.target.value)} />
              <div className="row">
                <button onClick={simulate} disabled={busy || !text.trim() || !selected}>Send reply</button>
                <button className="secondary" onClick={() => setText("Yes, happy to do it")}>Yes</button>
                <button className="secondary" onClick={() => setText("Can we do 12,000?")}>12,000?</button>
                <button className="secondary" onClick={() => setText("I want 18k")}>18k</button>
                <button className="secondary" onClick={() => setText("Yes but I want exclusivity")}>Exclusivity</button>
                <button className="secondary" onClick={() => setText("Please stop emailing me")}>Opt out</button>
              </div>
              {notice && <div className="alert ok" role="status">{notice}</div>}
            </div>
          </Panel>

          {view.test_mode && (
            <Panel intro={false}>
              <h2>Advance time <span className="chip">TEST_MODE</span></h2>
              <div className="row">
                <input aria-label="Minutes" type="number" min={1} value={minutes} onChange={(e) => setMinutes(e.target.value)} style={{ width: 90 }} />
                <span>minutes</span>
                <button onClick={advance} disabled={busy || !(Number(minutes) > 0)}>Advance time</button>
              </div>
              <p className="small muted" style={{ marginBottom: 0 }}>Reminder after 30 min, NO_RESPONSE 30 min later, everything forced final at 120 min.</p>
            </Panel>
          )}

          <Panel intro={false}>
            <h2>Summary</h2>
            {summary?.complete ? (
              <>
                <pre className="summary" data-testid="summary">{summary.text}</pre>
                <p className="small muted" style={{ marginBottom: 0 }}>{summary.sent ? "Emailed to the manager (once)." : "Ready to send."}</p>
              </>
            ) : (
              <p className="muted" style={{ margin: 0 }}>The summary is sent automatically, once, when every invitation has a final outcome.</p>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
