// New task as one line: "GSTR-3B Mehta @meera fri monthly". What was understood shows as chips; the full form is one key away.
import { useSignal } from "@preact/signals";
import { useRef } from "preact/hooks";
import { ApiError } from "../api/client";
import { keysText } from "../keys";
import { parseQuickAdd } from "../quickadd";
import { createTask, me, meta, modal, people } from "../state";
import { Avatar } from "./bits";
import { NewTaskForm, type Prefill } from "./Dialogs";
import { Icon } from "./Icon";
import { Kbd } from "./Kbd";

const firstName = (name: string) => name.split(" ")[0]!;

/** The New task dialog: the one-line quick add first, the full form behind "More options". */
export function NewTask() {
  const prefill = useSignal<Prefill | null>(null);
  return prefill.value ? (
    <NewTaskForm prefill={prefill.value} onQuick={() => (prefill.value = null)} />
  ) : (
    <QuickAdd onMore={(p) => (prefill.value = p)} />
  );
}

function QuickAdd({ onMore }: { onMore: (prefill: Prefill) => void }) {
  const user = me.value!;
  const text = useSignal("");
  const error = useSignal("");
  const added = useSignal("");
  const chosen = useSignal(0);
  const moved = useSignal(false);
  const busy = useSignal(false);
  const ref = useRef<HTMLInputElement>(null);
  const today = meta.value?.today ?? "";
  const ctx = { today, meId: user.id, people: people.value };
  const parsed = parseQuickAdd(text.value, ctx);

  // The word being typed, when it starts with @: offer the people it could mean.
  const last = /(?:^|\s)@([A-Za-z0-9._-]*)$/.exec(text.value);
  const options = last
    ? people.value.filter((p) => !parsed.assigneeIds.includes(p.id) && (p.username.toLowerCase().startsWith(last[1]!.toLowerCase()) || firstName(p.name).toLowerCase().startsWith(last[1]!.toLowerCase())))
    : [];
  const index = Math.min(chosen.value, Math.max(0, options.length - 1));

  const pick = (i: number) => {
    const person = options[i];
    if (!person || !last) return;
    text.value = `${text.value.slice(0, text.value.length - last[1]!.length - 1)}@${person.username} `;
    chosen.value = 0;
    moved.value = false;
    ref.current?.focus();
  };

  const assigned = parsed.assigneeIds.length ? parsed.assigneeIds : [user.id];
  const body = () => ({
    title: parsed.title,
    due: parsed.due ?? today,
    notes: "",
    repeat: parsed.repeat ?? "none",
    assignee_ids: assigned,
  });
  const create = async (another: boolean) => {
    if (!parsed.title || busy.value) return;
    busy.value = true;
    try {
      await createTask(body(), { open: false });
      error.value = "";
      if (another) {
        added.value = `Added “${parsed.title}”. Add another, or press Esc when you're done.`;
        text.value = "";
        ref.current?.focus();
      } else modal.value = null;
    } catch (err) {
      error.value = err instanceof ApiError ? err.message : "That didn't save. Please try again.";
    }
    busy.value = false;
  };

  return (
    <div id="quick-add">
      <h2 id="new-task-title" class="sr-only">
        New task
      </h2>
      <div class="qa-line">
        <Icon name="plus" size={18} />
        <input
          ref={ref}
          type="text"
          role="combobox"
          aria-expanded={options.length > 0}
          aria-controls="qa-people"
          aria-label="New task"
          placeholder="Task, then @person, a date and a repeat: GSTR-3B Mehta @meera fri monthly"
          maxLength={300}
          autocomplete="off"
          spellcheck={false}
          autofocus
          value={text.value}
          onInput={(e) => {
            text.value = e.currentTarget.value;
            chosen.value = 0;
            moved.value = false;
            added.value = "";
          }}
          onKeyDown={(e) => {
            if (options.length && e.key === "ArrowDown") {
              e.preventDefault();
              chosen.value = Math.min(options.length - 1, index + 1);
              moved.value = true;
            } else if (options.length && e.key === "ArrowUp") {
              e.preventDefault();
              chosen.value = Math.max(0, index - 1);
              moved.value = true;
            } else if (options.length && (e.key === "Tab" || (e.key === "Enter" && moved.value))) {
              e.preventDefault();
              pick(index);
            } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              onMore({ title: parsed.title, due: parsed.due ?? today, repeat: parsed.repeat ?? "none", assigneeIds: assigned });
            } else if (e.key === "Enter") {
              e.preventDefault();
              void create(e.shiftKey);
            }
          }}
        />
        {options.length > 0 && (
          <div class="suggest qa-people" id="qa-people" role="listbox">
            {options.map((p, i) => (
              <div
                key={p.id}
                role="option"
                class={`cmd-item${i === index ? " on" : ""}`}
                aria-selected={i === index}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(i);
                }}
              >
                <Avatar id={p.id} name={p.name} />
                <span>{p.name}</span>
                <span class="muted small">@{p.username}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div class="qa-chips" aria-live="polite">
        {assigned.map((id) => {
          const p = people.value.find((x) => x.id === id);
          return (
            <span class={`chip ${parsed.assigneeIds.length ? "green" : ""}`} key={id}>
              <Icon name="user" size={12} /> {p ? p.name : "Someone"}
              {!parsed.assigneeIds.length && <span class="muted"> (you, unless you add @name)</span>}
            </span>
          );
        })}
        <span class={`chip ${parsed.due ? "amber" : ""}`}>
          <Icon name="calendar" size={12} /> {parsed.due ? parsed.notes[0] : "Due today"}
          {!parsed.due && <span class="muted"> (add a date)</span>}
        </span>
        {parsed.repeat && (
          <span class="chip blue">
            <Icon name="repeat" size={12} /> {parsed.notes[parsed.notes.length - 1]}
          </span>
        )}
        <span class="chip">To do</span>
      </div>
      {parsed.unknownMentions.length > 0 && (
        <p class="qa-warn">
          <Icon name="alert" size={14} /> {parsed.unknownMentions.map((n) => `@${n}`).join(", ")} {parsed.unknownMentions.length > 1 ? "don't" : "doesn't"} match one person, so it stays in the title.
        </p>
      )}
      {added.value && (
        <p class="qa-added" role="status">
          <Icon name="check" size={14} /> {added.value}
        </p>
      )}
      {error.value && (
        <p class="error form-error" role="alert">
          {error.value}
        </p>
      )}
      <div class="qa-foot">
        <span class="muted small">
          <kbd>@</kbd> person · dates: <code>fri</code> <code>15 dec</code> <code>+3d</code> <code>eom</code> · <code>monthly</code>
        </span>
        <span class="qa-actions">
          <button
            type="button"
            class="btn ghost"
            onClick={() => onMore({ title: parsed.title, due: parsed.due ?? today, repeat: parsed.repeat ?? "none", assigneeIds: assigned })}
            title={`More options (${keysText(["Mod", "Enter"])})`}
          >
            More options <Kbd keys={["Mod", "Enter"]} />
          </button>
          <button type="button" class="btn primary" disabled={!parsed.title || busy.value} onClick={() => void create(false)}>
            Create <Kbd keys={["Enter"]} />
          </button>
        </span>
      </div>
      <p class="muted small qa-more">
        <Kbd keys={["Shift", "Enter"]} /> creates it and keeps this open for the next one.
      </p>
    </div>
  );
}
