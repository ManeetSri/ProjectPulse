/**
 * Which column a card may be moved to, for each board. These only decide what the screen offers;
 * the database checks every change again. Pure, so the rules can be tested without a screen.
 */
import { BUG_TRANSITIONS, MILESTONE_STATUSES, PROJECT_STATUSES, REQUEST_TRANSITIONS } from "./constants";
import { canEdit, canManageProject, canp, canTransitionBug, editableTaskFields, isWritable, type Viewer } from "./permissions";
import type { Bug, ClientRequest, MeetingRequest, Task } from "./types";

type Column = { value: string };

export const taskTargets = (v: Viewer, t: Task, statuses: Column[]) => (canEdit(editableTaskFields(v, t), "status") ? statuses.map((s) => s.value).filter((s) => s !== t.status) : []);

/** On the board by person: who a task may be handed to. "" is nobody. */
export const assigneeTargets = (v: Viewer, t: Task, team: string[]) =>
  canEdit(editableTaskFields(v, t), "assignee_id") ? ["", ...team].filter((id) => id !== (t.assignee_id ?? "")) : [];

export const bugTargets = (v: Viewer, b: Bug) => (BUG_TRANSITIONS[b.status] ?? []).filter((s) => s !== b.status && canTransitionBug(v, b, s));

export const requestTargets = (v: Viewer, r: Pick<ClientRequest, "project_id" | "status">): string[] =>
  isWritable(v) && canp(v, r.project_id, "client_request.review") ? REQUEST_TRANSITIONS[r.status] ?? [] : [];

export const sprintTargets = (manages: boolean, status: string): string[] =>
  !manages ? [] : status === "planned" ? ["active"] : status === "active" ? ["planned", "completed"] : [];

/** The same steps the requirement's own panel offers. */
export function requirementTargets(status: string, { manage, approve }: { manage: boolean; approve: boolean }): string[] {
  const out: string[] = [];
  if (manage && status === "draft") out.push("proposed");
  if (approve && (status === "draft" || status === "proposed")) out.push("approved", "rejected");
  if (approve && status === "approved") out.push("done");
  const locked = status === "approved" || status === "done";
  if (locked ? approve : manage && status === "rejected") out.push("draft");
  return out;
}

/** A test case moves by recording a run, so there is no way back to "not run". */
export const testTargets = (execute: boolean, result: string | null): string[] => (execute ? ["failed", "blocked", "passed"].filter((r) => r !== result) : []);

export const milestoneTargets = (manages: boolean, status: string): string[] => (manages ? MILESTONE_STATUSES.map((s) => s.value).filter((s) => s !== status) : []);

export const projectTargets = (v: Viewer, p: { id: string; status: string }): string[] =>
  canManageProject(v, p.id) ? PROJECT_STATUSES.map((s) => s.value).filter((s) => s !== p.status) : [];

/** Mirrors answer_meeting_request: reviewers decide, the person who asked may accept a new time or withdraw. */
export function meetingRequestTargets(r: Pick<MeetingRequest, "status">, who: { reviews: boolean; mine: boolean }): string[] {
  if (r.status !== "pending" && r.status !== "alternative_proposed") return [];
  const proposed = r.status === "alternative_proposed";
  const out: string[] = [];
  if (who.reviews) out.push("scheduled", ...(proposed ? [] : ["alternative_proposed"]), "rejected");
  if (who.mine) out.push(...(proposed ? ["pending"] : []), "withdrawn");
  return out;
}
