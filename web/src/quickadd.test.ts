import { describe, expect, it } from "vitest";
import { parseQuickAdd, type QuickCtx } from "./quickadd";

// Thursday 26 November 2026.
const ctx: QuickCtx = {
  today: "2026-11-26",
  meId: 1,
  people: [
    { id: 1, username: "asha", name: "Asha Iyer" },
    { id: 2, username: "meera", name: "Meera Shah" },
    { id: 3, username: "ravi", name: "Ravi Kumar" },
  ],
};
const p = (text: string) => parseQuickAdd(text, ctx);

describe("the whole line", () => {
  it("reads a title, a person, a date and a repeat", () => {
    const r = p("GSTR-3B Mehta & Co @meera fri monthly");
    expect(r).toMatchObject({ title: "GSTR-3B Mehta & Co", assigneeIds: [2], due: "2026-11-27", repeat: "monthly" });
    expect(r.notes).toEqual(["Fri 27 Nov", "Monthly"]);
  });
  it("leaves a plain title alone", () => {
    expect(p("Call the bank")).toMatchObject({ title: "Call the bank", assigneeIds: [], due: null, repeat: null });
  });
  it("gives an empty line an empty title", () => {
    expect(p("   ").title).toBe("");
  });
});

describe("people", () => {
  it("matches a username, a first name and several people, wherever the @ is", () => {
    expect(p("@ravi review @meera").assigneeIds).toEqual([3, 2]);
    expect(p("review @Meera").assigneeIds).toEqual([2]);
    expect(p("review @rav").assigneeIds).toEqual([3]);
  });
  it("keeps the title free of the @names and ignores a repeated one", () => {
    expect(p("@meera chase @meera").title).toBe("chase");
    expect(p("@meera chase @meera").assigneeIds).toEqual([2]);
  });
  it("leaves an unknown or ambiguous @name in the title and says so", () => {
    const r = p("ask @zed about it");
    expect(r.title).toBe("ask @zed about it");
    expect(r.unknownMentions).toEqual(["zed"]);
    const twins: QuickCtx = { ...ctx, people: [...ctx.people, { id: 4, username: "ravindra", name: "Ravindra Rao" }] };
    expect(parseQuickAdd("ping @rav", twins).unknownMentions).toEqual(["rav"]); // two people start with "rav"
    expect(parseQuickAdd("ping @ravi", twins).assigneeIds).toEqual([3]); // an exact username still wins
  });
});

describe("dates", () => {
  it("reads today, tomorrow and the end of the month", () => {
    expect(p("x today").due).toBe("2026-11-26");
    expect(p("x tomorrow").due).toBe("2026-11-27");
    expect(p("x tmr").due).toBe("2026-11-27");
    expect(p("x eom").due).toBe("2026-11-30");
  });
  it("reads a weekday as the next one after today, and next <weekday> as the one in next week", () => {
    expect(p("x thu").due).toBe("2026-12-03"); // today is Thursday: a week on
    expect(p("x mon").due).toBe("2026-11-30");
    expect(p("x sun").due).toBe("2026-11-29");
    expect(p("x next mon").due).toBe("2026-11-30");
    expect(p("x next fri").due).toBe("2026-12-04");
    expect(p("x next sun").due).toBe("2026-12-06");
  });
  it("reads offsets", () => {
    expect(p("x +3d").due).toBe("2026-11-29");
    expect(p("x +2w").due).toBe("2026-12-10");
    expect(p("x in 3 days").due).toBe("2026-11-29");
    expect(p("x in 2 weeks").due).toBe("2026-12-10");
  });
  it("reads a day and month in either order, rolling to next year once past", () => {
    expect(p("x 15 dec").due).toBe("2026-12-15");
    expect(p("x dec 15").due).toBe("2026-12-15");
    expect(p("x 5 jan").due).toBe("2027-01-05");
    expect(p("x 20 nov").due).toBe("2027-11-20");
    expect(p("x 26 nov").due).toBe("2026-11-26");
  });
  it("reads written-out dates, day/month and ISO", () => {
    expect(p("x 15 december 2027").due).toBe("2027-12-15");
    expect(p("x 15/12").due).toBe("2026-12-15");
    expect(p("x 15/12/2026").due).toBe("2026-12-15");
    expect(p("x 2026-12-15").due).toBe("2026-12-15");
  });
  it("rejects dates that do not exist", () => {
    expect(p("x 31 feb").due).toBeNull();
    expect(p("x 31 feb").title).toBe("x 31 feb");
    expect(p("x 32/1").due).toBeNull();
  });
  it("reads a date only at the end of the line", () => {
    const r = p("Tomorrow's meeting notes");
    expect(r.due).toBeNull();
    expect(r.title).toBe("Tomorrow's meeting notes");
    expect(p("File fri return").due).toBeNull();
  });
});

describe("repeat", () => {
  it("reads the repeat words at the end, with or without a date", () => {
    expect(p("Payroll monthly").repeat).toBe("monthly");
    expect(p("Payroll annually").repeat).toBe("yearly");
    expect(p("Payroll fri weekly")).toMatchObject({ repeat: "weekly", due: "2026-11-27", title: "Payroll" });
    expect(p("Payroll weekly fri")).toMatchObject({ repeat: "weekly", due: "2026-11-27", title: "Payroll" });
  });
  it("keeps a repeat word that starts the title", () => {
    expect(p("Monthly payroll").repeat).toBeNull();
    expect(p("Monthly payroll").title).toBe("Monthly payroll");
  });
});

describe("a line made only of a date or repeat", () => {
  it("is the title, not a date", () => {
    expect(p("tomorrow")).toMatchObject({ title: "tomorrow", due: null });
    expect(p("monthly")).toMatchObject({ title: "monthly", repeat: null });
  });
  it("is still a person when only the @ is there", () => {
    expect(p("@meera").assigneeIds).toEqual([2]);
  });
});
