// The search box's filter language, in the style of GitHub's issue search: words search titles, and
// key:value filters narrow the tasks. Plain functions only, so every rule can be tested with a fixed "today".
import type { Card } from "./api/types";

export type Ctx = {
  /** The signed-in person, for "me". */
  meId: number;
  /** Today as YYYY-MM-DD, in the firm's time zone (from the server, never the computer's clock). */
  today: string;
  people: readonly { id: number; username: string; name: string }[];
};

/** One piece of the typed text: a word, a "quoted phrase", or key:value, with where it sits in the text. */
export type Token = {
  raw: string;
  start: number;
  end: number;
  negate: boolean;
  /** The part before the colon, lower-cased, or null for a plain word. */
  key: string | null;
  value: string;
};

export const FILTER_KEYS = ["status", "assignee", "due", "repeat", "has", "mentions", "ref"] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];

/** Keys other apps have that this one doesn't have yet: typing them says so instead of searching for the text. */
const LATER_KEYS = new Set(["creator", "label", "priority", "project"]);

const STATUSES = ["todo", "doing", "done"];
const REPEATS = ["weekly", "monthly", "quarterly", "yearly"];
const DUE_WORDS = ["overdue", "today", "tomorrow", "soon", "this-week", "next-week"];

/** Split text into tokens, keeping quoted phrases together. */
export function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < text.length) {
    if (/\s/.test(text[i]!)) {
      i += 1;
      continue;
    }
    const start = i;
    const negate = text[i] === "-" && i + 1 < text.length && !/\s/.test(text[i + 1]!);
    if (negate) i += 1;
    const keyMatch = /^([A-Za-z]+):/.exec(text.slice(i));
    const key = keyMatch ? keyMatch[1]!.toLowerCase() : null;
    if (keyMatch) i += keyMatch[0].length;
    let value: string;
    if (text[i] === '"') {
      const close = text.indexOf('"', i + 1);
      const stop = close === -1 ? text.length : close;
      value = text.slice(i + 1, stop);
      i = close === -1 ? text.length : close + 1;
    } else {
      const from = i;
      while (i < text.length && !/\s/.test(text[i]!)) i += 1;
      value = text.slice(from, i);
    }
    tokens.push({ raw: text.slice(start, i), start, end: i, negate, key, value });
  }
  return tokens;
}

type DueTest =
  | { kind: "bucket"; name: "overdue" | "today" | "soon" }
  | { kind: "range"; from: string | null; to: string | null };

export type Clause = {
  token: Token;
  key: FilterKey;
  negate: boolean;
  /** The text of each value, as it should read on a chip. */
  labels: string[];
  statuses?: string[];
  assignees?: ({ id: number } | "none")[];
  dues?: DueTest[];
  repeats?: string[];
  has?: "comments";
  /** People tagged with @ in the task's notes or comments. */
  tagged?: number[];
  /** Tasks the filter names with #: the task itself, or any task that refers to it. */
  refIds?: number[];
};

export type Problem = { token: Token; message: string };
export type Word = { token: Token; text: string; negate: boolean };
export type Parsed = { clauses: Clause[]; words: Word[]; problems: Problem[]; text: string };

// ---- dates (all on YYYY-MM-DD text, so no time zone can creep in) ----
const isoOk = (s: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The Monday of the week that holds this date. */
function weekStart(iso: string): string {
  const day = new Date(`${iso}T00:00:00Z`).getUTCDay(); // 0 is Sunday
  return addDays(iso, -((day + 6) % 7));
}

const SOON_DAYS = 3; // the same horizon as the "Next 3 days" group

function parseDue(value: string, ctx: Ctx): DueTest | string {
  const v = value.toLowerCase();
  if (v === "overdue" || v === "today" || v === "soon") return { kind: "bucket", name: v };
  if (v === "tomorrow") return { kind: "range", from: addDays(ctx.today, 1), to: addDays(ctx.today, 1) };
  if (v === "this-week") return { kind: "range", from: weekStart(ctx.today), to: addDays(weekStart(ctx.today), 6) };
  if (v === "next-week") return { kind: "range", from: addDays(weekStart(ctx.today), 7), to: addDays(weekStart(ctx.today), 13) };
  if (isoOk(v)) return { kind: "range", from: v, to: v };
  const cmp = /^(>=|<=|>|<)(\d{4}-\d{2}-\d{2})$/.exec(v);
  if (cmp && isoOk(cmp[2]!)) {
    const d = cmp[2]!;
    if (cmp[1] === ">") return { kind: "range", from: addDays(d, 1), to: null };
    if (cmp[1] === ">=") return { kind: "range", from: d, to: null };
    if (cmp[1] === "<") return { kind: "range", from: null, to: addDays(d, -1) };
    return { kind: "range", from: null, to: d };
  }
  const span = /^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/.exec(v);
  if (span && isoOk(span[1]!) && isoOk(span[2]!)) return { kind: "range", from: span[1]!, to: span[2]! };
  return `Unknown date “${value}”. Try overdue, today, tomorrow, soon, this-week, next-week, or a date like 2026-12-15.`;
}

/** Read the typed text into filters, words, and the problems to tell the person about. */
export function parseQuery(text: string, ctx: Ctx): Parsed {
  const parsed: Parsed = { clauses: [], words: [], problems: [], text };
  for (const token of tokenize(text)) {
    const { key, value, negate } = token;
    if (key === null || !(FILTER_KEYS as readonly string[]).includes(key)) {
      if (key !== null && LATER_KEYS.has(key)) {
        parsed.problems.push({ token, message: `“${key}:” isn't available yet.` });
        continue;
      }
      // An unknown key (or none) is just text: "Re: audit" still searches for itself.
      const word = token.raw.replace(/^-/, "").replace(/^"|"$/g, "");
      if (word) parsed.words.push({ token, text: word, negate });
      continue;
    }
    const parts = value.split(",").map((p) => p.trim()).filter(Boolean);
    if (!parts.length) {
      parsed.problems.push({ token, message: `Say what to filter by after “${key}:”.` });
      continue;
    }
    const clause: Clause = { token, key: key as FilterKey, negate, labels: parts };
    let problem = "";
    if (key === "status") {
      clause.statuses = [];
      for (const p of parts) {
        const v = p.toLowerCase();
        if (v === "open") clause.statuses.push("todo", "doing");
        else if (STATUSES.includes(v)) clause.statuses.push(v);
        else problem = `Unknown status “${p}”. Try todo, doing or done.`;
      }
    } else if (key === "assignee") {
      clause.assignees = [];
      for (const p of parts) {
        const v = p.replace(/^@/, "").toLowerCase();
        if (v === "none" || v === "unassigned") clause.assignees.push("none");
        else if (v === "me") clause.assignees.push({ id: ctx.meId });
        else {
          const person = ctx.people.find((x) => x.username.toLowerCase() === v);
          if (person) clause.assignees.push({ id: person.id });
          else problem = `Nobody is called @${v}. Try me, none, or a username.`;
        }
      }
    } else if (key === "due") {
      clause.dues = [];
      for (const p of parts) {
        const result = parseDue(p, ctx);
        if (typeof result === "string") problem = result;
        else clause.dues.push(result);
      }
    } else if (key === "repeat") {
      clause.repeats = [];
      for (const p of parts) {
        const v = p.toLowerCase();
        if (v === "any" || v === "none" || REPEATS.includes(v)) clause.repeats.push(v);
        else problem = `Unknown repeat “${p}”. Try any, none, weekly, monthly, quarterly or yearly.`;
      }
    } else if (key === "mentions") {
      clause.tagged = [];
      for (const p of parts) {
        const v = p.replace(/^@/, "").toLowerCase();
        const person = v === "me" ? { id: ctx.meId } : ctx.people.find((x) => x.username.toLowerCase() === v);
        if (person) clause.tagged.push(person.id);
        else problem = `Nobody is called @${v}. Try me or a username.`;
      }
    } else if (key === "ref") {
      clause.refIds = [];
      for (const p of parts) {
        const n = /^#?(\d+)$/.exec(p);
        if (n) clause.refIds.push(Number(n[1]));
        else problem = `Say a task number, like ref:#12.`;
      }
    } else if (key === "has") {
      if (parts.every((p) => p.toLowerCase() === "comments")) clause.has = "comments";
      else problem = parts.some((p) => p.toLowerCase() === "notes") ? "Searching notes isn't available yet." : `Unknown “has:” value. Try has:comments.`;
    }
    if (problem) parsed.problems.push({ token, message: problem });
    else parsed.clauses.push(clause);
  }
  return parsed;
}

/** True when the query chooses whose tasks to show, which overrides the Mine / Everyone / people buttons. */
export const hasAssigneeClause = (parsed: Parsed): boolean => parsed.clauses.some((c) => c.key === "assignee" && !c.negate);

type Matchable = Pick<Card, "id" | "title" | "status" | "due" | "repeat" | "comments" | "assignees" | "mentions" | "refs">;

function matchesClause(card: Matchable, clause: Clause, ctx: Ctx): boolean {
  switch (clause.key) {
    case "status":
      return clause.statuses!.includes(card.status);
    case "assignee":
      return clause.assignees!.some((a) => (a === "none" ? card.assignees.length === 0 : card.assignees.some((x) => x.id === a.id)));
    case "repeat":
      return clause.repeats!.some((r) => (r === "any" ? card.repeat !== "none" : card.repeat === r));
    case "has":
      return card.comments > 0;
    case "mentions":
      return clause.tagged!.some((id) => card.mentions.includes(id));
    case "ref":
      return clause.refIds!.some((n) => card.id === n || card.refs.includes(n));
    case "due":
      return clause.dues!.some((d) => {
        if (d.kind === "bucket") {
          if (card.status === "done") return false; // finished work is never "overdue" or "due today"
          if (d.name === "overdue") return card.due < ctx.today;
          if (d.name === "today") return card.due === ctx.today;
          return card.due > ctx.today && card.due <= addDays(ctx.today, SOON_DAYS);
        }
        return (d.from === null || card.due >= d.from) && (d.to === null || card.due <= d.to);
      });
  }
}

/** Whether a card passes every filter and word in the query. Different filters must all match; the same filter repeated, or a comma list, means either. */
export function matchesParsed(card: Matchable, parsed: Parsed, ctx: Ctx): boolean {
  const byKey = new Map<FilterKey, Clause[]>();
  for (const clause of parsed.clauses) {
    if (clause.negate) {
      if (matchesClause(card, clause, ctx)) return false;
    } else byKey.set(clause.key, [...(byKey.get(clause.key) ?? []), clause]);
  }
  for (const group of byKey.values()) {
    if (!group.some((c) => matchesClause(card, c, ctx))) return false;
  }
  const title = card.title.toLowerCase();
  return parsed.words.every((w) => title.includes(w.text.toLowerCase()) !== w.negate);
}

// ---- editing the text from the buttons ----
/** The text with one token taken out, and the spaces around it tidied. */
export function removeToken(text: string, token: Token): string {
  return `${text.slice(0, token.start)}${text.slice(token.end)}`.replace(/\s{2,}/g, " ").trim();
}

/** The text with every filter for a key taken out (used when a button takes over from typed filters). */
export function removeKey(text: string, key: string): string {
  const tokens = tokenize(text).filter((t) => t.key === key && !t.negate).reverse();
  return tokens.reduce((acc, t) => removeToken(acc, t), text);
}

/** Add key:value to the text, or take it away again when it is already the only value for that key (for the deadline buttons). */
export function toggleFilter(text: string, key: string, value: string): string {
  const existing = tokenize(text).filter((t) => t.key === key && !t.negate);
  const same = existing.find((t) => t.value.toLowerCase() === value);
  if (same) return removeToken(text, same);
  const cleaned = existing.slice().reverse().reduce((acc, t) => removeToken(acc, t), text);
  return `${cleaned} ${key}:${value}`.trim();
}

// ---- suggestions while typing ----
export type Suggestion = { label: string; hint: string; insert: string };

const KEY_HINTS: Record<FilterKey, string> = {
  status: "todo, doing, done",
  assignee: "@name, me, none",
  due: "overdue, today, this-week…",
  repeat: "monthly, any, none",
  has: "comments",
  mentions: "@name, me",
  ref: "#12",
};

/** What to offer for the word being typed at the caret, and which part of the text it replaces; null when nothing fits. */
export function suggest(text: string, caret: number, ctx: Ctx): { from: number; to: number; items: Suggestion[] } | null {
  const before = text.slice(0, caret);
  const start = before.search(/\S*$/);
  let fragment = before.slice(start);
  const minus = fragment.startsWith("-") ? "-" : "";
  fragment = fragment.slice(minus.length);
  const colon = fragment.indexOf(":");
  if (colon === -1) {
    if (/[^a-z]/i.test(fragment)) return null;
    const keys = FILTER_KEYS.filter((k) => k.startsWith(fragment.toLowerCase()));
    if (!keys.length) return null;
    return { from: start, to: caret, items: keys.map((k) => ({ label: `${k}:`, hint: KEY_HINTS[k], insert: `${minus}${k}:` })) };
  }
  const key = fragment.slice(0, colon).toLowerCase() as FilterKey;
  if (!(FILTER_KEYS as readonly string[]).includes(key)) return null;
  const typed = fragment.slice(colon + 1);
  // After a comma the next value is being typed: suggest for the part after the last comma.
  const lastComma = typed.lastIndexOf(",");
  const done = typed.slice(0, lastComma + 1);
  const prefix = typed.slice(lastComma + 1).replace(/^@/, "").toLowerCase();
  let options: { label: string; hint: string; value: string }[] = [];
  if (key === "status") options = [...STATUSES, "open"].map((v) => ({ label: v, hint: v === "open" ? "to do and doing" : "", value: v }));
  if (key === "assignee") {
    options = [
      { label: "me", hint: "your tasks", value: "me" },
      { label: "none", hint: "nobody yet", value: "none" },
      ...ctx.people.map((p) => ({ label: `@${p.username}`, hint: p.name, value: `@${p.username}` })),
    ];
  }
  if (key === "due") options = DUE_WORDS.map((v) => ({ label: v, hint: "", value: v }));
  if (key === "repeat") options = ["any", "none", ...REPEATS].map((v) => ({ label: v, hint: "", value: v }));
  if (key === "has") options = [{ label: "comments", hint: "has a conversation", value: "comments" }];
  if (key === "mentions") {
    options = [
      { label: "me", hint: "where you are tagged", value: "me" },
      ...ctx.people.map((p) => ({ label: `@${p.username}`, hint: p.name, value: `@${p.username}` })),
    ];
  }
  const items = options
    .filter((o) => o.value.replace(/^@/, "").toLowerCase().startsWith(prefix) && o.value.replace(/^@/, "").toLowerCase() !== prefix)
    .map((o) => ({ label: o.label, hint: o.hint, insert: `${minus}${key}:${done}${o.value}` }));
  return items.length ? { from: start, to: caret, items } : null;
}
