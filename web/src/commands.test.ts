import { describe, expect, it } from "vitest";
import { fuzzyScore, matchIndices, rankItems } from "./commands";

describe("fuzzyScore", () => {
  it("matches letters in order and rejects other orders", () => {
    expect(fuzzyScore("gst", "GSTR-3B - Patel Traders")).toBeGreaterThan(0);
    expect(fuzzyScore("tsg", "GSTR-3B")).toBe(0);
    expect(fuzzyScore("xyz", "New task")).toBe(0);
  });
  it("scores the start of the text and whole words above scattered letters", () => {
    expect(fuzzyScore("new", "New task")).toBeGreaterThan(fuzzyScore("new", "Switch to dark theme"));
    expect(fuzzyScore("patel", "GSTR-3B - Patel Traders")).toBeGreaterThan(fuzzyScore("ptl", "GSTR-3B - Patel Traders"));
  });
  it("ignores case and spaces in the query", () => {
    expect(fuzzyScore("NEW TASK", "New task")).toBeGreaterThan(0);
  });
});

describe("matchIndices", () => {
  it("returns the typed text's place when it appears whole", () => {
    expect(matchIndices("task", "New task")).toEqual([4, 5, 6, 7]);
  });
  it("returns scattered places for an abbreviation and null for no match", () => {
    expect(matchIndices("nt", "New task")).toEqual([0, 4]);
    expect(matchIndices("zz", "New task")).toBeNull();
    expect(matchIndices("", "New task")).toEqual([]);
  });
});

describe("rankItems", () => {
  const items = [
    { title: "New task", aliases: "add create" },
    { title: "Mark done", aliases: "finish complete" },
    { title: "GSTR-3B - Patel Traders", taskId: 12 },
    { title: "ITR - R. Sharma", taskId: 5 },
  ];
  it("keeps the order for an empty query", () => {
    expect(rankItems(items, "  ")).toEqual(items);
  });
  it("finds an item by an alias", () => {
    expect(rankItems(items, "finish")[0]!.title).toBe("Mark done");
    expect(rankItems(items, "create")[0]!.title).toBe("New task");
  });
  it("puts a task number first, with or without the hash", () => {
    expect(rankItems(items, "12")[0]!.taskId).toBe(12);
    expect(rankItems(items, "#5")[0]!.taskId).toBe(5);
  });
  it("drops items that don't match and ranks closer matches higher", () => {
    expect(rankItems(items, "zzz")).toEqual([]);
    expect(rankItems(items, "sharma").map((i) => i.title)).toEqual(["ITR - R. Sharma"]);
  });
});
