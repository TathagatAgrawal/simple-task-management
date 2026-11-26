// The command menu: Ctrl/⌘ + K from anywhere. One box that finds tasks and runs any action, with each action's key shown.
import { signal, useSignal } from "@preact/signals";
import { Fragment } from "preact";
import { useEffect, useRef } from "preact/hooks";
import type { Status } from "../api/types";
import { matchIndices, rankItems, type Searchable } from "../commands";
import { toggleFilter } from "../query";
import { quickDueOptions } from "../util";
import { EVERYONE, MINE } from "../scope";
import {
  board, chooseDue, chooseTheme, confirmDelete, deleteTask, me, meta, modal, moveTask, openTask, openTaskId, people, scope,
  saveTask, search, setScope, setSearch, setTab, sidebarCollapsed, signOut, task, taskLink, tab, toggleSidebar, undo, undoLast,
} from "../state";
import { Icon, type IconName } from "./Icon";
import { Kbd } from "./Kbd";

type Command = Searchable & {
  id: string;
  group: string;
  icon: IconName;
  keys?: string[];
  /** A short line of detail after the title. */
  hint?: string;
  run: () => void;
};

/** The task the menu's task actions apply to: the open task, or the card that had the focus when the menu opened. */
type Target = { id: number; title: string; status: Status; comments: number; due: string; assignees: number[] };
const target = signal<Target | null>(null);

function findTarget(): Target | null {
  const cards = board.value ? [...board.value.todo, ...board.value.doing, ...board.value.done] : [];
  const open = openTaskId.value;
  const fromFocus = Number((document.activeElement as HTMLElement | null)?.closest?.("[data-task-id]")?.getAttribute("data-task-id"));
  const id = open ?? (Number.isInteger(fromFocus) && fromFocus > 0 ? fromFocus : null);
  if (id === null) return null;
  const card = cards.find((c) => c.id === id);
  const t = task.value && task.value.id === id ? task.value : null;
  const title = card?.title ?? t?.title;
  const status = card?.status ?? t?.status;
  const due = card?.due ?? t?.due;
  const assignees = (card?.assignees ?? t?.assignees ?? []).map((a) => a.id);
  return title && status && due ? { id, title, status, comments: card?.comments ?? 0, due, assignees } : null;
}

/** Open the menu, remembering which task it was opened over; or close it when it is already open. */
export function toggleCommands(): void {
  if (modal.value === "commands") {
    modal.value = null;
    return;
  }
  target.value = findTarget();
  modal.value = "commands";
}

const firstName = (name: string) => name.split(" ")[0]!;
const clip = (title: string) => (title.length > 38 ? `${title.slice(0, 37)}…` : title);

function buildCommands(query: string): Command[] {
  const user = me.value;
  if (!user) return [];
  const list: Command[] = [];
  const add = (c: Command) => list.push(c);
  const t = target.value;
  const statuses = meta.value?.statuses ?? [];

  if (t) {
    for (const s of statuses.filter((s) => s.value !== t.status)) {
      add({
        id: `move-${s.value}`, group: "This task", icon: s.value === "done" ? "check" : "arrow-right",
        title: `Move “${clip(t.title)}” to ${s.label}`,
        aliases: `status progress ${s.value === "done" ? "finish complete close mark done" : s.label}`,
        run: () => void moveTask(t.id, s.value as Status),
      });
    }
    for (const q of quickDueOptions(meta.value?.today ?? "").filter((q) => q.iso !== t.due)) {
      add({
        id: `due-${q.key}`, group: "This task", icon: "calendar", title: `Set “${clip(t.title)}” due ${q.label.toLowerCase()}`,
        aliases: "deadline date when", run: () => void chooseDue(t.id, q.iso),
      });
    }
    for (const p of people.value) {
      const on = t.assignees.includes(p.id);
      add({
        id: `assign-${p.id}`, group: "This task", icon: "user", title: `${on ? "Take" : "Add"} ${firstName(p.name)} ${on ? "off" : "to"} “${clip(t.title)}”`,
        aliases: `assign unassign who ${p.name}`,
        run: () => void saveTask(t.id, { assignee_ids: on ? t.assignees.filter((i) => i !== p.id) : [...t.assignees, p.id] }),
      });
    }
    add({
      id: "copy-link", group: "This task", icon: "link", title: `Copy link to “${clip(t.title)}”`, aliases: "url share address",
      run: () => void navigator.clipboard?.writeText(taskLink(t.id)),
    });
    if (openTaskId.value !== t.id) add({ id: "open", group: "This task", icon: "arrow-right", title: `Open “${clip(t.title)}”`, run: () => openTask(t.id) });
    add({
      id: "delete", group: "This task", icon: "trash", title: `Delete “${clip(t.title)}”…`, aliases: "remove",
      run: async () => {
        if (await confirmDelete(t.title, t.comments)) void deleteTask(t.id);
      },
    });
  }

  add({ id: "new", group: "Actions", icon: "plus", title: "New task", aliases: "add create", keys: ["N"], run: () => (modal.value = "new-task") });
  add({
    id: "search", group: "Actions", icon: "search", title: "Search and filter tasks…", aliases: "find query", keys: ["/"],
    run: () => {
      if (tab.value === "inbox" || tab.value === "me") setTab("board");
      setTimeout(() => document.getElementById("q")?.focus(), 50);
    },
  });
  if (undo.value) add({ id: "undo", group: "Actions", icon: "undo", title: `Undo: ${undo.value.text}`, keys: ["Z"], run: () => void undoLast() });

  add({ id: "go-overview", group: "Go to", icon: "overview", title: "Go to Overview", aliases: "home deadlines summary", keys: ["G", "O"], run: () => setTab("overview") });
  add({ id: "go-board", group: "Go to", icon: "board", title: "Go to Board", aliases: "columns kanban", keys: ["G", "B"], run: () => setTab("board") });
  add({ id: "go-inbox", group: "Go to", icon: "inbox", title: "Go to Inbox", aliases: "notifications bell alerts", keys: ["G", "I"], run: () => setTab("inbox") });

  add({ id: "mine", group: "Show", icon: "user", title: "Show my tasks", aliases: "me only", keys: scope.value.mode === "everyone" ? ["M"] : undefined, run: () => setScope(MINE) });
  add({ id: "everyone", group: "Show", icon: "users", title: "Show everyone's tasks", aliases: "all firm team", keys: scope.value.mode === "mine" ? ["M"] : undefined, run: () => setScope(EVERYONE) });
  for (const p of people.value.filter((p) => p.id !== user.id)) {
    add({ id: `person-${p.id}`, group: "Show", icon: "user", title: `Show ${firstName(p.name)}'s tasks`, aliases: `${p.name} assignee person`, run: () => setScope({ mode: "custom", people: [p.id], unassigned: false }) });
  }
  add({ id: "unassigned", group: "Show", icon: "circle", title: "Show unassigned tasks", aliases: "nobody", run: () => setScope({ mode: "custom", people: [], unassigned: true }) });
  const onBoard = (group: "overdue" | "today" | "soon") => () => {
    setTab("board");
    setSearch(toggleFilter(search.peek().replace(/\bdue:\S+/gi, "").trim(), "due", group));
  };
  add({ id: "overdue", group: "Show", icon: "alert", title: "Show overdue tasks", aliases: "late deadline", run: onBoard("overdue") });
  add({ id: "today", group: "Show", icon: "clock", title: "Show tasks due today", run: onBoard("today") });
  add({ id: "soon", group: "Show", icon: "calendar", title: "Show tasks due in the next 3 days", aliases: "coming up soon", run: onBoard("soon") });
  add({
    id: "clear", group: "Show", icon: "close", title: "Clear all filters", aliases: "reset everything",
    run: () => {
      setScope(MINE);
      setSearch("");
    },
  });

  add({
    id: "sidebar", group: "View", icon: "panel", title: sidebarCollapsed.value ? "Open the sidebar" : "Fold the sidebar", aliases: "collapse menu navigation", keys: ["Mod", "\\"],
    run: toggleSidebar,
  });
  add({ id: "theme-light", group: "View", icon: "sun", title: "Use the light theme", aliases: "appearance day", run: () => void chooseTheme("light") });
  add({ id: "theme-dark", group: "View", icon: "moon", title: "Use the dark theme", aliases: "appearance night", run: () => void chooseTheme("dark") });
  add({ id: "theme-system", group: "View", icon: "panel", title: "Follow the computer's theme", aliases: "appearance system automatic", run: () => void chooseTheme("system") });

  add({ id: "notif", group: "Account", icon: "bell", title: "Notification settings", aliases: "alerts", run: () => (modal.value = "notif-settings") });
  add({ id: "password", group: "Account", icon: "key", title: "Change password", run: () => (modal.value = "password") });
  if (user.is_admin) {
    add({ id: "people", group: "Account", icon: "users", title: "Manage people", aliases: "add remove staff admin", run: () => (modal.value = "people") });
    add({ id: "updates", group: "Account", icon: "refresh", title: "Updates", aliases: "version install", run: () => (modal.value = "updates") });
  }
  add({ id: "signout", group: "Account", icon: "logout", title: "Sign out", aliases: "log out", run: () => void signOut() });

  add({ id: "shortcuts", group: "Help", icon: "keyboard", title: "Keyboard shortcuts", aliases: "keys help", keys: ["?"], run: () => (modal.value = "shortcuts") });
  add({ id: "help", group: "Help", icon: "help", title: "Help and manual", aliases: "how to guide", run: () => void window.open("/help", "_blank", "noopener") });

  if (query.trim() && board.value) {
    const everyone = [...board.value.todo, ...board.value.doing, ...board.value.done];
    for (const c of everyone) {
      add({
        id: `task-${c.id}`, group: "Task", icon: "hash", title: c.title, taskId: c.id, aliases: `#${c.id} ${c.assignees.map((a) => a.name).join(" ")}`,
        hint: `${c.due_label}${c.assignees.length ? ` · ${c.assignees.map((a) => firstName(a.name)).join(", ")}` : ""}`,
        run: () => openTask(c.id),
      });
    }
  }
  return list;
}

/** A title with the letters the query matched in bold. */
function Highlighted({ text, query }: { text: string; query: string }) {
  const at = query.trim() ? matchIndices(query, text) : [];
  if (!at || !at.length) return <>{text}</>;
  const marks = new Set(at);
  return (
    <>
      {[...text].map((ch, i) => (marks.has(i) ? <mark key={i}>{ch}</mark> : ch))}
    </>
  );
}

const MAX_RESULTS = 40;

export function CommandMenu() {
  const query = useSignal("");
  const selected = useSignal(0);
  const listRef = useRef<HTMLDivElement>(null);
  const all = buildCommands(query.value);
  const shown = rankItems(all, query.value).slice(0, MAX_RESULTS);
  const index = Math.min(selected.value, Math.max(0, shown.length - 1));

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [index, query.value]);

  const run = (command: Command | undefined) => {
    if (!command) return;
    modal.value = null;
    command.run();
  };
  const searching = query.value.trim() !== "";
  let lastGroup = "";
  return (
    <div id="commands">
      <h2 id="commands-title" class="sr-only">
        Commands
      </h2>
      <div class="cmd-input">
        <Icon name="search" size={18} />
        <input
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls="cmd-list"
          aria-activedescendant={shown[index] ? `cmd-${shown[index]!.id}` : undefined}
          aria-label="Type a command or search tasks"
          placeholder="Type a command, or search tasks…"
          autocomplete="off"
          spellcheck={false}
          autofocus
          value={query.value}
          onInput={(e) => {
            query.value = e.currentTarget.value;
            selected.value = 0;
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              selected.value = Math.min(shown.length - 1, index + 1);
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              selected.value = Math.max(0, index - 1);
            } else if (e.key === "Enter") {
              e.preventDefault();
              run(shown[index]);
            }
          }}
        />
        <kbd>esc</kbd>
      </div>
      <div class="cmd-list" id="cmd-list" role="listbox" ref={listRef}>
        {shown.map((c, i) => {
          const header = !searching && c.group !== lastGroup ? c.group : null;
          lastGroup = c.group;
          return (
            <Fragment key={c.id}>
              {header && (
                <div class="cmd-group" role="presentation">
                  {header}
                </div>
              )}
              <div
                id={`cmd-${c.id}`}
                role="option"
                class={`cmd-item${i === index ? " on" : ""}`}
                aria-selected={i === index}
                onMouseMove={() => selected.value !== i && (selected.value = i)}
                onClick={() => run(c)}
              >
                <Icon name={c.icon} size={16} />
                <span class="cmd-title">
                  <Highlighted text={c.title} query={query.value} />
                  {c.hint && <span class="muted small"> · {c.hint}</span>}
                </span>
                {searching && <span class="cmd-tag">{c.group}</span>}
                {c.keys && <Kbd keys={c.keys} />}
              </div>
            </Fragment>
          );
        })}
        {!shown.length && <p class="muted cmd-empty">Nothing matches “{query.value}”. Try “new”, “overdue” or part of a task's name.</p>}
      </div>
      <div class="cmd-foot">
        <span>
          <kbd>↑</kbd> <kbd>↓</kbd> move
        </span>
        <span>
          <kbd>↵</kbd> run
        </span>
      </div>
    </div>
  );
}

