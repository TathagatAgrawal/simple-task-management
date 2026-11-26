// The small menus that open over a focused card: S (status), A (assign) and D (due date).
import { useEffect, useRef } from "preact/hooks";
import type { Status } from "../api/types";
import { board, cardMenu, chooseDue, closeCardMenu, meta, moveTask, people, saveTask, task } from "../state";
import { quickDueOptions } from "../util";
import { Avatar } from "./bits";
import { Icon } from "./Icon";
import { Kbd } from "./Kbd";

const LABELS: Record<Status, string> = { todo: "To do", doing: "Doing", done: "Done" };

type Row = { id: string; label: string; keys?: string[]; on?: boolean; lead?: preact.ComponentChildren; run: () => void; keepOpen?: boolean };

export function CardMenu() {
  const open = cardMenu.value;
  const ref = useRef<HTMLDivElement>(null);
  const active = useRef(-1); // -1 while the focus is on the menu itself, before any row
  const b = board.value;
  const fromBoard = open && b ? [...b.todo, ...b.doing, ...b.done].find((c) => c.id === open.id) : undefined;
  // A task opened by link may not be on the board (an old finished one): the open task has the same facts.
  const t = task.value && open && task.value.id === open.id ? task.value : null;
  const card = fromBoard ?? (t ? { id: t.id, status: t.status, due: t.due, repeat: t.repeat, assignees: t.assignees } : undefined);

  useEffect(() => {
    if (!open) return;
    active.current = -1;
    ref.current?.focus();
    const outside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) closeCardMenu();
    };
    document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }, [open?.kind, open?.id]);

  if (!open || !card) return null;
  const rows: Row[] = [];
  if (open.kind === "status") {
    (["todo", "doing", "done"] as Status[]).forEach((s, i) =>
      rows.push({
        id: s, label: LABELS[s], keys: [String(i + 1)], on: card.status === s,
        lead: <Icon name={s === "done" ? "check" : "circle"} size={15} />,
        run: () => {
          closeCardMenu();
          void moveTask(card.id, s, { keepFocus: true });
        },
      }),
    );
  } else if (open.kind === "due") {
    const today = meta.value?.today ?? "";
    for (const q of today ? quickDueOptions(today) : []) {
      rows.push({
        id: q.key, label: q.label, keys: [q.key], on: card.due === q.iso, lead: <Icon name="calendar" size={15} />,
        run: () => {
          closeCardMenu();
          void chooseDue(card.id, q.iso);
        },
      });
    }
  } else if (open.kind === "repeat") {
    for (const r of meta.value?.repeats ?? []) {
      rows.push({
        id: r.value, label: r.label, on: card.repeat === r.value, lead: <Icon name="repeat" size={15} />,
        run: () => {
          closeCardMenu();
          void saveTask(card.id, { repeat: r.value });
        },
      });
    }
  } else {
    const current = card.assignees.map((a) => a.id);
    for (const p of people.value) {
      rows.push({
        id: String(p.id), label: p.name, on: current.includes(p.id), lead: <Avatar id={p.id} name={p.name} />, keepOpen: true,
        run: () => void saveTask(card.id, { assignee_ids: current.includes(p.id) ? current.filter((i) => i !== p.id) : [...current, p.id] }),
      });
    }
  }

  const title = open.kind === "status" ? "Change status" : open.kind === "due" ? "Set due date" : open.kind === "repeat" ? "Repeats" : "Assign to";
  const choose = (i: number) => rows[i]?.run();
  const move = (to: number) => {
    active.current = Math.max(0, Math.min(rows.length - 1, to));
    ref.current?.querySelectorAll<HTMLElement>("[data-row]")[active.current]?.focus();
  };
  // Below the card when there is room, otherwise above it.
  const below = open.bottom + 8 + 260 < window.innerHeight;
  const style = {
    left: `${Math.max(8, Math.min(open.left, window.innerWidth - 270))}px`,
    ...(below ? { top: `${open.bottom + 6}px` } : { bottom: `${window.innerHeight - open.top + 6}px` }),
  };
  return (
    <div
      class="card-menu"
      ref={ref}
      role="menu"
      aria-label={title}
      tabIndex={-1}
      style={style}
      onKeyDown={(e) => {
        const numbered = rows.findIndex((r) => r.keys?.[0] === e.key);
        if (e.key === "Escape" || e.key === "Tab") {
          e.preventDefault();
          e.stopPropagation(); // so Esc closes only the menu, not the task page behind it
          closeCardMenu();
        } else if (e.key === "ArrowDown") {
          e.preventDefault();
          move(active.current + 1);
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          move(active.current - 1);
        } else if (open.kind !== "assign" && open.kind !== "repeat" && numbered !== -1) {
          e.preventDefault();
          choose(numbered);
        }
      }}
    >
      <div class="card-menu-title">{title}</div>
      {rows.map((r, i) => (
        <button
          key={r.id}
          type="button"
          role={open.kind === "assign" ? "menuitemcheckbox" : "menuitemradio"}
          aria-checked={!!r.on}
          data-row
          class="card-menu-row"
          onFocus={() => (active.current = i)}
          onClick={() => choose(i)}
        >
          {r.lead}
          <span class="card-menu-label">{r.label}</span>
          {r.on && <Icon name="check" size={15} />}
          {r.keys && <Kbd keys={r.keys} />}
        </button>
      ))}
      {open.kind === "due" && (
        <label class="card-menu-date">
          <span class="muted small">Or pick a date</span>
          <input
            type="date"
            value={card.due}
            onChange={(e) => {
              const date = e.currentTarget.value;
              if (!date) return;
              closeCardMenu();
              void chooseDue(card.id, date);
            }}
          />
        </label>
      )}
      <div class="card-menu-foot">
        <kbd>↑</kbd> <kbd>↓</kbd> move · <kbd>esc</kbd> close
      </div>
    </div>
  );
}
