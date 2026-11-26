// Quick add: turn one typed line such as "GSTR-3B Mehta @meera fri monthly" into a task's title, people, due date and repeat.
// Plain functions that are given today's date, so every rule can be tested without a clock.
import { addDays } from "./util";

export type QuickCtx = {
  /** Today as YYYY-MM-DD in the firm's time zone (from the server). */
  today: string;
  meId: number;
  people: readonly { id: number; username: string; name: string }[];
};

export type QuickAdd = {
  title: string;
  /** People named with @, in the order typed. Empty means "no one was named" (the form then assigns to the person adding it). */
  assigneeIds: number[];
  /** The date that was typed, or null when none was. */
  due: string | null;
  /** weekly, monthly, quarterly or yearly when one was typed, otherwise null. */
  repeat: string | null;
  /** What was understood, in words, so the person can check it: "Fri 4 Dec", "Monthly". */
  notes: string[];
  /** An @name nobody has; it stays in the title. */
  unknownMentions: string[];
};

const WEEKDAYS: Record<string, number> = {
  sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, weds: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6,
};
const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7,
  aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};
const REPEATS: Record<string, string> = { weekly: "weekly", monthly: "monthly", quarterly: "quarterly", yearly: "yearly", annually: "yearly" };

const pad = (n: number) => String(n).padStart(2, "0");

/** A real calendar date as YYYY-MM-DD, or null (so 31 Feb is not a date). */
function realDate(y: number, m: number, d: number): string | null {
  const iso = `${y}-${pad(m)}-${pad(d)}`;
  const parsed = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso ? iso : null;
}

/** Day and month with no year: this year's date, or next year's when it has already passed. */
function upcoming(today: string, m: number, d: number): string | null {
  const year = Number(today.slice(0, 4));
  const thisYear = realDate(year, m, d);
  if (thisYear && thisYear >= today) return thisYear;
  return realDate(year + 1, m, d);
}

const weekStart = (iso: string): string => addDays(iso, -((new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7));

/** What a run of words (already lower-cased) means as a date, or null. */
function readDate(words: string[], today: string): string | null {
  const [a, b, c] = words;
  if (words.length === 1) {
    const w = a!;
    if (w === "today") return today;
    if (w === "tomorrow" || w === "tmr" || w === "tmrw") return addDays(today, 1);
    if (w === "eom") {
      const [y, m] = today.split("-").map(Number);
      return new Date(Date.UTC(y!, m!, 0)).toISOString().slice(0, 10);
    }
    if (w in WEEKDAYS) return addDays(today, ((WEEKDAYS[w]! - new Date(`${today}T00:00:00Z`).getUTCDay() + 7) % 7) || 7);
    const plus = /^\+(\d{1,3})([dw])$/.exec(w);
    if (plus) return addDays(today, Number(plus[1]) * (plus[2] === "w" ? 7 : 1));
    const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(w);
    if (iso) return realDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
    const slash = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/.exec(w); // day/month[/year], as it is written in India
    if (slash) {
      const year = slash[3] ? (slash[3].length === 2 ? 2000 + Number(slash[3]) : Number(slash[3])) : null;
      return year ? realDate(year, Number(slash[2]), Number(slash[1])) : upcoming(today, Number(slash[2]), Number(slash[1]));
    }
    return null;
  }
  if (words.length === 2) {
    if (a === "next" && b! in WEEKDAYS) {
      const target = WEEKDAYS[b!]!;
      return addDays(weekStart(today), 7 + (target === 0 ? 6 : target - 1));
    }
    if (/^\d{1,2}$/.test(a!) && b! in MONTHS) return upcoming(today, MONTHS[b!]!, Number(a));
    if (a! in MONTHS && /^\d{1,2}$/.test(b!)) return upcoming(today, MONTHS[a!]!, Number(b));
    return null;
  }
  if (words.length === 3) {
    if (a === "in" && /^\d{1,3}$/.test(b!) && /^(d|day|days|w|week|weeks)$/.test(c!)) {
      return addDays(today, Number(b) * (c!.startsWith("w") ? 7 : 1));
    }
    if (/^\d{1,2}$/.test(a!) && b! in MONTHS && /^\d{4}$/.test(c!)) return realDate(Number(c), MONTHS[b!]!, Number(a));
    return null;
  }
  return null;
}

const shortDate = (iso: string): string => {
  const d = new Date(`${iso}T00:00:00Z`);
  return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getUTCDay()]} ${d.getUTCDate()} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()]}`;
};

/** The person an @name means: an exact username, else the one person whose username or first name starts with it. */
function findPerson(name: string, ctx: QuickCtx): number | null {
  const n = name.toLowerCase();
  const exact = ctx.people.find((p) => p.username.toLowerCase() === n);
  if (exact) return exact.id;
  const starts = ctx.people.filter((p) => p.username.toLowerCase().startsWith(n) || p.name.split(" ")[0]!.toLowerCase().startsWith(n));
  return starts.length === 1 ? starts[0]!.id : null;
}

/**
 * Read the line. An @name picks a person wherever it is. A date or a repeat word is read only at the end of the line (so
 * "Monthly payroll fri" keeps its first word), at most one of each; whatever is left is the title.
 */
export function parseQuickAdd(text: string, ctx: QuickCtx): QuickAdd {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const keep = words.map(() => true);
  const result: QuickAdd = { title: "", assigneeIds: [], due: null, repeat: null, notes: [], unknownMentions: [] };

  words.forEach((w, i) => {
    const m = /^@([A-Za-z0-9._-]+)[,.;:]?$/.exec(w);
    if (!m) return;
    const id = findPerson(m[1]!, ctx);
    if (id === null) result.unknownMentions.push(m[1]!);
    else {
      if (!result.assigneeIds.includes(id)) result.assigneeIds.push(id);
      keep[i] = false;
    }
  });

  const live = (): number[] => words.map((_, i) => i).filter((i) => keep[i]);
  let consumed = true;
  while (consumed) {
    consumed = false;
    const idx = live();
    for (const size of [3, 2, 1]) {
      if (idx.length < size) continue;
      const tail = idx.slice(-size);
      const phrase = tail.map((i) => words[i]!.toLowerCase());
      if (size === 1 && result.repeat === null && phrase[0]! in REPEATS) {
        result.repeat = REPEATS[phrase[0]!]!;
        keep[tail[0]!] = false;
        consumed = true;
        break;
      }
      if (result.due === null) {
        const date = readDate(phrase, ctx.today);
        if (date) {
          result.due = date;
          for (const i of tail) keep[i] = false;
          consumed = true;
          break;
        }
      }
    }
  }
  // Everything was a date or a repeat ("tomorrow"): then it is the title after all.
  if (!live().length && (result.due !== null || result.repeat !== null)) {
    for (let i = 0; i < words.length; i++) if (!/^@/.test(words[i]!) || result.unknownMentions.includes(words[i]!.slice(1))) keep[i] = true;
    result.due = null;
    result.repeat = null;
  }
  result.title = live().map((i) => words[i]!).join(" ");
  if (result.due) result.notes.push(shortDate(result.due));
  if (result.repeat) result.notes.push(result.repeat.charAt(0).toUpperCase() + result.repeat.slice(1));
  return result;
}
