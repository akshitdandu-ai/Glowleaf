import GlowingEdgeCard from "@/components/GlowingEdgeCard";
import UploadForm from "./UploadForm";

export default function Home() {
  return (
    <>
      <h1>Upload a creator roster</h1>
      <p className="lead">
        Upload the campaign roster (.xlsx). Every invited creator is emailed, fees are negotiated within the approved limits, and you
        get one summary when every invitation has an outcome.
      </p>
      <GlowingEdgeCard surface className="gec-card">
        <div className="gec-pad">
          <div className="row" style={{ justifyContent: "space-between", marginBottom: 12 }}>
            <h2 style={{ margin: 0 }}>Roster file</h2>
            <a className="btn secondary" href="/Glowleaf_Input_Template.xlsx" download>Download template (.xlsx)</a>
          </div>
          <UploadForm />
        </div>
      </GlowingEdgeCard>
      <div className="card small muted">
        <strong style={{ color: "var(--ink)" }}>Template format.</strong> Sheet <code>Creators</code>: creator_id, name, email, niche, standard_fee,
        max_fee. Sheet <code>Invitations</code>: invite_id, creator_id, campaign, deliverables, post_deadline, manager_email. If anything is wrong,
        nothing is sent to creators and every problem is listed here and emailed to the manager.
      </div>
    </>
  );
}
