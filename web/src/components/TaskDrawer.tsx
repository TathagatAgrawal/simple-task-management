// The task page: a large title, one row per property, the notes as a document, then the activity. It opens as a peek
// panel beside the board or as a full page. Each field saves itself when you leave it.
import { useEffect, useRef, useState } from "preact/hooks";
import type { Task, Update } from "../api/types";
import { dismissGesture, isPhone } from "../gestures";
import {
  closeTask, closeTaskPage, confirmDelete, deleteTask, fieldErrors, meta, isPhoneWidth, openCardMenu, openTask, openTaskId, postUpdate, saveStatus, shortDate, task,
  taskAsPage, taskLink, toggleTaskPage, saveTask,
} from "../state";
import { keysText } from "../keys";
import { isTyping } from "../util";
import { Avatar, Linked } from "./bits";
import { insertBlock, prefixLines, TABLE_TEMPLATE, toggleChecklistLine, wrapSelection, type Edit } from "../markdown";
import { neighbourTaskId } from "./Board";
import { CardMenu } from "./CardMenu";
import { Icon, type IconName } from "./Icon";
import { Kbd } from "./Kbd";
import { Md } from "./Markdown";
import { TagTextarea } from "./TagTextarea";

/** The problem with saving one field, shown right under it. */
function FieldError({ field }: { field: string }) {
  const message = fieldErrors.value[field];
  return message ? (
    <p class="field-error" role="alert">
      {message}
    </p>
  ) : null;
}

/** "Saving…", "Saved ✓" or "Couldn't save" in the drawer's header, so a change is never silent. */
function SaveStatus() {
  const status = saveStatus.value;
  const text = status === "saving" ? "Saving…" : status === "saved" ? "Saved ✓" : status === "error" ? "Couldn't save" : "";
  return (
    <span class={`save-status ${status}`} role="status" aria-live="polite">
      {text}
    </span>
  );
}

/** A value that follows the server's copy, except while the person is editing the field. */
function useFieldValue<T extends HTMLElement>(server: string) {
  const ref = useRef<T>(null);
  const [value, setValue] = useState(server);
  useEffect(() => {
    if (document.activeElement !== ref.current) setValue(server);
  }, [server]);
  return { ref, value, setValue };
}

function Title({ t }: { t: Task }) {
  const { ref, value, setValue } = useFieldValue<HTMLTextAreaElement>(t.title);
  return (
    <div class="title-wrap">
      <textarea
        ref={ref}
        class="title-input"
        rows={1}
        maxLength={200}
        required
        aria-label="Title"
        value={value}
        onInput={(e) => setValue(e.currentTarget.value)}
        onChange={(e) => e.currentTarget.value !== t.title && saveTask(t.id, { title: e.currentTarget.value })}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
      />
      <FieldError field="title" />
    </div>
  );
}

/** The notes as formatted text; click them (or press Enter) to edit as markdown, with a toolbar, a preview, and @ and # pickers. */
function Notes({ t }: { t: Task }) {
  const { ref, value, setValue } = useFieldValue<HTMLTextAreaElement>(t.notes);
  const [editing, setEditing] = useState(false);
  const [preview, setPreview] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const commit = () => {
    if (value !== t.notes) void saveTask(t.id, { notes: value });
  };
  // Editing starts with the cursor at the end of the notes, ready to type.
  useEffect(() => {
    const el = ref.current;
    if (editing && !preview && el) {
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }
  }, [editing, preview]);
  const edit = (change: (text: string, start: number, end: number) => Edit) => {
    const el = ref.current;
    if (!el) return;
    const r = change(value, el.selectionStart ?? 0, el.selectionEnd ?? 0);
    setValue(r.text);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(r.start, r.end);
    });
  };
  const tools: { icon: IconName; label: string; run: () => void }[] = [
    { icon: "heading", label: "Heading", run: () => edit((x, s, e) => prefixLines(x, s, e, "## ")) },
    { icon: "bold", label: "Bold", run: () => edit((x, s, e) => wrapSelection(x, s, e, "**", "**", "bold")) },
    { icon: "italic", label: "Italic", run: () => edit((x, s, e) => wrapSelection(x, s, e, "*", "*", "italic")) },
    { icon: "list", label: "Bulleted list", run: () => edit((x, s, e) => prefixLines(x, s, e, "- ")) },
    { icon: "checklist", label: "Checklist", run: () => edit((x, s, e) => prefixLines(x, s, e, "- [ ] ")) },
    { icon: "table", label: "Table", run: () => edit((x, s, e) => insertBlock(x, s, e, TABLE_TEMPLATE)) },
    { icon: "link", label: "Link", run: () => edit((x, s, e) => wrapSelection(x, s, e, "[", "](https://)", "text")) },
  ];

  if (!editing) {
    return (
      <div class="notes-block">
        {t.notes.trim() && (
          <div class="notes-head">
            <span class="section-title">Notes</span>
            <button type="button" class="notes-edit-btn" aria-keyshortcuts="e" onClick={() => setEditing(true)}>
              <Icon name="pencil" size={13} /> Edit <Kbd keys={["E"]} />
            </button>
          </div>
        )}
        {t.notes.trim() ? (
          <div
            class="notes-view"
            onDblClick={() => setEditing(true)}
            role="button"
            tabIndex={0}
            aria-label="Notes. Press Enter to edit."
            onClick={(e) => !(e.target as Element).closest("a, input, label") && setEditing(true)}
            onKeyDown={(e) => e.key === "Enter" && e.target === e.currentTarget && (e.preventDefault(), setEditing(true))}
          >
            <Md text={t.notes} onToggle={(line) => void saveTask(t.id, { notes: toggleChecklistLine(t.notes, line) })} />
          </div>
        ) : (
          <button type="button" class="notes-empty" onClick={() => setEditing(true)}>
            Add notes, links, a checklist, anything the next person needs…
          </button>
        )}
        <FieldError field="notes" />
      </div>
    );
  }
  return (
    <div
      class="notes-editor"
      ref={wrap}
      onFocusOut={(e) => {
        if (!wrap.current?.contains(e.relatedTarget as Node | null)) {
          commit();
          setEditing(false);
          setPreview(false);
        }
      }}
    >
      <div class="md-toolbar" role="toolbar" aria-label="Formatting" onMouseDown={(e) => e.preventDefault()}>
        {tools.map((tool) => (
          <button key={tool.label} type="button" title={tool.label} aria-label={tool.label} onClick={tool.run} disabled={preview}>
            <Icon name={tool.icon} size={15} />
          </button>
        ))}
        <span class="head-spacer" />
        <button type="button" class="md-text-btn" aria-pressed={preview} onClick={() => setPreview(!preview)}>
          Preview
        </button>
        <button
          type="button"
          class="md-text-btn"
          onClick={() => {
            commit();
            setEditing(false);
            setPreview(false);
          }}
        >
          Done
        </button>
      </div>
      {preview ? (
        <div class="notes-view preview">{value.trim() ? <Md text={value} /> : <span class="muted">Nothing to show yet.</span>}</div>
      ) : (
        <TagTextarea
          taRef={ref}
          class="notes-input"
          rows={4}
          maxLength={5000}
          placeholder="Write notes. Markdown works: ## heading, - list, - [ ] checklist. @ tags a person, # a task."
          aria-label="Notes"
          ownId={t.id}
          value={value}
          onValue={setValue}
        />
      )}
      <FieldError field="notes" />
    </div>
  );
}

type Tab = "all" | "comments" | "history";

/** The thread, filtered to everything, just the comments, or just the automatic history. It scrolls on its own, starting at the newest. */
function Thread({ updates, justPosted, tab }: { updates: Update[]; justPosted: { current: boolean }; tab: Tab }) {
  const shown = updates.filter((u) => tab === "all" || (tab === "comments" ? u.kind === "comment" : u.kind !== "comment"));
  const scroller = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    // Newest updates are at the bottom: start there, unless the reader had scrolled up.
    if (atBottom.current || justPosted.current) el.scrollTop = el.scrollHeight;
    if (justPosted.current && isPhone()) {
      // On a phone the whole page scrolls, not the thread: go to the end after posting.
      const page = el.closest<HTMLElement>(".panel-cols");
      if (page) page.scrollTop = page.scrollHeight;
    }
    justPosted.current = false;
  }, [updates.length, tab, justPosted]);
  return (
    <div
      class="thread-scroll"
      ref={scroller}
      onScroll={(e) => {
        const el = e.currentTarget;
        atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
      }}
    >
      <ul class="thread">
        {shown.map((u) =>
          u.kind === "comment" ? (
            <li class="comment" key={u.id}>
              <Avatar id={u.author?.id ?? 0} name={u.author?.name ?? "?"} />
              <div>
                <span class="who">{u.author?.name}</span> <span class="when">{u.when}</span>
                <div class="body">
                  <Md text={u.body} />
                </div>
              </div>
            </li>
          ) : (
            <li class="event" key={u.id}>
              {u.author ? `${u.author.name} ` : ""}
              <Linked text={u.body} /> · {u.when}
            </li>
          ),
        )}
        {!shown.length && <li class="muted small">{tab === "comments" ? "No comments yet." : "Nothing here yet."}</li>}
      </ul>
    </div>
  );
}

function Composer({ id, justPosted }: { id: number; justPosted: { current: boolean } }) {
  const [body, setBody] = useState("");
  const [problem, setProblem] = useState("");
  const [preview, setPreview] = useState(false);
  const submit = async (e?: Event) => {
    e?.preventDefault();
    if (!body.trim()) return;
    justPosted.current = true;
    const error = await postUpdate(id, body);
    if (error === null) {
      setBody("");
      setProblem("");
      setPreview(false);
    } else {
      justPosted.current = false;
      setProblem(error); // the draft stays, so nothing typed is lost
    }
  };
  return (
    <form class="composer" onSubmit={submit}>
      {preview ? (
        <div class="notes-view preview">{body.trim() ? <Md text={body} /> : <span class="muted">Nothing to show yet.</span>}</div>
      ) : (
        <TagTextarea
          name="body"
          rows={2}
          maxLength={5000}
          placeholder={isPhone() ? "Write an update…" : `Write an update… (${keysText(["Mod", "Enter"])} to post; @ tags a person, # a task)`}
          aria-label="Write an update"
          required
          ownId={id}
          value={body}
          onValue={setBody}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") void submit();
          }}
        />
      )}
      {problem && (
        <p class="field-error" role="alert">
          {problem}
        </p>
      )}
      <div class="row end">
        <button class="btn ghost" type="button" aria-pressed={preview} onClick={() => setPreview(!preview)}>
          Preview
        </button>
        <button class="btn primary" type="submit">
          Post update
        </button>
      </div>
    </form>
  );
}

/** One property of the task: a muted label, and a value that opens its menu (also on its key). */
function PropRow({
  kind, icon, label, keyName, children, field, t,
}: {
  kind: "status" | "due" | "assign" | "repeat";
  icon: "circle" | "calendar" | "users" | "repeat";
  label: string;
  keyName: string;
  children: preact.ComponentChildren;
  field: string;
  t: Task;
}) {
  return (
    <>
      <span class="prop-label">
        <Icon name={icon} size={15} /> {label}
      </span>
      <div class="prop-cell">
        <button
          type="button"
          class="prop-value"
          data-kind={kind}
          aria-haspopup="menu"
          aria-keyshortcuts={keyName.toLowerCase()}
          onClick={(e) => openCardMenu(kind, t.id, e.currentTarget)}
        >
          {children}
          <Kbd keys={[keyName]} />
        </button>
        <FieldError field={field} />
      </div>
    </>
  );
}

/** The rows of facts under the title: status, due date, who it's with, and the repeat. */
function Properties({ t }: { t: Task }) {
  const status = meta.value?.statuses.find((s) => s.value === t.status)?.label ?? t.status;
  const made = t.updates.find((u) => u.kind === "event" && /created this/.test(u.body));
  return (
    <div class="props" role="group" aria-label="Details">
      <PropRow kind="status" icon="circle" label="Status" keyName="S" field="status" t={t}>
        <span class={`status-dot ${t.status}`} /> {status}
      </PropRow>
      <PropRow kind="due" icon="calendar" label="Due" keyName="D" field="due" t={t}>
        {t.due_label && t.status !== "done" && t.due_label !== shortDate(t.due) && <span class={`chip ${t.due_tone}`}>{t.due_label}</span>} {shortDate(t.due)}
      </PropRow>
      <PropRow kind="assign" icon="users" label="Assignees" keyName="A" field="assignees" t={t}>
        {t.assignees.length ? (
          <>
            <span class="avatars">
              {t.assignees.map((p) => (
                <Avatar key={p.id} id={p.id} name={p.name} />
              ))}
            </span>{" "}
            {t.assignees.map((p) => p.name).join(", ")}
          </>
        ) : (
          <span class="muted">Unassigned</span>
        )}
      </PropRow>
      <PropRow kind="repeat" icon="repeat" label="Repeats" keyName="R" field="repeat" t={t}>
        {t.repeat === "none" ? <span class="muted">{t.repeat_label}</span> : t.repeat_label}
      </PropRow>
      {t.mentioned_in.length > 0 && (
        <>
          <span class="prop-label">
            <Icon name="hash" size={15} /> Mentioned in
          </span>
          <div class="prop-cell prop-plain mentioned-in">
            {t.mentioned_in.map((m) => (
              <a
                key={m.id}
                class="rf"
                href={`#/task/${m.id}`}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey) return;
                  e.preventDefault();
                  openTask(m.id);
                }}
              >
                <span class={`status-dot ${m.status}`} />#{m.id} {m.title}
              </a>
            ))}
          </div>
        </>
      )}
      {made?.author && (
        <>
          <span class="prop-label">
            <Icon name="user" size={15} /> Created
          </span>
          <div class="prop-cell prop-plain">
            {made.author.name} · {made.when}
          </div>
        </>
      )}
    </div>
  );
}

/** The task: facts and notes on the left, the activity (and the box to write in) on the right. */
function Panel({ t, inPage }: { t: Task; inPage: boolean }) {
  const justPosted = useRef(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState<Tab>("all");
  const [copied, setCopied] = useState(false);
  const statuses = meta.value?.statuses ?? [];
  const page = taskAsPage.value;
  const leave = () => (inPage ? closeTaskPage() : closeTask());
  const step = (direction: "up" | "down") => {
    const next = neighbourTaskId(t.id, direction);
    if (next !== null) openTask(next);
  };
  const press = (kind: string) => document.querySelector<HTMLElement>(`.panel .prop-value[data-kind="${kind}"]`)?.click();
  // A full page isn't a dialog, so it takes the keyboard itself when it opens.
  useEffect(() => {
    if (inPage) panelRef.current?.focus();
  }, [inPage, t.id]);
  return (
    <div
      class="panel"
      ref={panelRef}
      data-task-id={t.id}
      tabIndex={-1}
      autofocus
      onKeyDown={(e) => {
        if (e.key === "Escape" && inPage && !(e.target as Element).closest?.(".card-menu")) {
          // Esc first leaves a text field (which saves it), and only then closes the page, as it does for the panel.
          e.preventDefault();
          if (isTyping(e.target as Element)) (e.target as HTMLElement).blur();
          else closeTaskPage();
          return;
        }
        if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target as Element) || (e.target as Element).closest?.(".card-menu")) return;
        const key = e.key.toLowerCase();
        const kind = { s: "status", d: "due", a: "assign", r: "repeat" }[key];
        if (key === "e") {
          e.preventDefault();
          document.querySelector<HTMLElement>(".panel .notes-edit-btn, .panel .notes-empty")?.click();
        } else if (kind) {
          e.preventDefault();
          press(kind);
        } else if (key === "j" || key === "k") {
          e.preventDefault();
          step(key === "j" ? "down" : "up");
        }
      }}
    >
      <header class="panel-head">
        <button type="button" class="btn icon back-btn" onClick={leave} aria-label="Back to the board">
          <Icon name="chevron-left" size={22} />
        </button>
        <span class="muted task-number">#{t.id}</span>
        <button
          type="button"
          class="btn small panel-mode"
          onClick={toggleTaskPage}
          aria-pressed={page}
          title={page ? "Show it beside the board again" : "Open as a full page"}
        >
          <Icon name={page ? "panel" : "expand"} size={14} /> {page ? "Peek" : "Open as page"}
        </button>
        <span class="panel-step">
          <button type="button" class="iconbtn" aria-label="Previous task" title="Previous task (K)" onClick={() => step("up")}>
            <Icon name="chevron-up" size={15} />
          </button>
          <button type="button" class="iconbtn" aria-label="Next task" title="Next task (J)" onClick={() => step("down")}>
            <Icon name="chevron" size={15} />
          </button>
        </span>
        <span class="head-spacer" />
        <SaveStatus />
        <button
          type="button"
          class="btn small panel-copy"
          onClick={() => {
            void navigator.clipboard?.writeText(taskLink(t.id)).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            });
          }}
        >
          <Icon name={copied ? "check" : "link"} size={14} /> {copied ? "Link copied" : "Copy link"}
        </button>
        <button type="button" class="btn icon panel-close" onClick={leave} aria-label="Close" title="Close (Esc)">
          <Icon name="close" size={18} />
        </button>
      </header>

      <div class="panel-cols">
        <div class="panel-left">
          <div class="doc">
            <Title t={t} />
            <Properties t={t} />
          <div class="props-foot">
            {t.series.length > 0 && (
              <details class="series">
                <summary class="muted small">Other occurrences ({t.series.length})</summary>
                <ul>
                  {t.series.map((s) => (
                    <li key={s.id}>
                      <a
                        href={`#/task/${s.id}`}
                        onClick={(e) => {
                          e.preventDefault();
                          openTask(s.id);
                        }}
                      >
                        {s.due_short}
                      </a>{" "}
                      <span class="muted small">· {statuses.find((x) => x.value === s.status)?.label}</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <button
              type="button"
              class="btn link danger small delete-task"
              onClick={async () => {
                const comments = t.updates.filter((u) => u.kind === "comment").length;
                if (await confirmDelete(t.title, comments)) void deleteTask(t.id);
              }}
            >
              Delete task
            </button>
          </div>
            <hr class="doc-rule" />
            <Notes t={t} />
          </div>
        </div>
        <aside class="panel-right" aria-label="Activity">
          <div class="act-head">
            <h3 class="section-title">Activity</h3>
            <div class="acttabs" role="tablist" aria-label="Show">
              {(["all", "comments", "history"] as Tab[]).map((x) => (
                <button key={x} type="button" role="tab" aria-selected={tab === x} onClick={() => setTab(x)}>
                  {x === "all" ? "All" : x === "comments" ? "Comments" : "History"}
                </button>
              ))}
            </div>
          </div>
          <Thread updates={t.updates} justPosted={justPosted} tab={tab} />
          <Composer id={t.id} justPosted={justPosted} />
        </aside>
      </div>
      <CardMenu />
    </div>
  );
}

/** Whether a task is open as a full page beside the sidebar (on a phone it is always the full-screen sheet instead). */
export const showsAsPage = (): boolean => openTaskId.value !== null && taskAsPage.value && !isPhoneWidth();

/** The task as a full page, shown by the app inside the main area so the sidebar stays in reach. */
export function TaskPage() {
  const id = openTaskId.value;
  const t = task.value;
  if (id === null || !t || t.id !== id) return <div class="task-page" />;
  return (
    <div class="task-page">
      <Panel key={t.id} t={t} inPage />
    </div>
  );
}

export function TaskDrawer() {
  const ref = useRef<HTMLDialogElement>(null);
  const switching = useRef(false); // closing the panel only to show the same task as a page
  const id = openTaskId.value;
  const t = task.value;
  const shown = id !== null && t !== null && t.id === id;
  const inPage = taskAsPage.value && !isPhoneWidth();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (shown && !inPage && !dialog.open) dialog.showModal();
    if (inPage && dialog.open) {
      switching.current = true;
      dialog.close();
    }
    if (id === null && dialog.open) dialog.close();
    // One history entry per open task, so the phone's Back button or gesture closes it.
    if (shown && !(history.state && history.state.tbTask)) history.pushState({ tbTask: true }, "", location.hash || location.pathname);
    if (shown) history.replaceState(history.state, "", `#/task/${id}`);
  }, [shown, id, inPage]);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const onClose = () => {
      dialog.style.transform = dialog.style.transition = "";
      if (switching.current) {
        switching.current = false; // only changing how the task is shown
        return;
      }
      closeTask();
      if (history.state && history.state.tbTask) history.back(); // the popstate that follows finds it closed
      else history.replaceState(null, "", location.pathname + location.search);
    };
    const onPop = () => {
      if (dialog.open) dialog.close();
      else if (showsAsPage()) closeTask(); // Back from a full page
    };
    // Clicking the dimmed board (the dialog's backdrop) closes the drawer.
    const onClick = (e: MouseEvent) => e.target === dialog && dialog.close();
    // Esc first leaves a text field (which saves it), and only then closes the drawer.
    const onCancel = (e: Event) => {
      if (isTyping(document.activeElement)) {
        e.preventDefault();
        (document.activeElement as HTMLElement).blur();
      }
    };
    dialog.addEventListener("close", onClose);
    dialog.addEventListener("click", onClick);
    dialog.addEventListener("cancel", onCancel);
    window.addEventListener("popstate", onPop);
    // Task page: swipe right starting near the left edge dismisses it, as on iOS.
    const stop = dismissGesture(dialog, "x", (e) => e.clientX > 8 && e.clientX < 40);
    return () => {
      dialog.removeEventListener("close", onClose);
      dialog.removeEventListener("click", onClick);
      dialog.removeEventListener("cancel", onCancel);
      window.removeEventListener("popstate", onPop);
      stop();
    };
  }, []);

  return (
    <dialog ref={ref} id="task-dialog" class="drawer" aria-label="Task">
      <div id="panel">{shown && t && !inPage && <Panel key={t.id} t={t} inPage={false} />}</div>
    </dialog>
  );
}
