import { describe, expect, it } from "vitest";
import { detectMac, filterShortcuts, goTarget, keyLabel, keyLabels, keysText, SHORTCUT_GROUPS } from "./keys";

describe("detectMac", () => {
  it("recognises Apple platforms", () => {
    expect(detectMac({ platform: "MacIntel" })).toBe(true);
    expect(detectMac({ userAgentData: { platform: "macOS" } })).toBe(true);
    expect(detectMac({ platform: "", userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)" })).toBe(true);
  });
  it("treats Windows, Linux and a missing navigator as not a Mac", () => {
    expect(detectMac({ platform: "Win32" })).toBe(false);
    expect(detectMac({ userAgentData: { platform: "Linux" } })).toBe(false);
    expect(detectMac(undefined)).toBe(false);
  });
});

describe("keyLabel", () => {
  it("writes the command key as ⌘ on a Mac and Ctrl elsewhere", () => {
    expect(keyLabel("Mod", true)).toBe("⌘");
    expect(keyLabel("Mod", false)).toBe("Ctrl");
  });
  it("uses symbols on a Mac and words elsewhere for Enter and Shift", () => {
    expect(keyLabels(["Shift", "Enter"], true)).toEqual(["⇧", "↵"]);
    expect(keyLabels(["Shift", "Enter"], false)).toEqual(["Shift", "Enter"]);
  });
  it("shows letters in capitals and leaves punctuation alone", () => {
    expect(keyLabel("n", false)).toBe("N");
    expect(keyLabel("[", true)).toBe("[");
    expect(keyLabel("/", false)).toBe("/");
  });
});

describe("keysText", () => {
  it("joins with plus on Windows and runs together on a Mac", () => {
    expect(keysText(["Mod", "Enter"], false)).toBe("Ctrl+Enter");
    expect(keysText(["Mod", "Enter"], true)).toBe("⌘↵");
  });
});

describe("filterShortcuts", () => {
  it("returns everything for an empty filter", () => {
    expect(filterShortcuts(SHORTCUT_GROUPS, "  ", false)).toHaveLength(SHORTCUT_GROUPS.length);
  });
  it("matches what a shortcut does, case-insensitively, and drops empty groups", () => {
    const result = filterShortcuts(SHORTCUT_GROUPS, "NEW TASK", false);
    expect(result).toHaveLength(1);
    expect(result[0]!.items.map((i) => i.what)).toEqual(["Start a new task"]);
  });
  it("matches the keys as they are written on this computer", () => {
    const win = filterShortcuts(SHORTCUT_GROUPS, "ctrl", false);
    expect(win.flatMap((g) => g.items.map((i) => i.what))).toEqual(["Open the command menu", "Fold or open the sidebar", "Mark it done", "Open the full form with what you typed", "Post your update"]);
    expect(filterShortcuts(SHORTCUT_GROUPS, "ctrl", true)).toEqual([]);
  });
  it("returns nothing when no shortcut matches", () => {
    expect(filterShortcuts(SHORTCUT_GROUPS, "zzz", false)).toEqual([]);
  });
});

describe("goTarget", () => {
  it("maps the second key of a G shortcut to a view", () => {
    expect(["o", "B", "i"].map(goTarget)).toEqual(["overview", "board", "inbox"]);
  });
  it("ignores other keys", () => {
    expect(goTarget("x")).toBeNull();
    expect(goTarget("Enter")).toBeNull();
  });
});
