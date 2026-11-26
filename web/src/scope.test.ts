import { describe, expect, it } from "vitest";
import {
  deriveSummary, EVERYONE, inScope, MINE, parseScope, type Scope, scopeLabel, toggleMineEveryone, togglePerson, toggleUnassigned,
} from "./scope";

const card = (id: number, due: string, assignees: number[], status = "todo") =>
  ({
    id, title: `Task ${id}`, status, due, due_label: due, due_tone: "", repeat: "none", repeat_label: "", comments: 0,
    assignees: assignees.map((a) => ({ id: a, name: a === 1 ? "Asha Iyer" : a === 2 ? "Meera Shah" : "Ravi Kumar" })),
  }) as never;

describe("parseScope", () => {
  it("brings an older saved choice up to date", () => {
    expect(parseScope(null, "me")).toEqual(MINE);
    expect(parseScope(null, "all")).toEqual(EVERYONE);
    expect(parseScope(null, "none")).toEqual({ mode: "custom", people: [], unassigned: true });
    expect(parseScope(null, "7")).toEqual({ mode: "custom", people: [7], unassigned: false });
    expect(parseScope(null, null)).toEqual(MINE);
  });
  it("reads what it saved and ignores anything damaged", () => {
    const saved = JSON.stringify({ mode: "custom", people: [2, 3], unassigned: false });
    expect(parseScope(saved, "all")).toEqual({ mode: "custom", people: [2, 3], unassigned: false });
    expect(parseScope("{nonsense", "all")).toEqual(EVERYONE);
    expect(parseScope(JSON.stringify({ mode: "custom", people: ["x"] }), null)).toEqual(MINE);
  });
});

describe("inScope", () => {
  it("applies mine, everyone and picked people", () => {
    expect(inScope([1, 2], MINE, 1)).toBe(true);
    expect(inScope([2], MINE, 1)).toBe(false);
    expect(inScope([], EVERYONE, 1)).toBe(true);
    const picked: Scope = { mode: "custom", people: [2, 3], unassigned: false };
    expect(inScope([3], picked, 1)).toBe(true);
    expect(inScope([1], picked, 1)).toBe(false);
  });
  it("matches tasks nobody owns only when asked to", () => {
    expect(inScope([], { mode: "custom", people: [], unassigned: true }, 1)).toBe(true);
    expect(inScope([], { mode: "custom", people: [2], unassigned: false }, 1)).toBe(false);
  });
});

describe("changing the scope", () => {
  it("starts a custom pick from a person, adds more, and returns to mine when emptied", () => {
    const one = togglePerson(MINE, 2);
    expect(one).toEqual({ mode: "custom", people: [2], unassigned: false });
    const two = togglePerson(one, 3);
    expect(two.people).toEqual([2, 3]);
    expect(togglePerson(togglePerson(two, 3), 2)).toEqual(MINE);
  });
  it("adds and removes unassigned", () => {
    const u = toggleUnassigned(EVERYONE);
    expect(u).toEqual({ mode: "custom", people: [], unassigned: true });
    expect(toggleUnassigned(u)).toEqual(MINE);
  });
  it("flips between mine and everyone", () => {
    expect(toggleMineEveryone(MINE)).toEqual(EVERYONE);
    expect(toggleMineEveryone(EVERYONE)).toEqual(MINE);
    expect(toggleMineEveryone({ mode: "custom", people: [2], unassigned: false })).toEqual(MINE);
  });
});

describe("scopeLabel", () => {
  const names = { 2: "Meera", 3: "Ravi" };
  it("names the scope in a few words", () => {
    expect(scopeLabel(MINE, names)).toBe("Mine");
    expect(scopeLabel(EVERYONE, names)).toBe("Everyone");
    expect(scopeLabel({ mode: "custom", people: [2], unassigned: false }, names)).toBe("Meera");
    expect(scopeLabel({ mode: "custom", people: [2, 3], unassigned: true }, names)).toBe("Meera +2");
    expect(scopeLabel({ mode: "custom", people: [], unassigned: true }, names)).toBe("Unassigned");
  });
});

describe("deriveSummary", () => {
  const today = "2026-11-26";
  const cards = [
    card(1, "2026-11-20", [1]),
    card(2, "2026-11-22", [2]),
    card(3, "2026-11-26", [1, 2]),
    card(4, "2026-11-28", [3]),
    card(5, "2026-11-19", [], "done"),
    card(6, "2027-01-01", [1]),
  ];
  it("groups my open tasks by deadline and counts every overdue task in the firm", () => {
    const s = deriveSummary(cards, MINE, 1, today);
    expect(s.overdue.map((i) => i.id)).toEqual([1]);
    expect(s.today.map((i) => i.id)).toEqual([3]);
    expect(s.soon).toEqual([]);
    expect(s.firm_overdue).toBe(2);
    expect(s.others_overdue).toEqual([{ id: 2, title: "Task 2", due_label: "2026-11-22", people: "Meera" }]);
  });
  it("shows everything for everyone and hides nothing", () => {
    const s = deriveSummary(cards, EVERYONE, 1, today);
    expect(s.overdue.map((i) => i.id)).toEqual([1, 2]);
    expect(s.soon.map((i) => i.id)).toEqual([4]);
    expect(s.others_overdue).toEqual([]);
  });
  it("orders by due date then id and ignores done tasks", () => {
    const s = deriveSummary([card(9, "2026-11-20", [1]), card(8, "2026-11-20", [1]), card(7, "2026-11-10", [1], "done")], MINE, 1, today);
    expect(s.overdue.map((i) => i.id)).toEqual([8, 9]);
  });
  it("names at most three hidden overdue tasks", () => {
    const many = [1, 2, 3, 4, 5].map((i) => card(i, "2026-11-01", [3]));
    const s = deriveSummary(many, MINE, 1, today);
    expect(s.firm_overdue).toBe(5);
    expect(s.others_overdue).toHaveLength(3);
  });
});
