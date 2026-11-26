import { describe, expect, it } from "vitest";
import { type Block, type Inline, mentionNames, parseInline, parseMarkdown, toggleChecklistLine } from "./markdown";

const t = (v: string): Inline => ({ t: "text", v });

describe("inline", () => {
  it("reads bold, italic, struck and code", () => {
    expect(parseInline("a **b** *c* ~~d~~ `e`")).toEqual([
      t("a "), { t: "strong", c: [t("b")] }, t(" "), { t: "em", c: [t("c")] }, t(" "), { t: "del", c: [t("d")] }, t(" "), { t: "code", v: "e" },
    ]);
  });
  it("does not read markdown inside code", () => {
    expect(parseInline("`**x**`")).toEqual([{ t: "code", v: "**x**" }]);
  });
  it("reads links, but only web and mail addresses", () => {
    expect(parseInline("[GST](https://gst.gov.in)")).toEqual([{ t: "link", href: "https://gst.gov.in", c: [t("GST")] }]);
    expect(parseInline("[x](javascript:alert(1))")).toEqual([t("[x](javascript:alert(1))")]);
    expect(parseInline("[m](mailto:a@b.in)")[0]).toMatchObject({ t: "link" });
  });
  it("links a bare address and leaves the full stop out of it", () => {
    expect(parseInline("see https://gst.gov.in.")).toEqual([t("see "), { t: "link", href: "https://gst.gov.in", c: [t("https://gst.gov.in")] }, t(".")]);
  });
  it("leaves an image as the text that was typed", () => {
    expect(parseInline("![logo](https://x.in/a.png)")).toEqual([t("![logo](https://x.in/a.png)")]);
  });
  it("reads people and tasks, but not an email address or an entity", () => {
    expect(parseInline("ask @meera about #12")).toEqual([t("ask "), { t: "mention", name: "meera" }, t(" about "), { t: "ref", id: 12 }]);
    expect(parseInline("write to a@b.in")).toEqual([t("write to a@b.in")]);
    expect(parseInline("it&#39;s")).toEqual([t("it&#39;s")]);
  });
  it("gives a full stop after a mention back as text", () => {
    expect(parseInline("thanks @meera.")).toEqual([t("thanks "), { t: "mention", name: "meera" }, t(".")]);
  });
  it("never produces markup from angle brackets", () => {
    expect(parseInline("<script>alert(1)</script>")).toEqual([t("<script>alert(1)</script>")]);
  });
});

describe("blocks", () => {
  it("reads headings two and three deep, and keeps a lone # as text", () => {
    expect(parseMarkdown("## Docs\n### Smaller\n# Not one")).toEqual([
      { t: "h", level: 2, c: [t("Docs")] },
      { t: "h", level: 3, c: [t("Smaller")] },
      { t: "p", c: [t("# Not one")] },
    ]);
  });
  it("keeps line breaks inside a paragraph and splits on a blank line", () => {
    expect(parseMarkdown("one\ntwo\n\nthree")).toEqual([
      { t: "p", c: [t("one"), { t: "br" }, t("two")] },
      { t: "p", c: [t("three")] },
    ]);
  });
  it("reads bullet, numbered and checklist items with the line each is on", () => {
    const [list] = parseMarkdown("- a\n- [x] b\n- [ ] c") as Extract<Block, { t: "list" }>[];
    expect(list!.items.map((i) => [i.checked, i.line])).toEqual([[null, 0], [true, 1], [false, 2]]);
    const [numbered] = parseMarkdown("1. a\n2) b") as Extract<Block, { t: "list" }>[];
    expect(numbered!.ordered).toBe(true);
    expect(numbered!.items).toHaveLength(2);
  });
  it("nests one level", () => {
    const [list] = parseMarkdown("- a\n  - b\n  - c\n- d") as Extract<Block, { t: "list" }>[];
    expect(list!.items).toHaveLength(2);
    const nested = list!.items[0]!.children[0] as Extract<Block, { t: "list" }>;
    expect(nested.items).toHaveLength(2);
  });
  it("reads a table with alignment", () => {
    const [table] = parseMarkdown("| Month | Tax |\n|:--|--:|\n| Oct | 73,800 |") as Extract<Block, { t: "table" }>[];
    expect(table!.head).toEqual([[t("Month")], [t("Tax")]]);
    expect(table!.align).toEqual(["left", "right"]);
    expect(table!.rows).toEqual([[[t("Oct")], [t("73,800")]]]);
  });
  it("reads quotes, rules and fenced code (and keeps the code as it is)", () => {
    expect(parseMarkdown("> a\n> b\n---\n```\n**x**\n# y\n```")).toEqual([
      { t: "quote", c: [t("a"), { t: "br" }, t("b")] },
      { t: "hr" },
      { t: "code", v: "**x**\n# y" },
    ]);
  });
  it("lets a list or heading interrupt a paragraph", () => {
    expect(parseMarkdown("intro\n- a\n## h").map((b) => b.t)).toEqual(["p", "list", "h"]);
  });
  it("reads an empty text as nothing", () => {
    expect(parseMarkdown("")).toEqual([]);
    expect(parseMarkdown("  \n \n")).toEqual([]);
  });
});

describe("ticking a checklist item", () => {
  const text = "## Docs\n- [x] one\n- [ ] two\nplain";
  it("flips the box on that line only", () => {
    expect(toggleChecklistLine(text, 2)).toBe("## Docs\n- [x] one\n- [x] two\nplain");
    expect(toggleChecklistLine(text, 1)).toBe("## Docs\n- [ ] one\n- [ ] two\nplain");
  });
  it("leaves the text alone for a line that is not a checklist item", () => {
    expect(toggleChecklistLine(text, 0)).toBe(text);
    expect(toggleChecklistLine(text, 9)).toBe(text);
  });
});

describe("mentionNames", () => {
  it("lists each person once, lower-cased, from anywhere in the text", () => {
    expect(mentionNames("Ask @Meera\n- [ ] @ravi to check\n| a | @meera |\n|--|--|\n| @Asha | x |")).toEqual(["meera", "ravi", "asha"]);
  });
  it("ignores tags inside code", () => {
    expect(mentionNames("`@meera` and\n```\n@ravi\n```")).toEqual([]);
  });
});

import { insertBlock, prefixLines, wrapSelection } from "./markdown";

describe("toolbar edits", () => {
  it("wraps the selection, or a placeholder, and selects what it wrapped", () => {
    expect(wrapSelection("say hello now", 4, 9, "**", "**", "bold")).toEqual({ text: "say **hello** now", start: 6, end: 11 });
    expect(wrapSelection("", 0, 0, "**", "**", "bold")).toEqual({ text: "**bold**", start: 2, end: 6 });
  });
  it("prefixes every touched line, and takes the prefix off again", () => {
    expect(prefixLines("a\nb\nc", 0, 3, "- ").text).toBe("- a\n- b\nc");
    expect(prefixLines("- a\n- b", 0, 7, "- ").text).toBe("a\nb");
    expect(prefixLines("one\ntwo", 5, 5, "## ").text).toBe("one\n## two");
  });
  it("inserts a block on lines of its own", () => {
    expect(insertBlock("intro", 5, 5, "T").text).toBe("intro\n\nT");
    expect(insertBlock("", 0, 0, "T").text).toBe("T");
    expect(insertBlock("a\n\nb", 3, 3, "T").text).toBe("a\n\nT\n\nb");
  });
});
