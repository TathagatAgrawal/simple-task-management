import { beforeEach, describe, expect, it, vi } from "vitest";

// state.ts reads the browser when it loads (media queries, storage), so each test sets up a stub
// browser first and then imports a fresh copy.
async function load() {
  vi.resetModules();
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {} }));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit = {}) =>
      init.method && init.method !== "GET" ? new Response(null, { status: 204 }) : new Response("{}", { status: 200 }),
    ),
  );
  return import("./state");
}

const card = (id: number, title: string, status: "todo" | "doing" | "done") => ({
  id, title, status, due: "2026-11-20", due_label: "Fri 20 Nov", due_tone: "", repeat: "none", repeat_label: "", comments: 0, assignees: [], mentions: [], refs: [],
});

describe("asking before something that can't be undone", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("resolves true only when the person says yes", async () => {
    const s = await load();
    const yes = s.askConfirm({ title: "t", body: "b", confirmLabel: "Do it" });
    expect(s.confirmRequest.value?.confirmLabel).toBe("Do it");
    s.answerConfirm(true);
    expect(await yes).toBe(true);
    expect(s.confirmRequest.value).toBeNull();

    const no = s.askConfirm({ title: "t", body: "b", confirmLabel: "Do it" });
    s.answerConfirm(false);
    expect(await no).toBe(false);
  });

  it("answers an unanswered question with no when a new one arrives", async () => {
    const s = await load();
    const first = s.askConfirm({ title: "one", body: "", confirmLabel: "Yes" });
    void s.askConfirm({ title: "two", body: "", confirmLabel: "Yes" });
    expect(await first).toBe(false);
    expect(s.confirmRequest.value?.title).toBe("two");
  });

  it("names the task and what goes with it when asking to delete", async () => {
    const s = await load();
    void s.confirmDelete("GSTR-3B", 0);
    expect(s.confirmRequest.value).toMatchObject({ title: "Delete “GSTR-3B”?", danger: true });
    expect(s.confirmRequest.value?.body).toBe("This deletes the task and its history. It can't be undone.");
    void s.confirmDelete("GSTR-3B", 1);
    expect(s.confirmRequest.value?.body).toContain("its 1 comment.");
    void s.confirmDelete("GSTR-3B", 4);
    expect(s.confirmRequest.value?.body).toContain("its 4 comments.");
  });
});

describe("undoing the last change", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("offers to put the card back, and does so", async () => {
    const s = await load();
    s.board.value = { todo: [card(1, "File the return", "todo")], doing: [], done: [] };
    await s.moveTask(1, "done");
    expect(s.undo.value).toMatchObject({ id: 1, from: "todo" });
    expect(s.undo.value?.text).toContain("File the return");

    await s.undoLast();
    expect(s.undo.value).toBeNull();
    const calls = (fetch as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls;
    const patches = calls.filter(([, init]) => init?.method === "PATCH").map(([, init]) => JSON.parse(init.body as string));
    expect(patches).toEqual([{ status: "done" }, { status: "todo" }]);
  });

  it("does not offer another undo after an undo, and forgets the offer after a few seconds", async () => {
    vi.useFakeTimers();
    const s = await load();
    s.board.value = { todo: [card(1, "File the return", "todo")], doing: [], done: [] };
    await s.moveTask(1, "doing");
    expect(s.undo.value).not.toBeNull();
    vi.advanceTimersByTime(6100);
    expect(s.undo.value).toBeNull();
    vi.useRealTimers();
  });
});

const task = (over: Record<string, unknown> = {}) => ({
  id: 1, title: "File the return", notes: "", status: "todo", due: "2026-11-20", due_label: "Fri 20 Nov", due_tone: "", repeat: "none",
  repeat_label: "Never", done_at: null, created_at: "", updated_at: "", assignees: [{ id: 1, name: "Asha" }], updates: [], series: [], ...over,
});

describe("describeEdit", () => {
  it("offers to restore the old due date, written as people say it", async () => {
    const s = await load();
    const offer = s.describeEdit(task() as never, task({ due: "2026-12-04" }) as never, { due: "2026-12-04" });
    expect(offer).toEqual({ text: "Due date changed to Fri 4 Dec", revert: { due: "2026-11-20" } });
  });
  it("offers to restore the title, repeat and assignees", async () => {
    const s = await load();
    expect(s.describeEdit(task() as never, task({ title: "New" }) as never, { title: "New" })?.revert).toEqual({ title: "File the return" });
    expect(s.describeEdit(task() as never, task({ repeat: "monthly", repeat_label: "Monthly" }) as never, { repeat: "monthly" })).toEqual({
      text: "Repeat changed to Monthly",
      revert: { repeat: "none" },
    });
    const two = task({ assignees: [{ id: 1, name: "Asha" }, { id: 2, name: "Meera" }] });
    expect(s.describeEdit(task() as never, two as never, { assignee_ids: [1, 2] })?.revert).toEqual({ assignee_ids: [1] });
  });
  it("offers nothing for notes, several fields at once, or a change that changed nothing", async () => {
    const s = await load();
    expect(s.describeEdit(task() as never, task({ notes: "x" }) as never, { notes: "x" })).toBeNull();
    expect(s.describeEdit(task() as never, task({ title: "A", due: "2026-12-01" }) as never, { title: "A", due: "2026-12-01" })).toBeNull();
    expect(s.describeEdit(task() as never, task() as never, { due: "2026-11-20" })).toBeNull();
  });
});

describe("undoing an edit", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("saves the old value again when Undo is used, without offering another undo", async () => {
    const s = await load();
    const saved: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit = {}) => {
        if (init.method === "PATCH") {
          const patch = JSON.parse(init.body as string);
          saved.push(patch);
          return new Response(JSON.stringify(task(patch)), { status: 200, headers: { "content-type": "application/json" } });
        }
        return new Response("{}", { status: 200 });
      }),
    );
    s.task.value = task() as never;
    s.openTaskId.value = 1;
    await s.saveTask(1, { due: "2026-12-04" });
    expect(s.undo.value).toMatchObject({ id: 1, text: "Due date changed to Fri 4 Dec", revert: { due: "2026-11-20" } });
    await s.undoLast();
    expect(saved).toEqual([{ due: "2026-12-04" }, { due: "2026-11-20" }]);
    expect(s.undo.value).toBeNull();
  });
});

describe("how a task opens", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("opens as a panel by default, and a link opens a page without changing the saved choice", async () => {
    const s = await load();
    expect(s.taskAsPage.value).toBe(false);
    s.openTask(5, { asPage: true });
    expect(s.taskAsPage.value).toBe(true);
    expect(s.taskPageChoice.value).toBe("peek");
    s.closeTask();
    expect(s.taskAsPage.value).toBe(false);
  });
  it("remembers the person's choice of page or panel", async () => {
    const s = await load();
    s.toggleTaskPage();
    expect(s.taskAsPage.value).toBe(true);
    s.toggleTaskPage();
    expect(s.taskAsPage.value).toBe(false);
  });
  it("writes a task's link", async () => {
    const s = await load();
    vi.stubGlobal("location", { origin: "http://tasks", pathname: "/" });
    expect(s.taskLink(12)).toBe("http://tasks/#/task/12");
  });
});

describe("creating a task", () => {
  beforeEach(() => vi.unstubAllGlobals());

  const stub = (calls: string[]) =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit = {}) => {
        calls.push(`${init.method ?? "GET"} ${url}`);
        if (init.method === "POST") return new Response(JSON.stringify({ id: 7, title: "Call the bank" }), { status: 201, headers: { "content-type": "application/json" } });
        return init.method && init.method !== "GET" ? new Response(null, { status: 204 }) : new Response("{}", { status: 200 });
      }),
    );

  it("opens the new task by default", async () => {
    const calls: string[] = [];
    const s = await load();
    stub(calls);
    const id = await s.createTask({ title: "Call the bank", due: "2026-11-26", notes: "", repeat: "none", assignee_ids: [1] });
    expect(id).toBe(7);
    expect(s.openTaskId.value).toBe(7);
    expect(s.undo.value).toBeNull();
  });
  it("can create without opening it, offering to take it back", async () => {
    const calls: string[] = [];
    const s = await load();
    stub(calls);
    await s.createTask({ title: "Call the bank", due: "2026-11-26", notes: "", repeat: "none", assignee_ids: [1] }, { open: false });
    expect(s.openTaskId.value).toBeNull();
    expect(s.undo.value).toMatchObject({ id: 7, text: "Created “Call the bank”", remove: true });
    await s.undoLast();
    expect(calls.some((c) => c.startsWith("DELETE") && c.endsWith("/7"))).toBe(true);
    expect(s.undo.value).toBeNull();
  });
});
