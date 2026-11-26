import { describe, expect, it } from "vitest";
import { hasAssigneeClause, matchesParsed, parseQuery, removeKey, removeToken, suggest, toggleFilter, tokenize, type Ctx } from "./query";

// Thursday 26 November 2026.
const ctx: Ctx = {
  meId: 1,
  today: "2026-11-26",
  people: [
    { id: 1, username: "asha", name: "Asha Iyer" },
    { id: 2, username: "meera", name: "Meera Shah" },
    { id: 3, username: "ravi", name: "Ravi Kumar" },
  ],
};

const card = (over: Record<string, unknown> = {}) =>
  ({ id: 7, title: "GSTR-3B - Patel Traders", status: "todo", due: "2026-11-26", repeat: "monthly", comments: 0, assignees: [{ id: 2, name: "Meera Shah" }], mentions: [], refs: [], ...over }) as never;
const run = (q: string, c = card()) => matchesParsed(c, parseQuery(q, ctx), ctx);

describe("tokenize", () => {
  it("splits on spaces and keeps quoted phrases and key:value together", () => {
    expect(tokenize('patel "audit letter" status:todo').map((t) => [t.key, t.value])).toEqual([
      [null, "patel"],
      [null, "audit letter"],
      ["status", "todo"],
    ]);
  });
  it("notes where each token sits and whether it is negated", () => {
    const [a, b] = tokenize("ab -status:done");
    expect([a!.start, a!.end, a!.negate]).toEqual([0, 2, false]);
    expect([b!.start, b!.end, b!.negate, b!.key]).toEqual([3, 15, true, "status"]);
  });
  it("reads a quoted value after a key", () => {
    expect(tokenize('status:"to do"')[0]!.value).toBe("to do");
  });
});

describe("status", () => {
  it("filters by status, with commas meaning either", () => {
    expect(run("status:todo")).toBe(true);
    expect(run("status:done")).toBe(false);
    expect(run("status:todo,doing")).toBe(true);
    expect(run("status:open", card({ status: "done" }))).toBe(false);
  });
  it("reports an unknown status and still applies the rest", () => {
    const p = parseQuery("status:finished patel", ctx);
    expect(p.problems.map((x) => x.message)).toEqual(["Unknown status “finished”. Try todo, doing or done."]);
    expect(matchesParsed(card(), p, ctx)).toBe(true);
  });
});

describe("assignee", () => {
  it("matches a username, me and none", () => {
    expect(run("assignee:@meera")).toBe(true);
    expect(run("assignee:@ravi")).toBe(false);
    expect(run("assignee:me")).toBe(false);
    expect(run("assignee:me", card({ assignees: [{ id: 1, name: "Asha" }] }))).toBe(true);
    expect(run("assignee:none", card({ assignees: [] }))).toBe(true);
    expect(run("assignee:none")).toBe(false);
  });
  it("treats repeated filters and commas as either", () => {
    expect(run("assignee:@ravi assignee:@meera")).toBe(true);
    expect(run("assignee:@ravi,@meera")).toBe(true);
  });
  it("reports someone who doesn't exist", () => {
    expect(parseQuery("assignee:@nobody", ctx).problems[0]!.message).toContain("@nobody");
  });
  it("tells when the query chooses whose tasks to show", () => {
    expect(hasAssigneeClause(parseQuery("assignee:@meera", ctx))).toBe(true);
    expect(hasAssigneeClause(parseQuery("-assignee:@meera status:todo", ctx))).toBe(false);
  });
});

describe("due", () => {
  it("handles overdue, today and soon for open tasks only", () => {
    expect(run("due:today")).toBe(true);
    expect(run("due:overdue", card({ due: "2026-11-20" }))).toBe(true);
    expect(run("due:overdue", card({ due: "2026-11-20", status: "done" }))).toBe(false);
    expect(run("due:soon", card({ due: "2026-11-29" }))).toBe(true);
    expect(run("due:soon", card({ due: "2026-11-30" }))).toBe(false);
  });
  it("handles tomorrow and Monday-to-Sunday weeks", () => {
    expect(run("due:tomorrow", card({ due: "2026-11-27" }))).toBe(true);
    expect(run("due:this-week", card({ due: "2026-11-23" }))).toBe(true); // that Monday
    expect(run("due:this-week", card({ due: "2026-11-29" }))).toBe(true); // that Sunday
    expect(run("due:this-week", card({ due: "2026-11-30" }))).toBe(false);
    expect(run("due:next-week", card({ due: "2026-11-30" }))).toBe(true);
    expect(run("due:next-week", card({ due: "2026-12-07" }))).toBe(false);
  });
  it("handles dates, comparisons and ranges", () => {
    expect(run("due:2026-11-26")).toBe(true);
    expect(run("due:>2026-11-25")).toBe(true);
    expect(run("due:>2026-11-26")).toBe(false);
    expect(run("due:<=2026-11-26")).toBe(true);
    expect(run("due:2026-11-01..2026-11-30")).toBe(true);
    expect(run("due:2026-12-01..2026-12-31")).toBe(false);
  });
  it("reports a date it can't read", () => {
    expect(parseQuery("due:2026-13-45", ctx).problems[0]!.message).toContain("Unknown date");
    expect(parseQuery("due:", ctx).problems[0]!.message).toContain("Say what to filter by");
  });
});

describe("repeat, has, words and negation", () => {
  it("filters by repeat", () => {
    expect(run("repeat:monthly")).toBe(true);
    expect(run("repeat:any")).toBe(true);
    expect(run("repeat:none")).toBe(false);
    expect(run("repeat:none", card({ repeat: "none" }))).toBe(true);
  });
  it("filters by comments", () => {
    expect(run("has:comments")).toBe(false);
    expect(run("has:comments", card({ comments: 2 }))).toBe(true);
    expect(parseQuery("has:notes", ctx).problems[0]!.message).toContain("notes");
  });
  it("matches every word against the title, case-insensitively, and honours quotes", () => {
    expect(run("patel traders")).toBe(true);
    expect(run("PATEL gstr")).toBe(true);
    expect(run('"patel traders"')).toBe(true);
    expect(run('"traders patel"')).toBe(false);
    expect(run("sharma")).toBe(false);
  });
  it("negates filters and words", () => {
    expect(run("-status:done")).toBe(true);
    expect(run("-status:todo")).toBe(false);
    expect(run("-sharma")).toBe(true);
    expect(run("-patel")).toBe(false);
  });
  it("treats an unknown key as plain text, but says when a key isn't built yet", () => {
    expect(parseQuery("re:audit", ctx).words[0]!.text).toBe("re:audit");
    expect(parseQuery("creator:me", ctx).problems[0]!.message).toContain("isn't available yet");
  });
  it("finds tasks that tag someone", () => {
    expect(run("mentions:@ravi", card({ mentions: [3] }))).toBe(true);
    expect(run("mentions:@ravi", card({ mentions: [2] }))).toBe(false);
    expect(run("mentions:me", card({ mentions: [1] }))).toBe(true);
    expect(parseQuery("mentions:@nobody", ctx).problems[0]!.message).toContain("@nobody");
  });
  it("finds a task and everything that refers to it", () => {
    expect(run("ref:#7")).toBe(true); // the task itself
    expect(run("ref:12", card({ refs: [12] }))).toBe(true);
    expect(run("ref:#12")).toBe(false);
    expect(parseQuery("ref:soon", ctx).problems[0]!.message).toContain("task number");
  });
  it("combines different filters with and", () => {
    expect(run("status:todo assignee:@meera due:today patel")).toBe(true);
    expect(run("status:todo assignee:@ravi")).toBe(false);
  });
});

describe("editing the text", () => {
  it("removes one token and tidies the spaces", () => {
    const text = "patel status:todo due:today";
    const token = tokenize(text)[1]!;
    expect(removeToken(text, token)).toBe("patel due:today");
  });
  it("removes every filter for a key", () => {
    expect(removeKey("assignee:@meera x assignee:@ravi", "assignee")).toBe("x");
  });
  it("adds a filter, takes it away again, and swaps one value for another", () => {
    expect(toggleFilter("patel", "due", "overdue")).toBe("patel due:overdue");
    expect(toggleFilter("patel due:overdue", "due", "overdue")).toBe("patel");
    expect(toggleFilter("patel due:overdue", "due", "today")).toBe("patel due:today");
  });
});

describe("suggest", () => {
  it("offers the filter names for an empty box or a partial name", () => {
    expect(suggest("", 0, ctx)!.items.map((i) => i.label)).toEqual(["status:", "assignee:", "due:", "repeat:", "has:", "mentions:", "ref:"]);
    expect(suggest("pat st", 6, ctx)!.items.map((i) => i.insert)).toEqual(["status:"]);
    expect(suggest("zz", 2, ctx)).toBeNull();
  });
  it("offers values after the colon and replaces only the word being typed", () => {
    const s = suggest("patel assignee:@m", 17, ctx)!;
    expect(s.from).toBe(6);
    expect(s.items.map((i) => i.insert)).toEqual(["assignee:me", "assignee:@meera"]);
  });
  it("offers the next value after a comma and keeps a leading minus", () => {
    expect(suggest("assignee:@meera,", 16, ctx)!.items.map((i) => i.insert)).toContain("assignee:@meera,@ravi");
    expect(suggest("-status:d", 9, ctx)!.items.map((i) => i.insert)).toEqual(["-status:doing", "-status:done"]);
  });
  it("offers nothing once the value is complete", () => {
    expect(suggest("status:todo", 11, ctx)).toBeNull();
    expect(suggest("colour:r", 8, ctx)).toBeNull();
  });
});
