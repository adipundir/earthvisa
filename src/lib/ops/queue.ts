import type { ApplicationState } from "@/lib/filing/store";

// The console's queue tabs, and the state vocabulary the API validates.

export const APPLICATION_STATES: ApplicationState[] = [
  "draft", "collecting", "ready", "submitted", "in_progress",
  "blocked", "approved", "refused", "outcome_unknown", "withdrawn",
];

export const QUEUE_TABS = [
  { id: "ready", label: "Needs filing", states: ["ready"] },
  { id: "filed", label: "Filed", states: ["submitted", "in_progress"] },
  { id: "blocked", label: "Waiting on applicant", states: ["blocked"] },
  { id: "decided", label: "Decided", states: ["approved", "refused", "outcome_unknown", "withdrawn"] },
] as const satisfies readonly { id: string; label: string; states: readonly ApplicationState[] }[];

export type QueueTabId = (typeof QUEUE_TABS)[number]["id"] | "enquiries";

export const STATE_LABEL: Record<ApplicationState, string> = {
  draft: "Draft",
  collecting: "Collecting",
  ready: "Needs filing",
  submitted: "Filed",
  in_progress: "With government",
  blocked: "Waiting on applicant",
  approved: "Approved",
  refused: "Refused",
  outcome_unknown: "Outcome unknown",
  withdrawn: "Withdrawn",
};
