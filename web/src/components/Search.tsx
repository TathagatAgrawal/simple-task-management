// The search box with its filter language: suggestions while typing, and under the header a row of the filters it understood.
import { useSignal } from "@preact/signals";
import { useRef } from "preact/hooks";
import { removeToken, suggest } from "../query";
import { board, filteredBoard, parsedQuery, queryCtx, search, setSearch } from "../state";
import { Icon } from "./Icon";
import { Kbd } from "./Kbd";

/** The header's search box. Words search titles; status:todo, assignee:@meera, due:overdue and so on filter. */
export function SearchBox() {
  const focused = useSignal(false);
  const caret = useSignal(0);
  const chosen = useSignal(0);
  const moved = useSignal(false); // Enter only picks a suggestion once the arrow keys have been used
  const closed = useSignal(false);
  const ref = useRef<HTMLInputElement>(null);
  const offer = focused.value && !closed.value ? suggest(search.value, caret.value, queryCtx.value) : null;
  const index = offer ? Math.min(chosen.value, offer.items.length - 1) : 0;

  const pick = (i: number) => {
    if (!offer) return;
    const item = offer.items[i]!;
    const tail = search.value.slice(offer.to);
    const text = `${search.value.slice(0, offer.from)}${item.insert}${item.insert.endsWith(":") ? "" : " "}${tail.replace(/^\s+/, "")}`;
    const position = offer.from + item.insert.length + (item.insert.endsWith(":") ? 0 : 1);
    setSearch(text);
    chosen.value = 0;
    moved.value = false;
    requestAnimationFrame(() => {
      ref.current?.focus();
      ref.current?.setSelectionRange(position, position);
      caret.value = position;
    });
  };

  return (
    <div class="search-box">
      <span class="search-icon" aria-hidden="true">
        <Icon name="search" size={16} />
      </span>
      <input
        ref={ref}
        id="q"
        class="search"
        type="text"
        inputMode="search"
        role="combobox"
        aria-expanded={!!offer}
        aria-controls="search-suggest"
        aria-label="Search tasks, or filter them"
        aria-keyshortcuts="/"
        placeholder="Search tasks, or filter: status:todo assignee:me"
        autocomplete="off"
        spellcheck={false}
        value={search.value}
        onInput={(e) => {
          setSearch(e.currentTarget.value);
          caret.value = e.currentTarget.selectionStart ?? e.currentTarget.value.length;
          chosen.value = 0;
          moved.value = false;
          closed.value = false;
        }}
        onFocus={(e) => {
          focused.value = true;
          caret.value = e.currentTarget.selectionStart ?? 0;
        }}
        onBlur={() => (focused.value = false)}
        onClick={(e) => (caret.value = e.currentTarget.selectionStart ?? 0)}
        onKeyUp={(e) => {
          if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) caret.value = e.currentTarget.selectionStart ?? 0;
        }}
        onKeyDown={(e) => {
          if (offer && e.key === "ArrowDown") {
            e.preventDefault();
            chosen.value = Math.min(offer.items.length - 1, index + 1);
            moved.value = true;
          } else if (offer && e.key === "ArrowUp") {
            e.preventDefault();
            chosen.value = Math.max(0, index - 1);
            moved.value = true;
          } else if (offer && (e.key === "Tab" || (e.key === "Enter" && moved.value))) {
            e.preventDefault();
            pick(index);
          } else if (e.key === "Escape") {
            if (offer) {
              e.preventDefault();
              closed.value = true;
            } else if (search.value) {
              e.preventDefault();
              setSearch("");
            }
          }
        }}
      />
      {!search.value && !focused.value && (
        <span class="search-key">
          <Kbd keys={["/"]} />
        </span>
      )}
      {offer && (
        <div class="suggest" id="search-suggest" role="listbox">
          {offer.items.map((item, i) => (
            <div
              key={item.insert}
              role="option"
              class={`cmd-item${i === index ? " on" : ""}`}
              aria-selected={i === index}
              onMouseDown={(e) => {
                e.preventDefault(); // keep the focus in the box
                pick(i);
              }}
              onMouseMove={() => chosen.value !== i && (chosen.value = i)}
            >
              <code class="suggest-label">{item.label}</code>
              <span class="muted small">{item.hint}</span>
            </div>
          ))}
          <div class="suggest-foot">
            <kbd>Tab</kbd> to pick · <kbd>esc</kbd> to close
          </div>
        </div>
      )}
    </div>
  );
}

const count = (b: { todo: unknown[]; doing: unknown[]; done: unknown[] } | null) => (b ? b.todo.length + b.doing.length + b.done.length : 0);

/** Under the header: the filters the search understood as chips that can be taken out, what it didn't, and how many tasks are left. */
export function FilterBar() {
  const text = search.value;
  if (!text.trim()) return null;
  const parsed = parsedQuery.value;
  return (
    <div class="filter-bar" role="region" aria-label="Search filters">
      <div class="filter-chips">
        {parsed.clauses.map((c) => (
          <span class="tok" key={c.token.start}>
            <i>
              {c.negate ? "-" : ""}
              {c.key}:
            </i>
            {c.labels.join(",")}
            <button type="button" aria-label={`Remove the filter ${c.token.raw}`} onClick={() => setSearch(removeToken(text, c.token))}>
              <Icon name="close" size={11} />
            </button>
          </span>
        ))}
        {parsed.problems.map((p) => (
          <span class="tok bad" key={p.token.start}>
            {p.token.raw}
            <button type="button" aria-label={`Remove ${p.token.raw}`} onClick={() => setSearch(removeToken(text, p.token))}>
              <Icon name="close" size={11} />
            </button>
          </span>
        ))}
        <span class="filter-count" aria-live="polite">
          {count(filteredBoard.value)} of {count(board.value)} tasks
        </span>
        <button type="button" class="linkbtn" onClick={() => setSearch("")}>
          Clear
        </button>
      </div>
      {parsed.problems.map((p) => (
        <p class="query-problem" key={p.token.start} role="status">
          <Icon name="alert" size={14} /> {p.message}
        </p>
      ))}
    </div>
  );
}
