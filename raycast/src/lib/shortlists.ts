import { Color, LaunchType, launchCommand } from "@raycast/api";
import path from "node:path";
import { motif } from "./cli";
import type { Shortlist, ShortlistItem } from "./types";

/** Proposals and your own shortlists. Choices an agent made alone are listed apart, as agent picks. */
export const LIST_PROPOSALS = ["shortlist", "list", "--proposals", "--limit", "100"];
export const LIST_WAITING = ["shortlist", "list", "--proposals", "--status", "pending", "--limit", "20"];
export const LIST_AGENT_PICKS = ["shortlist", "list", "--agent", "--limit", "100"];

const noteArgs = (note: string) => (note ? [`--note=${note}`] : []);

export async function pick(shortlist: Shortlist, item: ShortlistItem, note = ""): Promise<Shortlist> {
  return decide(["shortlist", "pick", String(shortlist.id), String(item.position), ...noteArgs(note)]);
}

export async function reject(shortlist: Shortlist, note = ""): Promise<Shortlist> {
  return decide(["shortlist", "reject", String(shortlist.id), ...noteArgs(note)]);
}

export async function remove(shortlist: Shortlist): Promise<void> {
  await decide(["shortlist", "remove", String(shortlist.id)]);
}

async function decide<T>(args: string[]): Promise<T> {
  const result = await motif<T>(args);
  // Update the count in the menu bar now, not at its next refresh. This fails when that command is off, which is fine.
  launchCommand({ name: "waiting-shortlists", type: LaunchType.Background }).catch(() => {});
  return result;
}

export const titleOf = (shortlist: Shortlist) => shortlist.task ?? `Shortlist #${shortlist.id}`;

export const pickedItem = ({ items, pickedComponentId }: Shortlist) =>
  items.find((item) => item.componentId === pickedComponentId);

/** The agent to tell about a decision, or null when the shortlist is your own. */
export const agentName = ({ createdBy, agent }: Shortlist) => (createdBy === "agent" ? (agent ?? "your agent") : null);

/** "claude-code in motif", or "you". */
export function authorOf(shortlist: Shortlist): string {
  const author = agentName(shortlist) ?? "you";
  return shortlist.project ? `${author} in ${path.basename(shortlist.project)}` : author;
}

export function statusTag({ status, decidedBy, origin }: Shortlist): { value: string; color: Color } {
  if (status === "pending") return { value: "Waiting for You", color: Color.Yellow };
  if (status === "rejected") return { value: "Rejected", color: Color.Red };
  if (decidedBy === "agent") return { value: "Agent Chose", color: Color.Blue };
  return { value: origin === "agent-choice" ? "You Changed It" : "You Picked", color: Color.Green };
}
