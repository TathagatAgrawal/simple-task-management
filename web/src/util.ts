// Small pure helpers shared by the components.

/** Up to two initials for an avatar, e.g. "Asha Sharma" -> "AS". */
export function initials(name: string): string {
  const letters = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!)
    .join("")
    .toUpperCase();
  return letters || "?";
}

/** Stable colour class for a person's avatar. */
export function avatarTone(userId: number): string {
  return "abc"[userId % 3]!;
}

export type TextPart = { text: string } | { taskId: number; text: string };

/** Split text into plain pieces and ``#42`` task references, so the references can become links. */
export function splitTaskRefs(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const match of text.matchAll(/#(\d+)\b/g)) {
    const start = match.index ?? 0;
    if (start > last) parts.push({ text: text.slice(last, start) });
    parts.push({ taskId: Number(match[1]), text: match[0] });
    last = start + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}

/** True when the element is a field someone may be typing into. */
export function isTyping(el: Element | null): boolean {
  return !!el && el.matches("input:not([type=checkbox]), textarea, select");
}

/** Read a value from localStorage, or null when storage is unavailable. */
export function recall(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Save a value to localStorage; silently does nothing when storage is unavailable. */
export function remember(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
}

export type NotificationLike = {
  id: number;
  task_id: number | null;
  title: string;
  read: boolean;
  due_label: string | null;
  due_tone: string;
};

export type NotificationGroup<T extends NotificationLike> = {
  key: string;
  taskId: number | null;
  title: string;
  read: boolean;
  items: T[]; // newest first
};

/**
 * Fold consecutive notifications about the same task (with the same read state) into one row, so
 * five changes to one filing read as one entry instead of five. Notifications about a deleted task
 * stay on their own. The list is newest first and keeps that order.
 */
export function groupNotifications<T extends NotificationLike>(items: T[]): NotificationGroup<T>[] {
  const groups: NotificationGroup<T>[] = [];
  for (const n of items) {
    const last = groups[groups.length - 1];
    if (last && n.task_id !== null && last.taskId === n.task_id && last.read === n.read) {
      last.items.push(n);
    } else {
      groups.push({ key: String(n.id), taskId: n.task_id, title: n.title, read: n.read, items: [n] });
    }
  }
  return groups;
}

/** The unread count as it should be written on a badge, never wider than three characters. */
export function badgeText(count: number): string {
  return count > 99 ? "99+" : String(count);
}

/** True when an ISO date (YYYY-MM-DD) is before today's ISO date. */
export function isBefore(date: string, today: string): boolean {
  return date < today;
}

/** The views the app has; the phone's bottom bar adds "me". Older versions called these "soon" and "alerts". */
export const VIEWS = ["overview", "board", "inbox", "me"] as const;
export type View = (typeof VIEWS)[number];

/** A view remembered by an older version of the app, brought up to today's names; null when it isn't one. */
export function migrateView(stored: string | null): View | null {
  const renamed = stored === "soon" ? "overview" : stored === "alerts" ? "inbox" : stored;
  return VIEWS.find((v) => v === renamed) ?? null;
}

/** Whether the sidebar starts folded to its icon rail: what the person chose, else folded on a narrow window. */
export function sidebarStartsCollapsed(stored: string | null, windowWidth: number): boolean {
  if (stored === "1") return true;
  if (stored === "0") return false;
  return windowWidth < 1100;
}

export type Deadline = "overdue" | "today" | "soon";
const SOON_DAYS = 3; // the same horizon as the server's "Next 3 days" (dates.SOON_DAYS)

/** Which deadline group an ISO due date falls in on an ISO "today": overdue, today, the next 3 days, or none of them. */
export function deadlineBucket(due: string, today: string): Deadline | null {
  if (due < today) return "overdue";
  if (due === today) return "today";
  const horizon = new Date(`${today}T00:00:00Z`);
  horizon.setUTCDate(horizon.getUTCDate() + SOON_DAYS);
  return due <= horizon.toISOString().slice(0, 10) ? "soon" : null;
}

export type QuickDue = { key: string; label: string; iso: string };

/** Today plus some days, as YYYY-MM-DD (done on the date text, so no time zone can change it). */
export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The usual due dates to offer on a keystroke: today, tomorrow, the coming Monday, and a week from today. */
export function quickDueOptions(today: string): QuickDue[] {
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay(); // 0 is Sunday
  const untilMonday = (1 - weekday + 7) % 7 || 7;
  return [
    { key: "1", label: "Today", iso: today },
    { key: "2", label: "Tomorrow", iso: addDays(today, 1) },
    { key: "3", label: "Next Monday", iso: addDays(today, untilMonday) },
    { key: "4", label: "In a week", iso: addDays(today, 7) },
  ];
}
