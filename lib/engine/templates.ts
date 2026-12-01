import type { EmailSpec, InviteCtx } from "./types";

/** Fees are always plain integers (no commas) so they are unambiguous for scripts and humans alike. */
const inr = (n: number) => `INR ${n}`;
const tag = (c: InviteCtx) => `[${c.invite_id}]`;
const first = (c: InviteCtx) => c.creator_name.split(/\s+/)[0] || c.creator_name;
const sign = "Warm regards,\nGlowleaf Skincare creator team";
const dl = (c: InviteCtx) => c.post_deadline || "(to be confirmed)";
const deliv = (c: InviteCtx) => c.deliverables || "(to be confirmed)";

const brief = (c: InviteCtx) =>
  `Campaign: ${c.campaign_name}\nDeliverables: ${deliv(c)}\nPost deadline: ${dl(c)}`;

export const templates = {
  invitation(c: InviteCtx, offer: number): EmailSpec {
    return {
      kind: "invitation",
      to: "creator",
      subject: `${tag(c)} Collaboration invite: ${c.campaign_name}`,
      fees: [offer],
      body:
        `Hi ${first(c)},\n\n` +
        `Glowleaf Skincare would love to work with you on our ${c.campaign_name} campaign.\n\n` +
        `${brief(c)}\nFee offered: ${inr(offer)}\n\n` +
        `Could you reply with a clear yes or no? Simply replying to this email is fine.\n\n${sign}\n\nRef: ${tag(c)}`,
    };
  },

  reminder(c: InviteCtx, offer: number): EmailSpec {
    return {
      kind: "reminder",
      to: "creator",
      subject: `${tag(c)} Reminder: ${c.campaign_name}`,
      fees: [offer],
      body:
        `Hi ${first(c)},\n\n` +
        `A quick reminder about our ${c.campaign_name} collaboration. We have not heard back yet.\n\n` +
        `${brief(c)}\nFee offered: ${inr(offer)}\n\n` +
        `Could you reply with a clear yes or no when you get a moment?\n\n${sign}\n\nRef: ${tag(c)}`,
    };
  },

  clarification(c: InviteCtx, offer: number): EmailSpec {
    return {
      kind: "clarification",
      to: "creator",
      subject: `${tag(c)} Quick question: ${c.campaign_name}`,
      fees: [offer],
      body:
        `Hi ${first(c)},\n\n` +
        `Thanks for your reply. We want to be sure we understand you correctly, so could you answer one question?\n\n` +
        `Would you like to go ahead with ${c.campaign_name} at ${inr(offer)}? A simple yes or no works, or tell us one specific fee you would be happy with.\n\n` +
        `${sign}\n\nRef: ${tag(c)}`,
    };
  },

  counter(c: InviteCtx, maxFee: number): EmailSpec {
    return {
      kind: "counter",
      to: "creator",
      subject: `${tag(c)} Updated offer: ${c.campaign_name}`,
      fees: [maxFee],
      body:
        `Hi ${first(c)},\n\n` +
        `Thank you for letting us know. We have checked, and the most we are able to offer for ${c.campaign_name} is ${inr(maxFee)}.\n\n` +
        `${brief(c)}\nFee offered: ${inr(maxFee)}\n\n` +
        `Would that work for you? Please reply with a clear yes or no.\n\n${sign}\n\nRef: ${tag(c)}`,
    };
  },

  confirmation(c: InviteCtx, fee: number): EmailSpec {
    return {
      kind: "confirmation",
      to: "creator",
      subject: `${tag(c)} Confirmed: ${c.campaign_name}`,
      fees: [fee],
      body:
        `Hi ${first(c)},\n\n` +
        `Wonderful, it's a deal! Here is what we have agreed:\n\n` +
        `${brief(c)}\nAgreed fee: ${inr(fee)}\n\n` +
        `We will be in touch with next steps shortly. Thank you!\n\n${sign}\n\nRef: ${tag(c)}`,
    };
  },

  /** Clear decline from the creator: short, polite thank-you. */
  declineClose(c: InviteCtx): EmailSpec {
    return {
      kind: "decline_close",
      to: "creator",
      subject: `${tag(c)} Thank you: ${c.campaign_name}`,
      fees: [],
      body:
        `Hi ${first(c)},\n\nThank you for letting us know and for considering ${c.campaign_name}. ` +
        `We understand and wish you all the best. We would love to work together another time.\n\n${sign}\n\nRef: ${tag(c)}`,
    };
  },

  /** Creator still wants more than we can pay after our one counter. Deliberately repeats no numbers. */
  politeNo(c: InviteCtx): EmailSpec {
    return {
      kind: "polite_no",
      to: "creator",
      subject: `${tag(c)} Update on ${c.campaign_name}`,
      fees: [],
      body:
        `Hi ${first(c)},\n\nThank you for your interest in ${c.campaign_name} and for your openness during our conversation. ` +
        `Unfortunately we are not able to go beyond the budget we have approved for this campaign, so we will not be able to proceed this time. ` +
        `We really appreciate your time and hope to collaborate on a future campaign.\n\n${sign}\n\nRef: ${tag(c)}`,
    };
  },

  /** Unclear twice is treated as no. */
  unclearClose(c: InviteCtx): EmailSpec {
    return {
      kind: "decline_close",
      to: "creator",
      subject: `${tag(c)} Closing this invitation: ${c.campaign_name}`,
      fees: [],
      body:
        `Hi ${first(c)},\n\nThank you for your replies about ${c.campaign_name}. Since we could not get a clear answer, ` +
        `we will close this invitation for now. If you would like to be considered for a future campaign, you are always welcome to get in touch.\n\n${sign}\n\nRef: ${tag(c)}`,
    };
  },

  /** Neutral: no commitment either way, no fee, no wording that accepts or refuses anything. */
  holding(c: InviteCtx): EmailSpec {
    return {
      kind: "holding",
      to: "creator",
      subject: `${tag(c)} Your reply about ${c.campaign_name}`,
      fees: [],
      body:
        `Hi ${first(c)},\n\nThank you for your reply about ${c.campaign_name}. ` +
        `Your message includes a point that needs the attention of our brand manager, who will get back to you personally.\n\n${sign}\n\nRef: ${tag(c)}`,
    };
  },

  escalation(c: InviteCtx, o: { request: string; verbatim: string; feeMentioned: number | null; note?: string }): EmailSpec {
    return {
      kind: "escalation",
      to: "manager",
      subject: `ESCALATION [${c.invite_id}]`,
      fees: [],
      body:
        `This invitation needs your decision. The system has neither agreed to nor refused the request.\n\n` +
        `Invitation: ${c.invite_id}\nCreator: ${c.creator_name} <${c.creator_email}>\nCampaign: ${c.campaign_name}\n` +
        `Deliverables: ${deliv(c)}\nRequest: ${o.request}\n` +
        `Fee mentioned by creator: ${o.feeMentioned === null ? "none" : inr(o.feeMentioned)}\n` +
        (o.note ? `Note: ${o.note}\n` : "") +
        `\nCreator's reply (verbatim):\n"""\n${o.verbatim}\n"""\n\n` +
        `The creator has been told you will get back to them personally.`,
    };
  },
};

export const SUMMARY_SUBJECT = "Creator outreach summary";
export const VALIDATION_SUBJECT = "Roster validation failed";
