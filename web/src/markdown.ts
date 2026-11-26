// A small, safe markdown reader for notes and comments. It turns text into a tree of plain data (never HTML), which the
// page draws as ordinary elements, so nothing typed can run as code. Supported: ## headings, **bold**, *italic*, ~~struck~~,
// `code` and fenced blocks, bullet / numbered / checklist items (one level of nesting), > quotes, --- rules, simple tables,
// [links](https://…) and bare web addresses, plus @person and #task references. Images and raw HTML stay as plain text.

export type Inline =
  | { t: "text"; v: string }
  | { t: "strong" | "em" | "del"; c: Inline[] }
  | { t: "code"; v: string }
  | { t: "link"; href: string; c: Inline[] }
  | { t: "mention"; name: string }
  | { t: "ref"; id: number }
  | { t: "br" };

export type Item = {
  /** null for a plain item, otherwise whether the checklist box is ticked. */
  checked: boolean | null;
  c: Inline[];
  /** Which line of the source text the item is on, so a tick can be written back. */
  line: number;
  children: Block[];
};

export type Align = "left" | "center" | "right" | null;

export type Block =
  | { t: "h"; level: 2 | 3; c: Inline[] }
  | { t: "p"; c: Inline[] }
  | { t: "list"; ordered: boolean; items: Item[] }
  | { t: "quote"; c: Inline[] }
  | { t: "code"; v: string }
  | { t: "hr" }
  | { t: "table"; head: Inline[][]; align: Align[]; rows: Inline[][][] };

const SAFE_URL = /^(https?:\/\/|mailto:)/i;

type Rule = { re: RegExp; make: (m: RegExpExecArray) => Inline[] };

/** The inline rules, tried in order at each point of the text; the earliest match in the text wins. */
const RULES: Rule[] = [
  { re: /`([^`\n]+)`/, make: (m) => [{ t: "code", v: m[1]! }] },
  // An image is not drawn: it stays as the plain text that was typed.
  { re: /!\[[^\]]*\]\([^)\s]*\)/, make: (m) => [{ t: "text", v: m[0] }] },
  {
    re: /\[([^\]\n]+)\]\(([^)\s]+)\)/,
    make: (m) => (SAFE_URL.test(m[2]!) ? [{ t: "link", href: m[2]!, c: parseInline(m[1]!) }] : [{ t: "text", v: m[0] }]),
  },
  {
    re: /https?:\/\/[^\s<]+/,
    make: (m) => {
      const url = m[0].replace(/[.,;:!?)\]]+$/, "");
      const rest = m[0].slice(url.length);
      return [{ t: "link", href: url, c: [{ t: "text", v: url }] }, ...(rest ? [{ t: "text", v: rest } as Inline] : [])];
    },
  },
  { re: /\*\*([^\n]+?)\*\*|__([^\n]+?)__/, make: (m) => [{ t: "strong", c: parseInline(m[1] ?? m[2]!) }] },
  { re: /~~([^\n]+?)~~/, make: (m) => [{ t: "del", c: parseInline(m[1]!) }] },
  { re: /(?<![\w*])\*([^\s*][^\n*]*?)\*(?!\w)|(?<![\w_])_([^\s_][^\n_]*?)_(?![\w_])/, make: (m) => [{ t: "em", c: parseInline(m[1] ?? m[2]!) }] },
  { re: /(?<![\w@])@([A-Za-z0-9._-]{2,32})/, make: (m) => [{ t: "mention", name: m[1]!.replace(/[.\-_]+$/, "") }, ...trailing(m[1]!)] },
  { re: /(?<![\w&])#(\d+)\b/, make: (m) => [{ t: "ref", id: Number(m[1]) }] },
];

/** The punctuation a mention swallowed at its end ("@meera." ends a sentence), given back as text. */
function trailing(name: string): Inline[] {
  const tail = /[.\-_]+$/.exec(name);
  return tail ? [{ t: "text", v: tail[0] }] : [];
}

/** Read the inline parts of one piece of text. */
export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let rest = text;
  while (rest) {
    let best: { index: number; length: number; rule: Rule; m: RegExpExecArray } | null = null;
    for (const rule of RULES) {
      const m = rule.re.exec(rest);
      if (m && (best === null || m.index < best.index)) best = { index: m.index, length: m[0].length, rule, m };
    }
    if (!best) {
      out.push({ t: "text", v: rest });
      break;
    }
    if (best.index > 0) out.push({ t: "text", v: rest.slice(0, best.index) });
    out.push(...best.rule.make(best.m));
    rest = rest.slice(best.index + best.length);
  }
  return merge(out);
}

/** Join neighbouring plain text, so "a" + "b" is "ab". */
function merge(parts: Inline[]): Inline[] {
  const out: Inline[] = [];
  for (const p of parts) {
    const last = out[out.length - 1];
    if (p.t === "text" && last && last.t === "text") last.v += p.v;
    else out.push(p);
  }
  return out;
}

/** Inline parts of several lines, with a line break between them. */
function lines(parts: string[]): Inline[] {
  const out: Inline[] = [];
  parts.forEach((line, i) => {
    if (i) out.push({ t: "br" });
    out.push(...parseInline(line));
  });
  return out;
}

const FENCE = /^\s*```/;
const RULE_LINE = /^\s*([-*_])(?:\s*\1){2,}\s*$/;
const HEADING = /^(#{2,6})\s+(.+?)\s*#*\s*$/;
const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

function cells(row: string): string[] {
  const trimmed = row.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
}

const alignOf = (cell: string): Align => {
  const left = cell.startsWith(":");
  const right = cell.endsWith(":");
  return left && right ? "center" : right ? "right" : left ? "left" : null;
};

/** Read text into blocks. */
export function parseMarkdown(text: string): Block[] {
  const src = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  const startsBlock = (n: number): boolean => {
    const line = src[n] ?? "";
    return (
      FENCE.test(line) || RULE_LINE.test(line) || HEADING.test(line) || /^\s*>/.test(line) || LIST_ITEM.test(line) ||
      (line.includes("|") && TABLE_SEP.test(src[n + 1] ?? ""))
    );
  };
  while (i < src.length) {
    const line = src[i]!;
    if (!line.trim()) {
      i += 1;
      continue;
    }
    if (FENCE.test(line)) {
      const body: string[] = [];
      i += 1;
      while (i < src.length && !FENCE.test(src[i]!)) body.push(src[i++]!);
      i += 1; // the closing fence (or the end of the text)
      blocks.push({ t: "code", v: body.join("\n") });
      continue;
    }
    if (RULE_LINE.test(line)) {
      blocks.push({ t: "hr" });
      i += 1;
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ t: "h", level: heading[1]!.length === 2 ? 2 : 3, c: parseInline(heading[2]!) });
      i += 1;
      continue;
    }
    if (/^\s*>/.test(line)) {
      const quoted: string[] = [];
      while (i < src.length && /^\s*>/.test(src[i]!)) quoted.push(src[i++]!.replace(/^\s*>\s?/, ""));
      blocks.push({ t: "quote", c: lines(quoted) });
      continue;
    }
    if (line.includes("|") && TABLE_SEP.test(src[i + 1] ?? "")) {
      const head = cells(line);
      const align = cells(src[i + 1]!).map(alignOf);
      const rows: Inline[][][] = [];
      i += 2;
      while (i < src.length && src[i]!.trim() && src[i]!.includes("|")) rows.push(cells(src[i++]!).map(parseInline));
      blocks.push({ t: "table", head: head.map(parseInline), align, rows });
      continue;
    }
    if (LIST_ITEM.test(line)) {
      const first = LIST_ITEM.exec(line)!;
      const baseIndent = first[1]!.length;
      const list: Extract<Block, { t: "list" }> = { t: "list", ordered: /\d/.test(first[2]!), items: [] };
      while (i < src.length) {
        const m = LIST_ITEM.exec(src[i]!);
        if (!m) break;
        const indent = m[1]!.length;
        const task = /^\[([ xX])\]\s+(.*)$/.exec(m[3]!);
        const item: Item = { checked: task ? task[1] !== " " : null, c: parseInline(task ? task[2]! : m[3]!), line: i, children: [] };
        if (indent > baseIndent && list.items.length) {
          // One level of nesting: attach it to the item above as a small list of its own.
          const parent = list.items[list.items.length - 1]!;
          const last = parent.children[parent.children.length - 1];
          if (last && last.t === "list") last.items.push(item);
          else parent.children.push({ t: "list", ordered: /\d/.test(m[2]!), items: [item] });
        } else list.items.push(item);
        i += 1;
      }
      blocks.push(list);
      continue;
    }
    const para: string[] = [];
    while (i < src.length && src[i]!.trim() && (para.length === 0 || !startsBlock(i))) para.push(src[i++]!);
    blocks.push({ t: "p", c: lines(para) });
  }
  return blocks;
}

/** The text with the checklist item on ``line`` ticked or unticked. Other lines are untouched. */
export function toggleChecklistLine(text: string, line: number): string {
  const rows = text.split("\n");
  const row = rows[line];
  if (row === undefined) return text;
  const next = row.replace(/^(\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\]/, (_m, lead: string, box: string) => `${lead}[${box === " " ? "x" : " "}]`);
  if (next === row) return text;
  rows[line] = next;
  return rows.join("\n");
}

/** Every @username written in the text (lower-cased, in order, once each). */
export function mentionNames(text: string): string[] {
  const names: string[] = [];
  const walk = (parts: Inline[]) => {
    for (const p of parts) {
      if (p.t === "mention" && !names.includes(p.name.toLowerCase())) names.push(p.name.toLowerCase());
      else if ("c" in p && Array.isArray(p.c)) walk(p.c);
    }
  };
  const visit = (blocks: Block[]) => {
    for (const b of blocks) {
      if (b.t === "h" || b.t === "p" || b.t === "quote") walk(b.c);
      else if (b.t === "list") {
        for (const item of b.items) {
          walk(item.c);
          visit(item.children);
        }
      } else if (b.t === "table") [b.head, ...b.rows].forEach((row) => row.forEach(walk));
    }
  };
  visit(parseMarkdown(text));
  return names;
}

/** An edit to a text box: the new text and where the selection should be. */
export type Edit = { text: string; start: number; end: number };

/** Put ``before`` and ``after`` around the selection (or around ``placeholder`` when nothing is selected), for bold, italic and links. */
export function wrapSelection(text: string, start: number, end: number, before: string, after: string, placeholder: string): Edit {
  const chosen = text.slice(start, end) || placeholder;
  const next = `${text.slice(0, start)}${before}${chosen}${after}${text.slice(end)}`;
  return { text: next, start: start + before.length, end: start + before.length + chosen.length };
}

/** Put ``prefix`` at the start of every line the selection touches (for headings, bullets and checklists); a line that already has it loses it. */
export function prefixLines(text: string, start: number, end: number, prefix: string): Edit {
  const from = text.lastIndexOf("\n", start - 1) + 1;
  const stop = text.indexOf("\n", end);
  const to = stop === -1 ? text.length : stop;
  const rows = text.slice(from, to).split("\n");
  const all = rows.every((r) => r.startsWith(prefix));
  const changed = rows.map((r) => (all ? r.slice(prefix.length) : prefix + r)).join("\n");
  return { text: `${text.slice(0, from)}${changed}${text.slice(to)}`, start: from, end: from + changed.length };
}

/** Insert a block (such as a table) on lines of its own at the caret, with a blank line before and after. */
export function insertBlock(text: string, start: number, end: number, block: string): Edit {
  const before = text.slice(0, start);
  const after = text.slice(end);
  const lead = before && !before.endsWith("\n\n") ? (before.endsWith("\n") ? "\n" : "\n\n") : "";
  const tail = after && !after.startsWith("\n") ? "\n\n" : "";
  const inserted = `${lead}${block}${tail}`;
  return { text: `${before}${inserted}${after}`, start: before.length + lead.length, end: before.length + lead.length + block.length };
}

/** A starting table for the toolbar. */
export const TABLE_TEMPLATE = "| Item | Detail |\n| --- | --- |\n|  |  |";
