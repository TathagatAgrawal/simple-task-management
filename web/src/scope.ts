// Whose tasks the Board and the Overview show ("the scope"), and the deadline summary worked out from the board.
// Everything here is plain functions so the rules can be tested without a browser.
import type { Card, OtherOverdue, Summary, SummaryItem } from "./api/types";
import { deadlineBucket } from "./util";

/** "mine" is the default; "everyone" shows all; "custom" is the picked people (and/or tasks nobody owns). */
export type Scope = { mode: "mine" | "everyone" | "custom"; people: number[]; unassigned: boolean };

export const MINE: Scope = { mode: "mine", people: [], unassigned: false };
export const EVERYONE: Scope = { mode: "everyone", people: [], unassigned: false };

/** The scope saved on this device. An older version saved one choice as text ("me", "all", "none" or a person's id). */
export function parseScope(stored: string | null, legacyWho: string | null): Scope {
  if (stored) {
    try {
      const value = JSON.parse(stored) as Partial<Scope>;
      const mode = value.mode;
      if (mode === "mine" || mode === "everyone") return { ...MINE, mode };
      if (mode === "custom" && Array.isArray(value.people) && value.people.every((p) => Number.isInteger(p))) {
        return normalise({ mode, people: value.people, unassigned: value.unassigned === true });
      }
    } catch {
      /* fall through to the older value */
    }
  }
  if (legacyWho === "all") return EVERYONE;
  if (legacyWho === "none") return { mode: "custom", people: [], unassigned: true };
  if (legacyWho && /^\d+$/.test(legacyWho)) return { mode: "custom", people: [Number(legacyWho)], unassigned: false };
  return MINE;
}

/** A custom scope that picks nothing is just "mine". */
function normalise(scope: Scope): Scope {
  return scope.mode === "custom" && !scope.people.length && !scope.unassigned ? MINE : scope;
}

/** Whether a task with these assignees belongs in the scope. */
export function inScope(assigneeIds: readonly number[], scope: Scope, meId: number): boolean {
  if (scope.mode === "everyone") return true;
  if (scope.mode === "mine") return assigneeIds.includes(meId);
  return (scope.unassigned && assigneeIds.length === 0) || scope.people.some((id) => assigneeIds.includes(id));
}

const custom = (scope: Scope): Scope => (scope.mode === "custom" ? scope : { mode: "custom", people: [], unassigned: false });

/** Add a person to the picked people, or take them out again. */
export function togglePerson(scope: Scope, id: number): Scope {
  const base = custom(scope);
  const people = base.people.includes(id) ? base.people.filter((p) => p !== id) : [...base.people, id];
  return normalise({ ...base, people });
}

/** Add "unassigned" to the pick, or take it out again. */
export function toggleUnassigned(scope: Scope): Scope {
  const base = custom(scope);
  return normalise({ ...base, unassigned: !base.unassigned });
}

/** The key that flips between my tasks and everyone's. */
export function toggleMineEveryone(scope: Scope): Scope {
  return scope.mode === "mine" ? EVERYONE : MINE;
}

/** The scope in a few words, for the phone's header pill: "Mine", "Everyone", "Meera", "Meera +1". */
export function scopeLabel(scope: Scope, firstNames: Record<number, string>): string {
  if (scope.mode === "mine") return "Mine";
  if (scope.mode === "everyone") return "Everyone";
  const parts = [...scope.people.map((id) => firstNames[id] ?? "Someone"), ...(scope.unassigned ? ["Unassigned"] : [])];
  return parts.length > 1 ? `${parts[0]} +${parts.length - 1}` : (parts[0] ?? "Mine");
}

/** How many overdue tasks that the scope hides are named by name (the same as the server's old strip). */
export const OTHERS_SHOWN = 3;

/**
 * The overdue / due today / next 3 days groups, worked out from the board's open tasks for the chosen scope.
 * ``firm_overdue`` counts every overdue task, so the page can say how many the scope is hiding. ``keep`` is the
 * search box's filter, applied to the tasks the scope shows.
 */
export function deriveSummary(cards: readonly Card[], scope: Scope, meId: number, today: string, keep: (card: Card) => boolean = () => true): Summary {
  const open = cards.filter((c) => c.status !== "done").sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : a.id - b.id));
  const groups: Record<"overdue" | "today" | "soon", SummaryItem[]> = { overdue: [], today: [], soon: [] };
  const hidden: OtherOverdue[] = [];
  let firmOverdue = 0;
  for (const card of open) {
    const bucket = deadlineBucket(card.due, today);
    if (!bucket) continue;
    if (bucket === "overdue") firmOverdue += 1;
    if (inScope(card.assignees.map((a) => a.id), scope, meId)) {
      if (!keep(card)) continue;
      groups[bucket].push({
        id: card.id, title: card.title, due: card.due, due_label: card.due_label, due_tone: card.due_tone, repeat: card.repeat,
      });
    } else if (bucket === "overdue") {
      hidden.push({
        id: card.id, title: card.title, due_label: card.due_label,
        people: card.assignees.map((a) => a.name.split(" ")[0]).join(", ") || "Unassigned",
      });
    }
  }
  return { ...groups, firm_overdue: firmOverdue, others_overdue: hidden.slice(0, OTHERS_SHOWN) };
}
