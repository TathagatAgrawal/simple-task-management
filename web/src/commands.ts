// Matching and ranking for the command menu. Plain functions, so they can be tested without a browser.

/**
 * How well ``query`` matches ``text`` as a typed-ahead abbreviation: 0 when its letters don't appear in order,
 * otherwise a higher number for tighter matches, word starts and a match at the very beginning.
 */
export function fuzzyScore(query: string, text: string): number {
  const q = query.toLowerCase().replace(/\s+/g, "");
  const t = text.toLowerCase();
  if (!q) return 1;
  let score = 0;
  let from = 0;
  let previous = -2;
  for (const ch of q) {
    const at = t.indexOf(ch, from);
    if (at === -1) return 0;
    score += 1;
    if (at === previous + 1) score += 3; // letters side by side
    if (at === 0 || /[\s\-–—_/(]/.test(t[at - 1] ?? "")) score += 2; // the start of a word
    previous = at;
    from = at + 1;
  }
  if (t.startsWith(q)) score += 6;
  else if (t.includes(q)) score += 4; // the whole thing typed, somewhere inside
  return score;
}

/** Which characters of ``text`` the query matched, for highlighting; null when it doesn't match. */
export function matchIndices(query: string, text: string): number[] | null {
  const q = query.toLowerCase().replace(/\s+/g, "");
  if (!q) return [];
  const t = text.toLowerCase();
  const whole = t.indexOf(q);
  if (whole !== -1) return Array.from({ length: q.length }, (_, i) => whole + i);
  const found: number[] = [];
  let from = 0;
  for (const ch of q) {
    const at = t.indexOf(ch, from);
    if (at === -1) return null;
    found.push(at);
    from = at + 1;
  }
  return found;
}

export type Searchable = {
  title: string;
  /** Other words that should find this item, such as "finish" for "Mark done". */
  aliases?: string;
  /** A task number, so typing 12 or #12 finds task 12. */
  taskId?: number;
};

/**
 * The items that match, best first (ties keep their order). Aliases count a little less than the title, and a
 * number such as "12" or "#12" puts that task first.
 */
export function rankItems<T extends Searchable>(items: readonly T[], query: string): T[] {
  const q = query.trim();
  if (!q) return [...items];
  const number = /^#?(\d+)$/.exec(q);
  const scored = items.map((item, order) => {
    let score = Math.max(fuzzyScore(q, item.title), item.aliases ? fuzzyScore(q, item.aliases) * 0.6 : 0);
    if (number && item.taskId === Number(number[1])) score += 100;
    return { item, score, order };
  });
  return scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .map((s) => s.item);
}
