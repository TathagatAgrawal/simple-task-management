// A text box where typing @ offers the people and # offers the tasks, as GitHub does; Tab or Enter picks one.
import { useSignal } from "@preact/signals";
import { useRef } from "preact/hooks";
import type { RefObject } from "preact";
import { board, people } from "../state";
import { Avatar } from "./bits";

type Option = { key: string; insert: string; node: preact.ComponentChildren };

type Props = {
  value: string;
  onValue: (value: string) => void;
  /** The task being written on, so it isn't offered as a reference to itself. */
  ownId?: number;
  taRef?: RefObject<HTMLTextAreaElement | null>;
  class?: string;
  rows?: number;
  maxLength?: number;
  placeholder?: string;
  name?: string;
  required?: boolean;
  autofocus?: boolean;
  "aria-label"?: string;
  onKeyDown?: (e: KeyboardEvent) => void;
  onChange?: (e: Event & { currentTarget: HTMLTextAreaElement }) => void;
  onBlur?: (e: FocusEvent) => void;
};

/** What is being typed at the caret: "@me" or "#1", with where it starts. */
function tagAt(text: string, caret: number): { mark: "@" | "#"; fragment: string; start: number } | null {
  const before = text.slice(0, caret);
  const m = /(^|[\s(])([@#])([A-Za-z0-9._ -]{0,40})$/.exec(before);
  if (!m) return null;
  // A task can be found by words, so a space is allowed after #; a person is one word.
  if (m[2] === "@" && /\s/.test(m[3]!)) return null;
  return { mark: m[2] as "@" | "#", fragment: m[3]!, start: before.length - m[3]!.length - 1 };
}

export function TagTextarea({ value, onValue, ownId, taRef, onKeyDown, onChange, onBlur, ...rest }: Props) {
  const own = useRef<HTMLTextAreaElement>(null);
  const ref = taRef ?? own;
  const caret = useSignal(0);
  const chosen = useSignal(0);
  const closed = useSignal(false);
  const focused = useSignal(false);

  const tag = focused.value && !closed.value ? tagAt(value, caret.value) : null;
  let options: Option[] = [];
  if (tag?.mark === "@") {
    const f = tag.fragment.toLowerCase();
    options = people.value
      .filter((p) => !f || p.username.toLowerCase().startsWith(f) || p.name.toLowerCase().split(" ").some((w) => w.startsWith(f)))
      .slice(0, 6)
      .map((p) => ({
        key: `p${p.id}`,
        insert: `@${p.username} `,
        node: (
          <>
            <Avatar id={p.id} name={p.name} />
            <span>{p.name}</span>
            <span class="muted small">@{p.username}</span>
          </>
        ),
      }));
  } else if (tag?.mark === "#" && board.value) {
    const f = tag.fragment.trim().toLowerCase();
    const cards = [...board.value.todo, ...board.value.doing, ...board.value.done].filter((c) => c.id !== ownId);
    options = cards
      .filter((c) => !f || String(c.id).startsWith(f) || c.title.toLowerCase().includes(f))
      .sort((a, b) => (String(a.id).startsWith(f) ? 0 : 1) - (String(b.id).startsWith(f) ? 0 : 1) || b.id - a.id)
      .slice(0, 6)
      .map((c) => ({
        key: `t${c.id}`,
        insert: `#${c.id} `,
        node: (
          <>
            <span class={`status-dot ${c.status}`} />
            <span class="cmd-title">
              #{c.id} {c.title}
            </span>
            <span class="muted small">{c.due_label}</span>
          </>
        ),
      }));
  }
  const index = Math.min(chosen.value, Math.max(0, options.length - 1));

  const pick = (i: number) => {
    const option = options[i];
    if (!option || !tag) return;
    const next = `${value.slice(0, tag.start)}${option.insert}${value.slice(caret.value)}`;
    const position = tag.start + option.insert.length;
    onValue(next);
    chosen.value = 0;
    requestAnimationFrame(() => {
      ref.current?.focus();
      ref.current?.setSelectionRange(position, position);
      caret.value = position;
    });
  };

  const sync = (el: HTMLTextAreaElement) => (caret.value = el.selectionStart ?? el.value.length);
  return (
    <div class="tag-wrap">
      <textarea
        ref={ref}
        {...rest}
        value={value}
        onInput={(e) => {
          onValue(e.currentTarget.value);
          sync(e.currentTarget);
          chosen.value = 0;
          closed.value = false;
        }}
        onChange={onChange}
        onFocus={(e) => {
          focused.value = true;
          sync(e.currentTarget);
        }}
        onBlur={(e) => {
          focused.value = false;
          onBlur?.(e);
        }}
        onClick={(e) => sync(e.currentTarget)}
        onKeyUp={(e) => ["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key) && sync(e.currentTarget)}
        onKeyDown={(e) => {
          if (options.length && e.key === "ArrowDown") {
            e.preventDefault();
            chosen.value = Math.min(options.length - 1, index + 1);
          } else if (options.length && e.key === "ArrowUp") {
            e.preventDefault();
            chosen.value = Math.max(0, index - 1);
          } else if (options.length && (e.key === "Tab" || (e.key === "Enter" && !e.metaKey && !e.ctrlKey))) {
            e.preventDefault();
            pick(index);
          } else if (options.length && e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation(); // closes the list, not the task behind it
            closed.value = true;
          } else onKeyDown?.(e);
        }}
      />
      {options.length > 0 && (
        <div class="suggest tag-list" role="listbox">
          {options.map((o, i) => (
            <div
              key={o.key}
              role="option"
              class={`cmd-item${i === index ? " on" : ""}`}
              aria-selected={i === index}
              onMouseDown={(e) => {
                e.preventDefault(); // keep the focus in the box
                pick(i);
              }}
              onMouseMove={() => chosen.value !== i && (chosen.value = i)}
            >
              {o.node}
            </div>
          ))}
          <div class="suggest-foot">
            <kbd>Tab</kbd> or <kbd>Enter</kbd> to pick · <kbd>esc</kbd> to close
          </div>
        </div>
      )}
    </div>
  );
}
