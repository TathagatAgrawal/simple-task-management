// The app's shared state (signals) and everything that changes it: loading data from the API and
// saving changes back. Components read the signals and call these functions; only this file and
// ``api/client.ts`` know how the server is reached.
import { computed, effect, signal } from "@preact/signals";
import { alertState, forgetDevice, refreshPush, setIconBadge, showOsAlerts, showToasts, systemAlerts } from "./alerts";
import { api, ApiError, setCsrf, setSuccessHandler } from "./api/client";
import type {
  Board, Card, Me, Meta, Mode, Notification, Person, Settings, Status, Summary, Task, TaskIn,
  TaskPatch, Theme, UpdateInfo,
} from "./api/types";
import { hasAssigneeClause, matchesParsed, parseQuery, toggleFilter, type Ctx as QueryCtx } from "./query";
import { deriveSummary, EVERYONE, inScope, parseScope, scopeLabel, type Scope } from "./scope";
import { type Deadline, isBefore, migrateView, recall, remember, sidebarStartsCollapsed, type View } from "./util";

export type Tab = View;
export type Seg = Status;
export type ModalName = "new-task" | "password" | "people" | "notif-settings" | "updates" | "shortcuts" | "scope" | "commands";

const SEGS: Seg[] = ["todo", "doing", "done"];

/** A saved choice from localStorage, if it is still one of the allowed values. */
function remembered<T extends string>(key: string, allowed: T[], fallback: T): T {
  const value = recall(key);
  return allowed.find((a) => a === value) ?? fallback;
}

// ---- state ------------------------------------------------------------------------------
/** The signed-in person; ``undefined`` while we're still finding out, ``null`` when signed out. */
export const me = signal<Me | null | undefined>(undefined);
export const meta = signal<Meta | null>(null);
export const people = signal<Person[]>([]);

/** Whose tasks the Board and the Overview show. Worked out in the browser from everyone's tasks, so any mix of people is one click. */
export const scope = signal<Scope>(parseScope(recall("tb-scope"), recall("tb-who")));
export const doneDays = signal(14);
export const board = signal<Board | null>(null);

export const openTaskId = signal<number | null>(null);
/** How a task opens: a "peek" panel beside the board, or a full "page". The choice is remembered; a link opens a page without changing it. */
export const taskPageChoice = signal<"peek" | "page">(recall("tb-task-page") === "page" ? "page" : "peek");
export const taskPageOverride = signal<"page" | null>(null);
export const taskAsPage = computed(() => (taskPageOverride.value ?? taskPageChoice.value) === "page");

/** Switch the open task between the peek panel and the full page, and remember which the person prefers. */
export function toggleTaskPage(): void {
  taskPageChoice.value = taskAsPage.value ? "peek" : "page";
  taskPageOverride.value = null;
  remember("tb-task-page", taskPageChoice.value);
}

/** The address of a task that opens it in any tab. */
export const taskLink = (id: number): string => `${location.origin}${location.pathname}#/task/${id}`;
export const task = signal<Task | null>(null);

/** Whether a newer version is waiting on GitHub (admins only; null for everyone else). */
export const updateInfo = signal<UpdateInfo | null>(null);

export const notifications = signal<Notification[]>([]);
export const unread = signal(0);
export const newest = signal(0);
export const settings = signal<Settings | null>(null);

export const banner = signal("");
export const search = signal("");
// ---- the search box's filter language, and what it does to the Board and the Overview ----
/** The typed filters, read against today's date and the people the firm has. */
export const queryCtx = computed<QueryCtx>(() => ({ meId: me.value?.id ?? 0, today: meta.value?.today ?? "", people: people.value }));
export const parsedQuery = computed(() => parseQuery(search.value, queryCtx.value));
/** Whether a card passes what is typed in the search box. */
export const cardMatches = (card: Card): boolean => matchesParsed(card, parsedQuery.value, queryCtx.value);
/** True while the search box itself names whose tasks to show. */
export const hasAssigneeFilter = computed(() => hasAssigneeClause(parsedQuery.value));
/** The scope in force: a typed assignee: filter takes over from the Mine / Everyone / people buttons. */
export const effectiveScope = computed<Scope>(() => (hasAssigneeClause(parsedQuery.value) ? EVERYONE : scope.value));

/** The deadline groups for the chosen scope and search, worked out from the board (the same rules as the server's summary). */
export const summary = computed<Summary | null>(() => {
  const b = board.value;
  const user = me.value;
  const m = meta.value;
  if (!b || !user || !m) return null;
  return deriveSummary([...b.todo, ...b.doing, ...b.done], effectiveScope.value, user.id, m.today, cardMatches);
});
/** The board with only the tasks in the chosen scope. */
export const scopedBoard = computed<Board | null>(() => {
  const b = board.value;
  const user = me.value;
  if (!b || !user) return null;
  const s = effectiveScope.value;
  if (s.mode === "everyone") return b;
  const keep = (c: Card) => inScope(c.assignees.map((a) => a.id), s, user.id);
  return { todo: b.todo.filter(keep), doing: b.doing.filter(keep), done: b.done.filter(keep) };
});
/** The scoped board with only the tasks that also pass the search box. */
export const filteredBoard = computed<Board | null>(() => {
  const b = scopedBoard.value;
  if (!b) return null;
  if (!search.value.trim()) return b;
  return { todo: b.todo.filter(cardMatches), doing: b.doing.filter(cardMatches), done: b.done.filter(cardMatches) };
});

/** Narrow to one deadline group by adding due:<group> to the search box, or lift it by taking the filter out again. */
export function toggleDeadline(group: Deadline): void {
  setSearch(toggleFilter(search.value, "due", group));
}
/** What a screen reader should hear after something happens that has no visible message. */
export const liveMessage = signal("");
/** A card that should take keyboard focus once it has been re-rendered in its new column. */
export const focusCardId = signal<number | null>(null);
/** Where the last save of a task field stands, and the problem (if any) next to the field. */
export const saveStatus = signal<"idle" | "saving" | "saved" | "error">("idle");
export const fieldErrors = signal<Record<string, string>>({});
/** Whether the bell's panel is open (the bell reports it to assistive technology). */
export const panelOpen = signal(false);
export const modal = signal<ModalName | null>(null);
/** The small menu over a focused card: S to change its status, A to assign it, D to set its due date. */
export type CardMenuKind = "status" | "assign" | "due" | "repeat";
export const cardMenu = signal<{ kind: CardMenuKind; id: number; left: number; top: number; bottom: number } | null>(null);
let cardMenuClosedAt = 0;
let cardMenuReturn: HTMLElement | null = null;

/** Open one of the card menus beside a card. */
export function openCardMenu(kind: CardMenuKind, id: number, from: HTMLElement): void {
  const r = from.getBoundingClientRect();
  cardMenuReturn = from;
  cardMenu.value = { kind, id, left: r.left, top: r.top, bottom: r.bottom };
}

/** Close the card menu and give the keyboard back to its card. */
export function closeCardMenu(): void {
  const open = cardMenu.value;
  cardMenu.value = null;
  if (!open) return;
  cardMenuClosedAt = Date.now();
  requestAnimationFrame(() => {
    const back = cardMenuReturn?.isConnected ? cardMenuReturn : document.querySelector<HTMLElement>(`[data-task-id="${open.id}"]`);
    back?.focus();
  });
}

/** True just after a card menu closed, so the Enter that chose an item doesn't also open the task it returns to. */
export const cardMenuJustClosed = (): boolean => Date.now() - cardMenuClosedAt < 450;

export const cardActions = signal<{ id: number; title: string; status: Status } | null>(null);
export const tab = signal<Tab>(migrateView(recall("tb-tab")) ?? "overview");
/** Whether the sidebar is folded to its icon rail (computers only; a phone has the bottom bar instead). */
export const sidebarCollapsed = signal(sidebarStartsCollapsed(recall("tb-side"), window.innerWidth));
export const seg = signal<Seg>(remembered("tb-seg", SEGS, "todo"));

// While a card is being dragged or swiped, background refreshes wait so the board doesn't jump.
const drag = { active: false, dirty: false };

// ---- small helpers ---------------------------------------------------------------------
/** Show a message in the error banner. It stays until dismissed or the next change succeeds. */
export function showBanner(message: string): void {
  banner.value = message;
}

export function dismissBanner(): void {
  banner.value = "";
}

// Once something saves successfully again, an old error message is out of date.
setSuccessHandler(dismissBanner);

/** Show an error from the API in the banner. */
export function fail(error: unknown): void {
  showBanner(error instanceof ApiError ? error.message : "Something went wrong. Please try again.");
}

/** Run a refresh so that overlapping requests collapse into one extra run at most. */
function coalesced(load: () => Promise<void>): () => Promise<void> {
  let running = false;
  let again = false;
  return async function run() {
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      await load();
    } catch (error) {
      fail(error);
    } finally {
      running = false;
    }
    if (again) {
      again = false;
      await run();
    }
  };
}

/** Whether the window is phone-sized, where a task is always a full-screen sheet and never sits beside the sidebar. */
export const isPhoneWidth = (): boolean => typeof window !== "undefined" && window.matchMedia("(max-width: 640px)").matches;

/** Close a task that is open as a full page, and step the address bar back from its link. */
export function closeTaskPage(): void {
  const hadEntry = !!(history.state && history.state.tbTask);
  closeTask();
  if (hadEntry) history.back();
  else history.replaceState(null, "", location.pathname + location.search);
}

export function setTab(value: Tab): void {
  // Choosing a view while a task fills the page takes you out of the task, as clicking a link in a sidebar should.
  if (openTaskId.value !== null && taskAsPage.value && !isPhoneWidth()) closeTaskPage();
  tab.value = value;
  remember("tb-tab", value);
  window.scrollTo(0, 0);
}

/** Fold the sidebar to its icons, or open it again, and remember the choice on this device. */
export function toggleSidebar(): void {
  sidebarCollapsed.value = !sidebarCollapsed.value;
  remember("tb-side", sidebarCollapsed.value ? "1" : "0");
}

export function setSeg(value: Seg): void {
  seg.value = value;
  remember("tb-seg", value);
}

/** Choose whose tasks to show. Nothing is fetched: the board already holds everyone's. */
export function setScope(next: Scope): void {
  scope.value = next;
  remember("tb-scope", JSON.stringify(next));
  const names = Object.fromEntries(people.value.map((p) => [p.id, p.name.split(" ")[0]!]));
  liveMessage.value = `Showing ${scopeLabel(next, names).toLowerCase()} tasks`;
}

let searchLoadedOlder = false;

/** Set the search box's text (words and key:value filters). A search also loads older Done tasks, so they can be found. */
export function setSearch(query: string): void {
  search.value = query;
  if (query.trim() && doneDays.value < 1000) {
    doneDays.value = 3650;
    searchLoadedOlder = true;
    void refreshBoard();
  } else if (!query.trim() && searchLoadedOlder) {
    doneDays.value = 14;
    searchLoadedOlder = false;
    void refreshBoard();
  }
}

export function showOlder(): void {
  searchLoadedOlder = false;
  doneDays.value = 3650;
  void refreshBoard();
}

export function applyTheme(theme: Theme): void {
  if (theme === "system") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", theme);
}

// The phone layout's CSS keys off these attributes on <body>.
effect(() => {
  if (me.value && !me.value.must_change_password) {
    document.body.dataset.tab = tab.value;
    document.body.dataset.seg = seg.value;
  } else {
    delete document.body.dataset.tab;
    delete document.body.dataset.seg;
  }
});

effect(() => {
  document.title = unread.value ? `(${unread.value}) Tasks` : "Tasks";
});

// ---- drag / swipe pause --------------------------------------------------------------------
export function setDragging(active: boolean): void {
  drag.active = active;
  if (!active && drag.dirty) {
    drag.dirty = false;
    void refreshBoard();
  }
}

export function isDragging(): boolean {
  return drag.active;
}

// ---- loading ---------------------------------------------------------------------------------
export const refreshBoard = coalesced(async () => {
  if (!me.value || me.value.must_change_password) return;
  if (drag.active) {
    drag.dirty = true;
    return;
  }
  board.value = await api.board("all", doneDays.value);
});

export const refreshTask = coalesced(async () => {
  const id = openTaskId.value;
  if (id === null) return;
  try {
    const t = await api.task(id);
    if (openTaskId.value === id) task.value = t;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      closeTask(); // it was deleted
      return;
    }
    throw error;
  }
});

export const refreshPeople = coalesced(async () => {
  people.value = await api.people();
});

export const refreshUpdate = coalesced(async () => {
  if (!me.value?.is_admin) return;
  updateInfo.value = await api.update();
});

export const refreshMeta = coalesced(async () => {
  meta.value = await api.meta();
});

// Announcements. A page remembers, in memory, the newest notification it has shown as a message,
// so each open tab announces on its own: two tabs never take each other's messages. A hidden tab
// announces nothing and waits, so what arrived meanwhile appears when the person comes back.
// Desktop alerts use a marker shared between tabs (so they fire once), and only move it when an
// alert was actually sent or the person was looking at the page.
let toastSeen: number | null = null;

export const refreshNotifications = coalesced(async () => {
  const user = me.value;
  if (!user) return;
  const [counts, list] = await Promise.all([api.unread(), api.notifications()]);
  unread.value = counts.unread;
  newest.value = counts.newest;
  notifications.value = list;

  const announceable = list.filter((n) => !n.read && n.announce);
  const looking = document.visibilityState === "visible";
  const focused = looking && document.hasFocus();

  // When this device gets system alerts (push), the page shows none of its own: only the bell number.
  const bySystem = systemAlerts();
  if (bySystem) setIconBadge(counts.unread);

  if (toastSeen === null) toastSeen = counts.newest; // a fresh page announces nothing old
  if (looking) {
    const fresh = announceable.filter((n) => n.id > (toastSeen ?? 0)).reverse();
    toastSeen = Math.max(toastSeen, counts.newest);
    // While the list itself is open the new row appears in it, so a message would only cover its tools.
    const listOpen = panelOpen.value || (tab.value === "inbox" && window.matchMedia("(max-width: 640px)").matches);
    if (fresh.length && !listOpen && !bySystem) showToasts(fresh);
  }

  const osKey = "tb-os-alerted-" + user.id;
  const stored = recall(osKey);
  const osSeen = stored === null ? counts.newest : Number(stored);
  if (alertState.value === "on" && !focused && !bySystem) {
    const fresh = announceable.filter((n) => n.id > osSeen).reverse();
    if (fresh.length) {
      showOsAlerts(fresh);
      remember(osKey, String(Math.max(osSeen, counts.newest)));
    }
  } else if (alertState.value !== "on" || looking || bySystem) {
    remember(osKey, String(Math.max(osSeen, counts.newest)));
  }
});

export const refreshSettings = coalesced(async () => {
  settings.value = await api.settings();
});

/** Reload everything the page shows. */
export async function refreshAll(): Promise<void> {
  await Promise.all([
    refreshBoard(),
    refreshTask(),
    refreshPeople(),
    refreshNotifications(),
    refreshMeta(),
    refreshUpdate(),
  ]);
}

// ---- signing in and out ----------------------------------------------------------------
/** Take a signed-in person: remember their CSRF token, apply their theme, load the page's data. */
export function startSession(user: Me): void {
  setCsrf(user.csrf_token);
  applyTheme(user.theme);
  me.value = user;
  if (!user.must_change_password) {
    void refreshAll();
    void refreshPush();
  }
}

export function endSession(): void {
  me.value = null;
  board.value = null;
  task.value = null;
  openTaskId.value = null;
  notifications.value = [];
  unread.value = 0;
  newest.value = 0;
  modal.value = null;
  setIconBadge(0);
}

export async function signIn(username: string, password: string): Promise<void> {
  const session = await api.signIn(username, password);
  startSession(session.user);
}

export async function signOut(): Promise<void> {
  try {
    await forgetDevice();
    await api.signOut();
  } finally {
    endSession();
  }
}

export async function changeOwnPassword(current: string, next: string, again: string): Promise<void> {
  await api.changePassword(current, next, again);
  const fresh = await api.me();
  startSession(fresh);
}

export async function chooseTheme(theme: Theme): Promise<void> {
  applyTheme(theme);
  try {
    const updated = await api.setTheme(theme);
    me.value = updated;
  } catch (error) {
    fail(error);
  }
}

// ---- tasks -------------------------------------------------------------------------------
export function openTask(id: number, options: { asPage?: boolean } = {}): void {
  if (options.asPage) taskPageOverride.value = "page";
  if (openTaskId.value === id) return;
  openTaskId.value = id;
  task.value = null;
  void refreshTask();
}

export function closeTask(): void {
  taskPageOverride.value = null;
  openTaskId.value = null;
  task.value = null;
}

let savedTimer: ReturnType<typeof setTimeout> | undefined;

function beginSave(): void {
  clearTimeout(savedTimer);
  saveStatus.value = "saving";
}

function finishSave(fields: string[]): void {
  const rest = { ...fieldErrors.value };
  for (const f of fields) delete rest[f];
  fieldErrors.value = rest;
  saveStatus.value = "saved";
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => (saveStatus.value = "idle"), 2500);
}

function failSave(fields: string[], error: unknown): void {
  const message = error instanceof ApiError ? error.message : "That didn't save. Please try again.";
  const next = { ...fieldErrors.value };
  for (const f of fields) next[f] = message;
  fieldErrors.value = next;
  saveStatus.value = "error";
}

// ---- asking before something that can't be undone ---------------------------------------
export type ConfirmRequest = {
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel: string;
  danger: boolean;
  resolve: (ok: boolean) => void;
};

/** The question the page is asking, if any; ConfirmDialog shows it and ``answerConfirm`` ends it. */
export const confirmRequest = signal<ConfirmRequest | null>(null);

/** Ask a yes/no question in the page's own dialog. Resolves true only when the person says yes. */
export function askConfirm(options: {
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
}): Promise<boolean> {
  confirmRequest.value?.resolve(false);
  return new Promise((resolve) => {
    confirmRequest.value = { cancelLabel: "Cancel", danger: false, ...options, resolve };
  });
}

export function answerConfirm(ok: boolean): void {
  const request = confirmRequest.value;
  confirmRequest.value = null;
  request?.resolve(ok);
}

/** Ask before deleting a task, naming it and what goes with it. */
export function confirmDelete(title: string, comments: number): Promise<boolean> {
  const what = comments > 0 ? `the task, its history and its ${comments} comment${comments === 1 ? "" : "s"}` : "the task and its history";
  return askConfirm({
    title: `Delete “${title}”?`,
    body: `This deletes ${what}. It can't be undone.`,
    confirmLabel: "Delete task",
    danger: true,
  });
}

// ---- undoing the last change ---------------------------------------------------------------
/** What can be taken back: a move (``from``), an edit (``revert`` holds the old values) or a new task (``remove``). */
export type Undo = { id: number; text: string; from?: Status; revert?: TaskPatch; remove?: boolean };

/** The last change, offered for a few seconds so a slip of the hand can be taken back. */
export const undo = signal<Undo | null>(null);
let undoTimer: ReturnType<typeof setTimeout> | undefined;
const UNDO_SECONDS = 6;

export function dismissUndo(): void {
  clearTimeout(undoTimer);
  undo.value = null;
}

function offerUndo(offer: Undo): void {
  clearTimeout(undoTimer);
  undo.value = offer;
  undoTimer = setTimeout(dismissUndo, UNDO_SECONDS * 1000);
}

/** Keep the Undo bar up while the pointer is over it, so it can't vanish under the cursor. */
export function pauseUndo(): void {
  clearTimeout(undoTimer);
}

/** Start the Undo bar's countdown again once the pointer leaves it. */
export function resumeUndo(): void {
  if (!undo.value) return;
  clearTimeout(undoTimer);
  undoTimer = setTimeout(dismissUndo, UNDO_SECONDS * 1000);
}

/** Take back the last change: move the card back, or save the old value again. */
export async function undoLast(): Promise<void> {
  const offer = undo.value;
  if (!offer) return;
  dismissUndo();
  if (offer.from) await moveTask(offer.id, offer.from, { offerUndo: false });
  else if (offer.revert) await saveTask(offer.id, offer.revert, { offerUndo: false });
  else if (offer.remove) await deleteTask(offer.id);
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A date such as "2026-12-04" as people write it: "Fri 4 Dec" (the same in every browser language). */
export function shortDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const day = new Date(y!, m! - 1, d);
  return `${WEEKDAYS[day.getDay()]} ${d} ${MONTHS[m! - 1]}`;
}

/**
 * What to offer Undo for after an edit, or null when nothing should be offered: only a single change
 * to the title, due date, repeat or assignees is undoable (notes have the browser's own undo).
 */
export type Editable = Pick<Task, "title" | "due" | "repeat" | "repeat_label" | "assignees">;
export function describeEdit(before: Editable, after: Editable, patch: TaskPatch): { text: string; revert: TaskPatch } | null {
  const keys = Object.keys(patch);
  if (keys.length !== 1) return null;
  if (patch.title !== undefined && after.title !== before.title) {
    return { text: "Title changed", revert: { title: before.title } };
  }
  if (patch.due !== undefined && after.due !== before.due) {
    return { text: `Due date changed to ${shortDate(after.due)}`, revert: { due: before.due } };
  }
  if (patch.repeat !== undefined && after.repeat !== before.repeat) {
    return { text: `Repeat changed to ${after.repeat_label}`, revert: { repeat: before.repeat } };
  }
  if (patch.assignee_ids !== undefined) {
    const was = before.assignees.map((a) => a.id).sort();
    const now = after.assignees.map((a) => a.id).sort();
    if (was.join() !== now.join()) return { text: "Assignees changed", revert: { assignee_ids: before.assignees.map((a) => a.id) } };
  }
  return null;
}

/** Move a card to another column: the board updates at once, then the server confirms. */
export async function moveTask(
  id: number,
  status: Status,
  options: { keepFocus?: boolean; offerUndo?: boolean } = {},
): Promise<void> {
  const current = board.value;
  let title = "";
  let from: Status | null = null;
  if (current) {
    const card = (Object.values(current).flat() as Card[]).find((c) => c.id === id);
    if (card && card.status !== status) {
      title = card.title;
      from = card.status;
      const next: Board = { todo: [], doing: [], done: [] };
      for (const key of ["todo", "doing", "done"] as const) {
        next[key] = current[key].filter((c) => c.id !== id);
      }
      next[status] = [{ ...card, status }, ...next[status]];
      board.value = next;
      if (options.keepFocus) focusCardId.value = id;
    }
  }
  beginSave();
  try {
    await api.patchTask(id, { status });
    finishSave(["status"]);
    if (title) {
      const label = meta.value?.statuses.find((s) => s.value === status)?.label ?? status;
      liveMessage.value = `Moved “${title}” to ${label}`;
      if (from && options.offerUndo !== false) offerUndo({ id, from, text: `Moved “${title}” to ${label}` });
    }
  } catch (error) {
    failSave(["status"], error);
    fail(error);
  }
  void refreshBoard();
  void refreshTask();
  void refreshNotifications();
}

const FIELD_OF: Record<string, string> = {
  title: "title",
  notes: "notes",
  due: "due",
  repeat: "repeat",
  assignee_ids: "assignees",
  status: "status",
};

/** Save changes to a task; the drawer shows the server's version, and any problem beside the field. */
export async function saveTask(id: number, patch: TaskPatch, options: { offerUndo?: boolean } = {}): Promise<void> {
  const fields = Object.keys(patch).map((k) => FIELD_OF[k] ?? k);
  const before = openTaskId.value === id && task.value?.id === id ? task.value : cardAsEditable(id);
  beginSave();
  try {
    const updated = await api.patchTask(id, patch);
    if (openTaskId.value === id) task.value = updated;
    finishSave(fields);
    const offer = before && options.offerUndo !== false ? describeEdit(before, updated, patch) : null;
    if (offer) offerUndo({ id, ...offer });
  } catch (error) {
    failSave(fields, error);
    void refreshTask(); // put the fields back to what the server has
    if (openTaskId.value !== id) fail(error); // no drawer to show the problem beside its field
  }
  void refreshBoard();
}

/** A board card as the fields an edit can be undone from (a card has no repeat label of its own to show, but carries it). */
function cardAsEditable(id: number): Editable | null {
  const b = board.value;
  const card = b ? [...b.todo, ...b.doing, ...b.done].find((c) => c.id === id) : undefined;
  return card ? { title: card.title, due: card.due, repeat: card.repeat, repeat_label: card.repeat_label, assignees: card.assignees } : null;
}

/** Set a due date from a button or key. A date already past asks first, as the task page does, because it makes the task show as overdue at once. */
export async function chooseDue(id: number, iso: string): Promise<void> {
  const b = board.value;
  const card = b ? [...b.todo, ...b.doing, ...b.done].find((c) => c.id === id) : undefined;
  if (card && iso === card.due) return;
  if (card && card.status !== "done" && meta.value && isBefore(iso, meta.value.today)) {
    const ok = await askConfirm({
      title: "That date has already passed",
      body: "Saving it makes this task show as overdue straight away.",
      confirmLabel: "Save anyway",
      cancelLabel: "Keep the old date",
    });
    if (!ok) return;
  }
  await saveTask(id, { due: iso });
}

/** Post a comment. Returns null on success, or the problem written for the person. */
export async function postUpdate(id: number, body: string): Promise<string | null> {
  beginSave();
  try {
    const updated = await api.addUpdate(id, body);
    if (openTaskId.value === id) task.value = updated;
    void refreshBoard();
    finishSave(["comment"]);
    return null;
  } catch (error) {
    failSave(["comment"], error);
    return error instanceof ApiError ? error.message : "That didn't post. Please try again.";
  }
}

export async function deleteTask(id: number): Promise<void> {
  try {
    await api.deleteTask(id);
  } catch (error) {
    fail(error);
    return;
  }
  if (openTaskId.value === id) closeTask();
  if (undo.value?.id === id) dismissUndo();
  void refreshBoard();
}

export async function createTask(body: TaskIn, options: { open?: boolean } = {}): Promise<number> {
  const created = await api.createTask(body);
  void refreshBoard();
  if (options.open !== false) {
    openTaskId.value = created.id;
    task.value = created; // open it, so it's visible whatever the filter
  } else {
    offerUndo({ id: created.id, text: `Created “${created.title}”`, remove: true });
  }
  return created.id;
}

// ---- notifications ---------------------------------------------------------------------
async function notificationAction(action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch (error) {
    fail(error);
  }
  void refreshNotifications();
}

export const markRead = (ids: number[]) =>
  notificationAction(async () => void (await Promise.all(ids.map((id) => api.markRead(id)))));
export const markUnread = (ids: number[]) =>
  notificationAction(async () => void (await Promise.all(ids.map((id) => api.markUnread(id)))));
export const dismissNotifications = (ids: number[]) =>
  notificationAction(async () => void (await Promise.all(ids.map((id) => api.dismiss(id)))));
export const markAllRead = () => notificationAction(() => api.readAll());
export const clearReadNotifications = () => notificationAction(() => api.clearRead());

/** Open a notification's task and mark it read. */
export function openNotification(taskId: number | null, id: number | null): void {
  if (id !== null) void markRead([id]);
  if (taskId !== null) openTask(taskId);
}

export async function saveNotificationSetting(kind: string, mode: Mode): Promise<void> {
  settings.value = await api.saveSettings({ [kind]: mode });
}

/** Give every kind of change the same choice (the "How loud?" control). */
export async function saveAllNotificationSettings(mode: Mode): Promise<void> {
  const kinds = Object.keys(settings.value ?? {});
  settings.value = await api.saveSettings(Object.fromEntries(kinds.map((k) => [k, mode])));
}

// ---- people (admin) ------------------------------------------------------------------------
/** Look at GitHub right now (a few seconds). */
export async function checkForUpdate(): Promise<void> {
  updateInfo.value = await api.checkUpdate();
}

export async function chooseAutoUpdate(on: boolean): Promise<void> {
  updateInfo.value = await api.setAutoUpdate(on);
}

export async function afterPeopleChange(): Promise<void> {
  await Promise.all([refreshPeople(), refreshBoard()]);
}
