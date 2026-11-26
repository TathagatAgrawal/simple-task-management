// Starts the app: finds out who is signed in, wires up live updates, and renders the page.
import { effect } from "@preact/signals";
import { render } from "preact";
import { registerWorker } from "./alerts";
import { api, setSignedOutHandler } from "./api/client";
import { App } from "./App";
import { initGestures } from "./gestures";
import { startLive, stopLive } from "./live";
import { toggleCommands } from "./components/CommandMenu";
import { goTarget } from "./keys";
import { toggleMineEveryone } from "./scope";
import { endSession, me, modal, openNotification, openTask, scope, setScope, setTab, startSession, toggleSidebar, undo, undoLast } from "./state";
import { isTyping } from "./util";

setSignedOutHandler(() => {
  stopLive();
  endSession();
});

// Live updates run exactly while someone is signed in and past the set-password screen.
effect(() => {
  const user = me.value;
  if (user && !user.must_change_password) startLive();
  else stopLive();
});

// A clicked desktop alert asks an already-open page to show its task.
navigator.serviceWorker?.addEventListener("message", (event: MessageEvent) => {
  const data = event.data as { type?: string; taskId?: number | null; id?: number | string } | null;
  if (data?.type === "open-task") {
    openNotification(data.taskId ?? null, typeof data.id === "number" ? data.id : null);
  }
});

// Single-key shortcuts for people who live in the board: n = new task, / = search, ? = the list of shortcuts, z = undo the last change.
let goPressedAt = 0; // "g" waits a moment for its second key: g o, g b or g i
document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "k" && me.value && !me.value.must_change_password) {
    const other = document.querySelector("dialog[open]:not(#task-dialog):not(.cmd)");
    e.preventDefault(); // Ctrl/⌘ + K opens the command menu from anywhere (not over a question that needs an answer)
    if (!other) toggleCommands();
    return;
  }
  if ((e.metaKey || e.ctrlKey) && e.key === "\\" && me.value && !me.value.must_change_password) {
    e.preventDefault();
    toggleSidebar();
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey || !me.value || me.value.must_change_password) return;
  if (isTyping(document.activeElement)) return;
  const open = document.querySelector("dialog[open]");
  // Undo also works with a task open, because that is where most edits are made.
  if ((e.key === "z" || e.key === "Z") && undo.value && (!open || open.id === "task-dialog")) {
    e.preventDefault();
    void undoLast();
    return;
  }
  if (open) return;
  const waited = Date.now() - goPressedAt;
  goPressedAt = 0;
  const view = waited < 1500 ? goTarget(e.key) : null;
  if (view) {
    e.preventDefault();
    setTab(view);
    return;
  }
  if (e.key === "g") {
    goPressedAt = Date.now();
    return;
  }
  if (e.key === "m") {
    e.preventDefault();
    setScope(toggleMineEveryone(scope.value));
  } else if (e.key === "n") {
    e.preventDefault();
    modal.value = "new-task";
  } else if (e.key === "/") {
    e.preventDefault();
    document.getElementById("q")?.focus();
  } else if (e.key === "?") {
    e.preventDefault();
    modal.value = "shortcuts";
  }
});

async function boot(): Promise<void> {
  registerWorker();
  initGestures();
  render(<App />, document.getElementById("root")!);
  try {
    startSession(await api.me());
    // A link to a task (this tab or a new one) opens it as a full page.
    const match = location.hash.match(/^#(?:\/task\/|task-)(\d+)$/);
    if (match) openTask(Number(match[1]), { asPage: true });
  } catch {
    me.value = null; // not signed in (or the server is unreachable): show the sign-in form
  }
}

void boot();
