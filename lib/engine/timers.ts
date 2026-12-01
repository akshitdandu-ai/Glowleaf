import { addMinutes } from "../clock";
import { isFinal, type InviteState } from "./types";

export interface TimerConfig {
  reminder_after_min: number;
  no_response_after_min: number;
}

export type TimerEvent =
  | { type: "reminder"; at: Date }
  | { type: "no_response"; at: Date; forced: boolean };

/**
 * Pure timer logic. Replays the timeline up to `now` and returns the events that are due, in order,
 * each stamped with the moment it logically happened (so advancing the clock 60 minutes in one go
 * behaves exactly like two 30-minute steps: one reminder, then NO_RESPONSE).
 *
 *   INVITED / AWAITING_CLARIFICATION / COUNTERED, no reply:
 *     reminder_after_min after our last outbound email  -> ONE reminder
 *     no_response_after_min after the reminder           -> NO_RESPONSE
 *   At the campaign deadline any non-final invitation is forced to NO_RESPONSE.
 */
export function dueTimerEvents(state: InviteState, now: Date, deadline: Date, cfg: TimerConfig): TimerEvent[] {
  const events: TimerEvent[] = [];
  if (isFinal(state.status) || state.opted_out) return events;

  let reminderSent = state.reminder_sent;
  let reminderAt = state.reminder_at;

  if (!reminderSent) {
    const reminderDue = addMinutes(state.last_outbound_at, cfg.reminder_after_min);
    if (reminderDue < deadline && now >= reminderDue) {
      events.push({ type: "reminder", at: reminderDue });
      reminderSent = true;
      reminderAt = reminderDue;
    }
  }

  const naturalEnd = reminderSent && reminderAt ? addMinutes(reminderAt, cfg.no_response_after_min) : null;
  const end = naturalEnd && naturalEnd < deadline ? naturalEnd : deadline;
  if (now >= end) {
    events.push({ type: "no_response", at: end, forced: end.getTime() === deadline.getTime() });
  }
  return events;
}
