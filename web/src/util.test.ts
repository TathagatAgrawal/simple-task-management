import { describe, expect, it } from "vitest";
import { avatarTone, badgeText, groupNotifications, initials, isBefore, deadlineBucket, migrateView, quickDueOptions, sidebarStartsCollapsed, splitTaskRefs } from "./util";

describe("initials", () => {
  it("takes the first letters of up to two words", () => {
    expect(initials("Asha Iyer")).toBe("AI");
    expect(initials("meera")).toBe("M");
    expect(initials("A B C")).toBe("AB");
    expect(initials("   ")).toBe("?");
  });
});

describe("avatarTone", () => {
  it("cycles through three tones", () => {
    expect([1, 2, 3, 4].map(avatarTone)).toEqual(["b", "c", "a", "b"]);
  });
});

describe("splitTaskRefs", () => {
  it("turns #42 into a task reference and keeps the text around it", () => {
    expect(splitTaskRefs("Continued from #7 (due Mon)")).toEqual([
      { text: "Continued from " },
      { taskId: 7, text: "#7" },
      { text: " (due Mon)" },
    ]);
  });
  it("leaves apostrophes and plain text alone", () => {
    expect(splitTaskRefs("I'll file it")).toEqual([{ text: "I'll file it" }]);
    expect(splitTaskRefs("")).toEqual([]);
  });
});

const n = (id: number, task: number | null, read = false) => ({
  id,
  task_id: task,
  title: `Task ${task}`,
  read,
  due_label: null,
  due_tone: "",
});

describe("groupNotifications", () => {
  it("folds consecutive changes to one task into one row, newest first", () => {
    const groups = groupNotifications([n(9, 1), n(8, 1), n(7, 2), n(6, 1)]);
    expect(groups.map((g) => g.items.map((i) => i.id))).toEqual([[9, 8], [7], [6]]);
    expect(groups[0]!.title).toBe("Task 1");
  });
  it("keeps read and unread apart", () => {
    const groups = groupNotifications([n(9, 1), n(8, 1, true), n(7, 1, true)]);
    expect(groups.map((g) => [g.read, g.items.length])).toEqual([
      [false, 1],
      [true, 2],
    ]);
  });
  it("never folds notifications about deleted tasks together", () => {
    expect(groupNotifications([n(3, null), n(2, null)])).toHaveLength(2);
  });
});

describe("badgeText", () => {
  it("never grows past 99+", () => {
    expect([0, 9, 10, 99, 100, 5000].map(badgeText)).toEqual(["0", "9", "10", "99", "99+", "99+"]);
  });
});

describe("isBefore", () => {
  it("compares ISO dates", () => {
    expect(isBefore("2026-11-13", "2026-11-14")).toBe(true);
    expect(isBefore("2026-11-14", "2026-11-14")).toBe(false);
    expect(isBefore("2027-01-01", "2026-11-14")).toBe(false);
  });
});

describe("migrateView", () => {
  it("brings the old tab names up to date", () => {
    expect(migrateView("soon")).toBe("overview");
    expect(migrateView("alerts")).toBe("inbox");
  });
  it("keeps current names and rejects anything else", () => {
    expect(migrateView("board")).toBe("board");
    expect(migrateView("me")).toBe("me");
    expect(migrateView("nonsense")).toBeNull();
    expect(migrateView(null)).toBeNull();
  });
});

describe("sidebarStartsCollapsed", () => {
  it("follows what the person chose", () => {
    expect(sidebarStartsCollapsed("1", 1600)).toBe(true);
    expect(sidebarStartsCollapsed("0", 800)).toBe(false);
  });
  it("starts folded on a narrow window when nothing was chosen", () => {
    expect(sidebarStartsCollapsed(null, 1099)).toBe(true);
    expect(sidebarStartsCollapsed(null, 1100)).toBe(false);
  });
});

describe("deadlineBucket", () => {
  it("sorts a due date into overdue, today, the next 3 days or none", () => {
    const today = "2026-11-26";
    expect(deadlineBucket("2026-11-25", today)).toBe("overdue");
    expect(deadlineBucket("2026-11-26", today)).toBe("today");
    expect(deadlineBucket("2026-11-27", today)).toBe("soon");
    expect(deadlineBucket("2026-11-29", today)).toBe("soon");
    expect(deadlineBucket("2026-11-30", today)).toBeNull();
  });
  it("counts across a month end", () => {
    expect(deadlineBucket("2026-12-01", "2026-11-29")).toBe("soon");
    expect(deadlineBucket("2026-12-02", "2026-11-29")).toBe("soon");
    expect(deadlineBucket("2026-12-03", "2026-11-29")).toBeNull();
  });
});

describe("quickDueOptions", () => {
  it("offers today, tomorrow, the coming Monday and a week on", () => {
    // Thursday 26 November 2026
    expect(quickDueOptions("2026-11-26").map((o) => [o.label, o.iso])).toEqual([
      ["Today", "2026-11-26"],
      ["Tomorrow", "2026-11-27"],
      ["Next Monday", "2026-11-30"],
      ["In a week", "2026-12-03"],
    ]);
  });
  it("never calls today the next Monday, even on a Monday or a Sunday", () => {
    expect(quickDueOptions("2026-11-30")[2]!.iso).toBe("2026-12-07"); // Monday
    expect(quickDueOptions("2026-11-29")[2]!.iso).toBe("2026-11-30"); // Sunday
  });
  it("crosses a year end", () => {
    expect(quickDueOptions("2026-12-31").map((o) => o.iso)).toEqual(["2026-12-31", "2027-01-01", "2027-01-04", "2027-01-07"]);
  });
});
